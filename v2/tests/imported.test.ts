import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {admissionCode,processAdmission,verifyTicketBooking} from '../lib/admission';
import {db} from '../lib/db';
import {dailyManifest} from '../lib/manifest';
import {lookup} from '../lib/register';
import {importedFixture,sample,incomplete,prior,newYear} from './imported-fixture';
import type {ImportedSource} from '../lib/imported-source';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const access={user:{id:'staff',name:'Test',role:'owner' as const},check(){},checkFresh(){}};
const inspect=(show:number,entry=sample.codes[0])=>processAdmission(access,{action:'inspect',show,entry}).record;
const before=()=>JSON.stringify(['tickets','bookings','receipts','shows'].map(table=>store.prepare('SELECT * FROM '+table).all()));
const admissions=()=>store.prepare('SELECT count(*) n FROM admissions').get()!.n;
const read=(show:number,ref=sample.ref)=>dailyManifest(access.user,show)!.rows.find(r=>r.ref===ref)!;
function command(show:number,entry=sample.codes[0]){
  const {version,matched:selection}=inspect(show,entry);
  return {action:'admit',show,entry,selection,version,request:randomUUID()};
}

test('missing historical terms, fee-only shortfalls, ambiguous identities, prior use, terminal records and reversals remain blocked',()=>{
  const mutations:((e:ImportedSource)=>void)[]=[
    e=>{e.tickets[0].ticket_status='refunded';},
    e=>{e.tickets[1].replaced_by_ticket_id=3;},
    e=>{e.tickets[0].qr_payload='wrong';},
    e=>{e.tickets[0].issued_at='';},
    e=>{e.tickets[0].booking_id++;},
    e=>{e.ticket_validations.push({ticket_id:e.tickets[0].id,result:'already_used'});},
    e=>{e.guestTickets.pop();},
    e=>{e.guestTickets[0]=e.guestTickets[1];},
    e=>{e.ticket_validations=undefined as never;},
    e=>{e.show_id++;},
    e=>{e.venue='johannesburg';},
    e=>{e.openProviderReversals.push({});},
    e=>{e.publicPaymentPolicy=undefined;},
    e=>{e.payments[0].provider_transaction_id=null;},
    e=>{e.payments[0].refunds=[{refund_status:'accepted'}];},
    e=>{e.payments[0].reversals=[{payment_id:e.payments[0].id}];},
    e=>{e.payments[0].amount++;},
    e=>{e.payments[0].transaction_fee_amount=0;},
    e=>{e.payments[0].provider_gross_amount=e.payments[0].amount;},
    e=>{e.payments[0].payment_type='adjustment';},
    e=>{e.payment_policy_snapshot=undefined as never;},
    e=>{e.payment_policy_snapshot='standard' as never;},
    e=>{e.paymentPolicy='full-payment-only';},
    e=>{e.paymentOption='full';},
    e=>{e.pricingProvenance={depositPerPerson:200,paymentModel:'deposit'};},
    e=>{e.pricingProvenance={depositPerPerson:550,paymentModel:'full'};},
    e=>{e.depositPercentage=20;},
  ];
  for(const mutate of mutations)assert.throws(()=>importedFixture({mutate}),{status:409});
  const untrustedLegacy:((e:ImportedSource)=>void)[]=[
    e=>{e.legacyEvidence=[];},
    e=>{e.legacyEvidence[0].booking_id++;},
    e=>{e.legacyEvidence[0].source_payment_amount--;},
    e=>{e.legacyEvidence[0].source_payment_amount++;},
    e=>{e.legacyEvidence[0].source_ticket_amount++;},
    e=>{e.legacyEvidence[0].complimentary=true;},
    e=>{e.legacyEvidence.push(e.legacyEvidence[0]);},
    e=>{e.pricingProvenance=undefined;},
    e=>{e.pricingProvenance={paymentModel:'deposit',depositPerPerson:0};},
    e=>{e.depositPercentage=25;},
  ];
  for(const mutate of untrustedLegacy)assert.throws(()=>importedFixture({legacy:true,mutate}),{status:409});
  for(const change of [{full:true},{date:'2099-12-31'},{amount:109999},{payment:'refunded'},{origin:'corporate'},
    {policy:'full-payment-only'},{policy:'unknown'},{legacy:true,amount:79999},{date:'2000-01-01'},
    ...['cancelled','archived','venue_closure','unrecognised'].map(status=>({status}))])
    assert.throws(()=>importedFixture(change),{status:409});
  assert.equal(store.prepare('SELECT count(*) n FROM bookings').get()?.n,0);
});

test('saved percentage-only deposits retain cent rounding and never override a full-payment agreement',()=>{
  const percentage=(value:number)=>(e:ImportedSource)=>{e.pricingProvenance=undefined;e.depositPercentage=value;};
  const mutate=percentage(100/3);
  for(const value of [0,-1,101,NaN,Infinity])assert.throws(()=>importedFixture({legacy:true,mutate:percentage(value)}),{status:409});
  for(const change of [{amount:83332},{policy:'full-payment-only'},{date:'2099-12-31'}])
    assert.throws(()=>importedFixture({legacy:true,mutate,...change}),{status:409});
  const identity={ref:'ZNG-QAPERC',codes:['ZNG-QAPERC-01','ZNG-QAPERC-02']};
  const {show}=importedFixture({identity,legacy:true,mutate,amount:83333});
  const record=processAdmission(access,command(show,identity.codes[0])).record;
  assert.equal(record.entered,1);
  assert.equal(record.balance,166667);
  assert.equal(read(show,identity.ref).balance,166667);
});

