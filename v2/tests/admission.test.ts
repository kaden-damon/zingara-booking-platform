import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {atomic,db} from '../lib/db';
import {placeGuest,reviewGuest,ownOrder,renameTicket,ticketPass} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {installAdmissions,admissionCode,processAdmission,replaceAdmissionTickets,verifyTicketBooking} from '../lib/admission';
import {paymentRecord,recordEft} from '../lib/payments';
import type {Access} from '../lib/access';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const settings=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)Object.assign(settings.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(settings));
const insert=store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30','active',0,?,'{}','{}')");
for(const n of [1,2,3,4,5,6,7,8])insert.run(n,n===2?'johannesburg':'cape-town','2099-01-0'+n,
  JSON.stringify({enabled:true,paymentPolicy:n===3?'full-payment-only':'standard',zonePrices:{'golden-circle':1250}}));
const access:Access={user:{name:'Box Office',role:'owner',id:'agent'},check(){},checkFresh(){}};
const reviewer:Access={...access,user:{...access.user,id:'other',role:'reviewer'}};
function order(showId=1){
  const draft:GuestDraft={kind:'booking',showId,venue:showId===2||showId===10?'johannesburg':'cape-town',zone:'golden-circle',
    guests:3,first:'Avery',last:'Guest',email:'test@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,
    attending:'',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  return placeGuest('booker',draft,randomUUID(),reviewGuest(draft).version,true);
}
const inspect=(show:number,entry:string)=>processAdmission(access,{action:'inspect',show,entry}).record;
function ready(show:number,entry:string,selection:number|'remaining'='remaining'){
  return {action:'admit',entry,show,selection,version:inspect(show,entry).version,request:randomUUID()};
}
const money=(ref:string)=>store.prepare(`SELECT b.total,b.paid,b.balance,b.payment,r.id,r.amount,r.fee,r.status FROM bookings b
  JOIN receipts r ON r.booking_id=b.id WHERE b.ref=? ORDER BY r.id`).all(ref);
const used=(ref:string)=>store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='ticket.admitted'").get(ref)?.n;

test('the confirmed Standard deposit grants one admission while the full outstanding balance remains collectible',()=>{
  installAdmissions();
  const {ref,tickets}=order();
  const before=money(ref);
  const id=tickets[0].id;
  const pass=ticketPass('booker',ref,id).code;
  assert.ok(pass);
  assert.ok(/^Z2-[A-Z2-7]{32}$/.test(pass));
  assert.equal(verifyTicketBooking(ref,1),undefined);
  assert.equal(used(ref),0);
  assert.throws(()=>ticketPass('other',ref,id));
  const first=inspect(1,pass);
  assert.equal(first.matched,id);
  assert.equal(first.balance,210000);
  assert.equal(first.entered,0);
  for(const data of [first,ownOrder('booker',ref),store.prepare('SELECT * FROM admission_tickets').all()])
    assert.equal(JSON.stringify(data).includes(pass),false);
  assert.throws(()=>inspect(2,pass),{status:404});
  assert.throws(()=>processAdmission(reviewer,{action:'inspect',show:1,entry:ref}),{status:403});
  const cmd=ready(1,pass,id);
  assert.throws(()=>processAdmission(reviewer,cmd),{status:403});
  assert.throws(()=>processAdmission(access,{...cmd,selection:tickets[1].id}),{status:409});
  assert.throws(()=>processAdmission(access,{...cmd,selection:'remaining'}),{status:409});
  const result=processAdmission(access,cmd);
  assert.equal(result.admitted,1);
  assert.equal(result.record.entered,1);
  assert.equal(result.record.tickets[0].status,'checked_in');
  assert.equal(ticketPass('booker',ref,id).code,null);
  assert.throws(()=>renameTicket('booker',ref,id,1,'Another Guest'),{status:409});
  assert.equal(ownOrder('booker',ref).status,'confirmed');
  assert.equal(ownOrder('booker',ref).tickets[0].status,'checked_in');
  assert.equal(processAdmission(access,cmd).replay,true);
  assert.throws(()=>processAdmission(access,{...cmd,request:randomUUID()}),{status:409});
  assert.equal(used(ref),1);
  const group=ready(1,ref);
  assert.equal(processAdmission(access,group).admitted,2);
  assert.equal(processAdmission(access,group).replay,true);
  assert.equal(used(ref),3);
  assert.equal(ownOrder('booker',ref).status,'checked_in');
  assert.equal(inspect(1,ref).balance,210000);
  assert.throws(()=>processAdmission(access,ready(1,ref)),{status:409});
  assert.deepEqual(money(ref),before);
  assert.equal(JSON.stringify(store.prepare('SELECT * FROM events').all()).includes(pass),false);
  assert.throws(()=>store.exec("UPDATE admissions SET actor='other'"),/immutable/);
  assert.throws(()=>store.exec('DELETE FROM admissions'),/retained/);
});

test('a failed final write, stale competing scanner or revoked session cannot leave a partial group admission',()=>{
  const {ref,tickets}=order(2);
  const first=ready(2,ref,tickets[0].id),second=ready(2,ref);
  store.exec(`CREATE TRIGGER reject_last BEFORE INSERT ON admissions WHEN NEW.ticket=${tickets[2].id}
    BEGIN SELECT RAISE(ABORT,'Injected late failure'); END`);
  try{assert.throws(()=>processAdmission(access,second),/Injected late failure/);}
  finally{store.exec('DROP TRIGGER reject_last');}
  let checks=0;
  assert.throws(()=>processAdmission({...access,check:()=>{if(++checks===3)throw Error('Access revoked');}},second),/Access revoked/);
  assert.equal(checks,3);
  assert.equal(inspect(2,ref).entered,0);
  assert.equal(used(ref),0);
  processAdmission(access,first);
  assert.throws(()=>processAdmission(access,second),{status:409});
  assert.equal(used(ref),1);
  assert.equal(inspect(2,ref).entered,1);
});

test('NYE and other full-only shows require the full ticket obligation, including after a changed policy',()=>{
  const full=order(3);
  assert.equal(inspect(3,full.ref).balance,0);
  assert.equal(processAdmission(access,ready(3,full.ref)).admitted,3);
  for(const show of [4,5]){
    const {ref}=order(show);
    const early=ready(show,ref);
    if(show===4)store.exec("UPDATE shows SET date='2026-12-31' WHERE id=4");
    else store.prepare('UPDATE shows SET pricing=? WHERE id=5').run(JSON.stringify({enabled:true,paymentPolicy:'full-payment-only'}));
    assert.throws(()=>processAdmission(access,early),/Full payment/);
    assert.equal(used(ref),0);
  }
});

test('NYE requires full payment from checkout through Arrivals in both venues without a pricing flag',()=>{
  for(const [id,venue,pricing] of [[9,'cape-town','{}'],[10,'johannesburg','{"paymentPolicy":"standard"}']] as const){
    insert.run(id,venue,'2099-12-31',pricing);
    const result=order(id);
    assert.equal(result.fullOnly,true);
    assert.equal(result.payment,result.total);
    assert.equal(result.balance,0);
    assert.equal(inspect(id,result.ref).balance,0);
    assert.equal(processAdmission(access,ready(id,result.ref)).admitted,3);
  }
});

test('invalid, terminal, underfunded, legacy and unreconciled records never grant admission',()=>{
  const {ref,tickets}=order(6);
  const cmd=ready(6,ref);
  const booking=store.prepare('SELECT id FROM bookings WHERE ref=?').get(ref)!.id;
  const cases=[
    ...['cancelled','expired','refunded','void','checked_in','transferred'].map(s=>"UPDATE tickets SET status='"+s+"' WHERE id="+tickets[1].id),
    ...['refunded','cancelled','completed','new','pending_payment','no_show'].map(s=>"UPDATE bookings SET status='"+s+"' WHERE id="+booking),
    ...["archived=1","imported=1","source='corporate-direct'","payment='refunded'","payment='comp_vip'","details='{}'","paid=paid-1"].map(set=>'UPDATE bookings SET '+set+' WHERE id='+booking),
    "UPDATE receipts SET status='refunded' WHERE booking_id="+booking,
    "UPDATE receipts SET amount=amount-1 WHERE booking_id="+booking,
    "UPDATE bookings SET total=total+1,balance=balance+1 WHERE id="+booking,
    "UPDATE receipts SET amount=amount-1 WHERE booking_id="+booking+";UPDATE bookings SET paid=paid-1,balance=balance+1 WHERE id="+booking,
    "UPDATE shows SET status='venue_closure' WHERE id=6",
    "UPDATE bookings SET details=json_set(details,'$.paymentPolicy','full-payment-only') WHERE id="+booking,
  ];
  for(const change of cases){
    // In-memory fixtures are restored after every rejection. The unused issuance stays unchanged.
    const keep=['bookings','receipts','tickets','shows'].map(table=>{
      const rows=store.prepare('SELECT * FROM '+table).all();
      const columns=Object.keys(rows[0]).filter(k=>k!=='id');
      const update=store.prepare('UPDATE '+table+' SET '+columns.map(c=>c+'=?').join(',')+' WHERE id=?');
      return ()=>{for(const row of rows)update.run(...columns.map(c=>row[c]),row.id);};
    });
    try{
      store.exec(change);
      assert.throws(()=>inspect(6,ref));
      assert.throws(()=>verifyTicketBooking(ref,6));
      assert.throws(()=>processAdmission(access,cmd));
      assert.equal(used(ref),0);
    }finally{for(const reset of keep)reset();}
  }
  assert.equal(inspect(6,ref).entered,0);
});

test('an incomplete or surplus ticket cannot be skipped during admission or print checks',()=>{
  const {ref,tickets}=order(8);
  const id=tickets[0].id;
  const command=ready(8,ref,id);
  const extra=store.prepare("INSERT INTO tickets(booking_id,status) SELECT booking_id,'valid' FROM tickets WHERE id=?")
    .run(id).lastInsertRowid;
  try{
    assert.throws(()=>verifyTicketBooking(ref,8),{status:409});
    assert.throws(()=>processAdmission(access,command),{status:409});
    assert.equal(used(ref),0);
  }finally{store.prepare('DELETE FROM tickets WHERE id=?').run(extra);}
  assert.equal(inspect(8,ref).guests,3);
});

test('changing the performance preserves existing pass identities and denies the old show, used passes cannot transfer',()=>{
  const {ref,tickets}=order(7);
  const id=Number(store.prepare('SELECT id FROM bookings WHERE ref=?').get(ref)!.id);
  const pass=admissionCode(tickets[0].id,7)!;
  assert.ok(pass);
  const request=ready(7,ref);
  atomic(()=>{
    store.prepare('UPDATE bookings SET show_id=8 WHERE id=?').run(id);
    store.prepare("UPDATE guest_orders SET summary=json_set(summary,'$.showId',8) WHERE booking_id=?").run(id);
    replaceAdmissionTickets(id,8);
  });
  assert.equal(admissionCode(tickets[0].id,8)===pass,true);
  assert.throws(()=>inspect(7,pass));
  assert.throws(()=>processAdmission(access,request));
  assert.equal(inspect(8,pass).matched,tickets[0].id);
  processAdmission(access,ready(8,pass,tickets[0].id));
  assert.throws(()=>atomic(()=>replaceAdmissionTickets(id,8)),{status:409});
});

test('a payment posted between inspection and entry forces fresh server verification',()=>{
  const {ref}=order(1);
  const early=ready(1,ref);
  const record=paymentRecord(access.user,ref);
  recordEft(access,{confirmed:true,note:'Checked test receipt',ref,version:record.version,amount:'2100',request:randomUUID(),bank:'EFT-PROOF-1',received:'2026-12-01'});
  assert.throws(()=>processAdmission(access,early),{status:409});
  assert.equal(inspect(1,ref).balance,0);
  assert.equal(processAdmission(access,ready(1,ref)).admitted,3);
});

test('a checked-in party can settle the outstanding balance once without reopening a ticket',()=>{
  const {ref}=order(2);
  const all=ready(2,ref);
  assert.equal(processAdmission(access,all).record.balance,210000);
  const record=paymentRecord(access.user,ref);
  assert.equal(record.eligible,true);
  const proof={ref,confirmed:true,note:'Checked test receipt',version:record.version,amount:'2100',request:randomUUID(),bank:'EFT-PROOF-2',received:'2026-12-01'};
  assert.equal(recordEft(access,proof).replay,false);
  assert.equal(recordEft(access,proof).replay,true);
  assert.equal(paymentRecord(access.user,ref).eligible,false);
  assert.equal(inspect(2,ref).balance,0);
  assert.equal(ownOrder('booker',ref).balance,0);
  assert.equal(ownOrder('booker',ref).status,'checked_in');
  assert.throws(()=>processAdmission(access,ready(2,ref)),{status:409});
  assert.equal(used(ref),3);
});
