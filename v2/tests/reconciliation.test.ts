import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff,staffList} from '../lib/staff';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {readReconciliationCsv} from '../lib/reconciliation-csv';
import {importHistory,reconciliationDesk,reviewHistory,sampleHistory} from '../lib/reconciliation';
import type {Access} from '../lib/access';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
store.exec("INSERT INTO shows VALUES(1,'cape-town','2099-06-01','19:30','active',0,'{}','{}','{}')");
const access:Access={user:{id:'owner',name:'Owner',role:'owner'},check(){},checkFresh(){}};
const staff:Access={...access,user:{id:'finance',name:'QA staff',role:'reviewer'}};
const venue='cape-town';
function order(){
  const draft:GuestDraft={kind:'booking',showId:1,venue,zone:'golden-circle',guests:3,first:'QA',last:'Fictional',
    email:'fixture@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',
    meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  return placeGuest('person',draft,randomUUID(),reviewGuest(draft).version,true);
}
const snapshot=()=>JSON.stringify(['bookings','receipts','tickets','outbox','checkout_decisions'].map(t=>
  store.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()));
const ingest=(csv:string,actor=access)=>importHistory(actor,{csv,venue,fictional:true});
const rows=(id:number)=>reconciliationDesk(access,{venue,id:String(id)}).rows;
const header='Date,Type,Gross,Fee,Net,M Payment ID,PF Payment ID,Currency';
const line=(ref:string,identity='QA-ID',gross='1660.00',fee='-4.25',net='1655.75',type='Funds Received')=>
  ['2026-12-26 10:00:00',type,gross,fee,net,ref,identity,'ZAR'].join(',');

test('approved checkout, separate fee, sample file replay and immutable review do not post money',async()=>{
  const booking=order();
  const before=snapshot();
  const sample=sampleHistory(access,venue);
  assert.equal(sample,sampleHistory(access,venue));
  const {id}=await ingest(sample);
  assert.deepEqual(await ingest(sample),{id,replay:true});
  const [matched,unmatched]=rows(id);
  assert.equal(matched.result,'matched');
  assert.equal(matched.ref,booking.ref);
  assert.equal(matched.applied,booking.payment);
  assert.equal(matched.fee,1000);
  assert.equal(matched.gross,booking.payment+1000);
  assert.equal(unmatched.result,'unmatched');
  const note={venue,row:unmatched.id,decision:'investigate',request:randomUUID(),note:'Review source evidence',revision:0};
  assert.equal(reviewHistory(access,note).replay,false);
  assert.equal(reviewHistory(access,note).replay,true);
  assert.throws(()=>reviewHistory(access,{...note,request:randomUUID()}),{status:409});
  assert.throws(()=>reviewHistory(access,{...note,note:'Different note'}),{status:409});
  assert.equal(rows(id)[1].reviews.length,1);
  for(const table of ['reconciliation_rows','reconciliation_files','reconciliation_reviews']){
    assert.throws(()=>store.exec('UPDATE '+table+' SET id=id'),/Immutable/);
    assert.throws(()=>store.exec('DELETE FROM '+table),/Immutable/);
  }
  assert.ok(before===snapshot());
});

test('reversals, duplicate, conflict, altered amount, identity-only candidates and ambiguity remain evidence only',async()=>{
  const booking=order();
  const {ref}=booking;
  const b=store.prepare(`SELECT b.id,d.transaction_id FROM bookings b JOIN checkout_decisions d ON d.booking_id=b.id
    WHERE b.ref=?`).get(ref)!;
  const provider=String(b.transaction_id);
  const mixed=[header,line(ref,provider,'1661.00','-4.25','1656.75'),
    line(ref,provider,'-1660.00','4.25','-1655.75','Funds Received (Reversal)'),
    line(ref,'qa-unbound'),line(ref,'qa-unbound'),line(ref,provider),
    line('ZNG-MISS01','no-receipt'),line('OTHER','ignore')].join('\r\n');
  const before=snapshot();
  const file=await ingest(mixed);
  assert.deepEqual(rows(file.id).map(r=>r.result),['amount-mismatch','provider-reversal','identity-required',
    'duplicate','conflict','unmatched']);
  assert.equal(rows(file.id)[1].processing,425);
  assert.equal(rows(file.id)[2].receipt,null);
  assert.ok(before===snapshot());
  store.prepare("INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,?,1000,'deposit_paid')").run(b.id,booking.payment);
  const ambiguous=await ingest([header,line(ref,'qa-different')].join('\n'));
  assert.equal(rows(ambiguous.id)[0].result,'ambiguous');
  assert.equal(rows(ambiguous.id)[0].candidates,2);
  const duplicate=await ingest([header,line(ref,'qa-unbound')].join('\n'));
  assert.equal(rows(duplicate.id)[0].result,'duplicate');
});

test('invalid headers, dates, currency, decimals and row imbalance fail closed without persisting source bytes',async()=>{
  const correct=line('ZNG-SOURCE');
  const before=store.prepare('SELECT count(*) n FROM reconciliation_files').get()?.n;
  for(const csv of ['',header,'invalid',header+'\n'+correct.replace('1660.00','1660.00xyz'),
    header+'\n'+correct.replace('1660.00','1660.004'),header+'\n'+correct.replace('ZAR','USD'),
    header+'\n'+correct.replace('2026-12-26','2026-02-29'),header+'\n'+correct.replace('1655.75','1655.70'),
    header+'\n'+correct.replace('QA-ID',''),header+'\n'+correct+'\n'+'x'.repeat(66000)]){
    await assert.rejects(ingest(csv));
  }
  await assert.rejects(importHistory(access,{venue,csv:header+'\n'+correct,fictional:false}));
  const quoted=await readReconciliationCsv('\uFEFF'+header+',Party\r\n'+correct+',"QA ""Guest"", Example"');
  assert.equal(quoted.transactions.length,1);
  assert.ok(!JSON.stringify(quoted).includes('Example'));
  assert.equal(store.prepare('SELECT count(*) n FROM reconciliation_files').get()?.n,before);
});

test('fresh reconciliation grants are scoped on upload, review and read, with rollback on expiry',async()=>{
  installAuth(store);
  store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('finance','QA','reviewer','local','unused','paired')");
  const grant=(role:string)=>{
    const {id,version,revision}=staffList(access.user)[0];
    changeStaff(access,{target:id,version,revision,role,venues:[venue]});
  };
  const csv=header+'\n'+line('ZNG-GRANTS','QA-PERM');
  grant('box-office');
  await assert.rejects(ingest(csv,staff),{status:403});
  grant('box-office-manager');
  assert.throws(()=>sampleHistory(staff,'johannesburg'),{status:403});
  assert.throws(()=>reconciliationDesk(staff,{venue:'johannesburg'}),{status:403});
  let checks=0;
  await assert.rejects(ingest(csv,{...staff,checkFresh(){if(++checks===4)throw Error('expired')}}),/expired/);
  const result=await ingest(csv,staff);
  assert.equal(result.replay,false);
  store.exec("UPDATE auth_accounts SET enabled=0 WHERE id='finance'");
  await assert.rejects(ingest(csv,staff),{status:403});
  assert.throws(()=>reviewHistory(staff,{venue}),{status:403});
});