test('an explicitly saved prior deposit and paid-in-full NYE each use the original individual identities',()=>{
  for(const input of [{amount:80000,legacy:true,venue:'johannesburg',identity:prior},{amount:250000,full:true,date:'2099-12-31',identity:newYear}]){
    const result=importedFixture(input);
    const code=input.identity.codes[0];
    assert.equal(inspect(result.show,code).balance,250000-input.amount);
    assert.equal(read(result.show,input.identity.ref).valid,2);
    const evidence=before();
    assert.equal(processAdmission(access,command(result.show,code)).admitted,1);
    assert.equal(read(result.show,input.identity.ref).entered,1);
    assert.equal(before(),evidence);
  }
});

test('an authentic imported deposit ticket admits only its exact holder and preserves all source records',()=>{
  const {show,id,ids}=importedFixture();
  const population=admissions();
  const source=before();
  const changes=()=>store.prepare('SELECT total_changes() n').get()?.n;
  const start=changes();
  assert.equal(read(show,incomplete).entered,null);
  assert.equal(read(show,incomplete).rsvp,'Unknown');
  assert.throws(()=>inspect(show,incomplete),/Imported ticket evidence/);
  assert.throws(()=>inspect(show,sample.ref),/original individual/);
  assert.throws(()=>inspect(show+1),{status:404});
  assert.throws(()=>verifyTicketBooking(sample.ref,show));
  assert.equal(admissionCode(ids[0],show),null);
  const first=command(show),other=command(show,sample.codes[1]);
  assert.equal(first.selection,ids[0]);
  assert.equal(inspect(show).balance,140000);
  assert.equal(changes(),start);
  assert.throws(()=>processAdmission({...access,user:{...access.user,role:'reviewer'}},first),{status:403});
  for(const selection of ['remaining',ids[1]])assert.throws(()=>processAdmission(access,{...first,selection}),{status:409});
  let checks=0;
  assert.throws(()=>processAdmission({...access,check(){if(++checks===3)throw Error('Access expired');}},first),/Access expired/);
  assert.equal(admissions(),population);
  assert.equal(read(show).entered,0);
  const admitted=processAdmission(access,first);
  assert.equal(admitted.admitted,1);
  assert.equal(admitted.record.entered,1);
  assert.equal(admitted.record.balance,140000);
  assert.equal(admitted.record.tickets[0].status,'checked_in');
  assert.equal(read(show).entered,1);
  assert.equal(read(show).valid,1);
  const counts=()=>Object.fromEntries(lookup(sample.ref)!.tickets.map(t=>[t.status,t.n]));
  assert.deepEqual(counts(),{valid:1,checked_in:1});
  assert.equal(lookup(incomplete)!.tickets[0].status,'valid');
  assert.equal(read(show).rsvp,'Unknown');
  assert.equal(processAdmission(access,first).replay,true);
  assert.throws(()=>processAdmission(access,{...first,request:randomUUID()}),{status:409});
  assert.throws(()=>processAdmission(access,other),{status:409});
  assert.equal(processAdmission(access,command(show,sample.codes[1])).admitted,1);
  assert.equal(read(show).entered,2);
  assert.equal(read(show).valid,0);
  assert.deepEqual(counts(),{checked_in:2});
  assert.equal(lookup(sample.ref)!.booking.status,'confirmed');
  assert.equal(read(show).balance,140000);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='ticket.admitted'").get(sample.ref)?.n,2);
  assert.equal(store.prepare('SELECT count(*) n FROM admissions WHERE booking_id=?').get(id)?.n,2);
  assert.equal(admissions(),Number(population)+2);
  assert.equal(before(),source);
  assert.throws(()=>store.exec('DELETE FROM imported_admission_evidence'),/retained/);
  assert.throws(()=>store.exec("UPDATE admission_tickets SET show_id=show_id WHERE sealed=''"),/immutable|retained/);
  for(const table of ['events','admissions','admission_tickets','imported_admission_evidence']){
    const json=JSON.stringify(store.prepare('SELECT * FROM '+table).all());
    assert.ok(sample.codes.every(c=>!json.includes(c)));
  }
});

test('a receipt, cancellation, ticket or policy change invalidates historical proof before any admission',()=>{
  const identity={ref:'ZNG-QASTLE',codes:['ZNG-QASTLE-01','ZNG-QASTLE-02']};
  const {show}=importedFixture({identity,legacy:true});
  const cmd=command(show,identity.codes[1]);
  const calls=admissions();
  const changes=[
    ["UPDATE receipts SET status='refunded'","UPDATE receipts SET status='deposit_paid'"],
    ["UPDATE bookings SET status='cancelled'","UPDATE bookings SET status='confirmed'"],
    ["UPDATE tickets SET status='void'","UPDATE tickets SET status='valid'"],
    ["UPDATE shows SET status='cancelled'","UPDATE shows SET status='inactive'"],
    ["UPDATE shows SET buyout=1","UPDATE shows SET buyout=0"],
    ["UPDATE shows SET pricing='{\"paymentPolicy\":\"full-payment-only\"}'","UPDATE shows SET pricing='{}'"]
  ];
  for(const [change,restore] of changes){
    const scope=change.startsWith('UPDATE bookings')?' WHERE show_id='+show:change.startsWith('UPDATE shows')?' WHERE id='+show:
      ' WHERE booking_id IN (SELECT id FROM bookings WHERE show_id='+show+')';
    try{
      store.exec(change+scope);
      assert.throws(()=>processAdmission(access,cmd),{status:409});
      const manifest=dailyManifest(access.user,show);
      if(manifest)assert.equal(manifest.rows.find(r=>r.ref===identity.ref)?.valid,null);
      assert.equal(admissions(),calls);
    }finally{store.exec(restore+scope);}
  }
  assert.equal(read(show,identity.ref).valid,2);
});
