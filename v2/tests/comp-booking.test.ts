import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff,staffList} from '../lib/staff';
import {admissionCode,processAdmission} from '../lib/admission';
import {saveComp} from '../lib/comp-booking';
import {compDesk,compShow} from '../lib/comp-desk';
import {verifyComplimentary,compActor} from '../lib/comp-proof';
import {ownOrder,ownOrders} from '../lib/guest';
import {ticketDocument} from '../lib/guest-documents';
import {ticketDocumentRequest} from '../lib/guest-types';
import type {Access} from '../lib/access';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(defaultVenueSettings));
const access:Access={user:{id:'owner',role:'owner',name:'Owner'},check(){},checkFresh(){}};
const staff:Access={...access,user:{id:'box',role:'reviewer',name:'Fixture'}};
installAuth(store);
store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('box','QA','reviewer','local','unused','paired')");
for(let i=1;i<=12;i++){
  store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30',?,?,'{}','{}','{}')")
    .run(i,i===5?'johannesburg':'cape-town','2099-01-'+String(i).padStart(2,'0'),
      i===6?'venue_closure':i===7?'special_event':i===9?'inactive':'active',i===8?1:0);
}
function draft(show:number,category='standard'){
  return {action:'create',request:randomUUID(),show,version:compShow(access.user,show).version,category,
    guests:3,zone:'golden-circle',first:'Fictional',last:'Guest',email:'qa@example.invalid',phone:'',
    consent:true,ageVersion:ageRestrictionPolicy.version};
}
const read=(show:number)=>compDesk(access.user,show);
const command=(show:number,action:'amend'|'cancel',guests=4)=>{
  const {selected,bookings}=read(show);
  const {revision,ref}=bookings![0];
  return {action,show,request:randomUUID(),revision,ref,version:selected!.version,...action==='amend'?{guests}:{}};
};
const record=(ref:string)=>store.prepare('SELECT * FROM bookings WHERE ref=?').get(ref)!;

test('all three categories retain staff provenance, zero obligation, no financial entries and separate internal value',()=>{
  for(const category of ['standard','media','tradex']){
    const input=draft(1,category);
    const {ref}=saveComp(access,input);
    assert.deepEqual(saveComp(access,input),{ref,replay:true});
    assert.throws(()=>saveComp(access,{...input,first:'Changed'}),{status:409});
    const b=record(ref);
    assert.equal(b.source,'admin');
    assert.equal(b.payment,'comp_vip');
    assert.deepEqual([b.total,b.paid,b.balance,b.gratuity,b.subtotal,b.discount,b.addons],[0,0,0,0,0,0,0]);
    assert.equal(verifyComplimentary(Number(b.id)).category,category);
    assert.equal(ownOrders(access.user.id).length,0);
  }
  assert.equal(store.prepare('SELECT count(*) n FROM receipts').get()?.n,0);
  assert.equal(store.prepare('SELECT count(*) n FROM outbox').get()?.n,0);
  assert.deepEqual(read(1).totals,{standard:3,media:3,tradex:3});
  assert.equal(read(1).cashUp,495000);
});

test('amendment retires only surplus passes, reissues on increase, and renders real approved ticket PDF',async()=>{
  const {ref}=saveComp(access,draft(2,'media'));
  const b=record(ref);
  const prior=verifyComplimentary(Number(b.id));
  const reduce=command(2,'amend',1);
  saveComp(access,reduce);
  assert.equal(saveComp(access,reduce).replay,true);
  assert.throws(()=>saveComp(access,{...reduce,request:randomUUID()}),{status:409});
  const after=verifyComplimentary(Number(b.id));
  assert.deepEqual(after.tickets,prior.tickets.slice(0,1));
  assert.equal(admissionCode(prior.tickets[1],2),null);
  const actor=compActor(ref);
  const order=ownOrder(actor,ref);
  assert.equal(order.tickets.length,1);
  const pdf=await ticketDocument(actor,ticketDocumentRequest(order,order.tickets[0].id),()=>{});
  assert.equal(pdf.headers.get('content-type'),'application/pdf');
  assert.ok((await pdf.arrayBuffer()).byteLength>5000);
  saveComp(access,command(2,'amend',4));
  const expanded=verifyComplimentary(Number(b.id));
  assert.equal(expanded.tickets.length,4);
  assert.ok(!expanded.tickets.includes(prior.tickets[1]));
  assert.equal(read(2).cashUp,220000);
  const cancel=command(2,'cancel');
  saveComp(access,cancel);
  assert.equal(saveComp(access,cancel).replay,true);
  assert.equal(read(2).cashUp,0);
  assert.equal(record(ref).status,'cancelled');
  assert.equal(store.prepare("SELECT count(*) n FROM tickets WHERE booking_id=? AND status<>'cancelled'").get(b.id)?.n,0);
  assert.throws(()=>processAdmission(access,{action:'inspect',entry:ref,show:2}));
});

test('a real issued pass admits once and prevents post-admission cancellation or guest changes',()=>{
  const {ref}=saveComp(access,draft(3));
  const [ticket]=verifyComplimentary(Number(record(ref).id)).tickets;
  const entry=admissionCode(ticket,3);
  assert.ok(entry);
  const {record:seen}=processAdmission(access,{action:'inspect',show:3,entry});
  const confirm={action:'admit',show:3,entry,selection:ticket,version:seen.version,request:randomUUID()};
  assert.equal(processAdmission(access,confirm).admitted,1);
  assert.throws(()=>processAdmission(access,{...confirm,request:randomUUID()}),{status:409});
  assert.throws(()=>saveComp(access,command(3,'cancel')),{status:409});
  assert.throws(()=>saveComp(access,command(3,'amend')),{status:409});
});

test('permission and fresh authentication remain effective inside the writer transaction',()=>{
  assert.throws(()=>saveComp(staff,draft(4)),{status:403});
  const grant=staffList(access.user)[0];
  changeStaff(access,{target:grant.id,version:grant.version,revision:grant.revision,role:'box-office',venues:['cape-town']});
  assert.throws(()=>saveComp(staff,draft(5)),{status:403});
  assert.throws(()=>compDesk(staff.user,5),{status:403});
  let checks=0;
  assert.throws(()=>saveComp({...staff,checkFresh(){if(++checks===2)throw Error('expired')}},draft(4)),/expired/);
  assert.equal(read(4).bookings!.length,0);
  saveComp(staff,draft(4));
  store.exec("UPDATE auth_accounts SET enabled=0 WHERE id='box'");
  assert.throws(()=>saveComp(staff,draft(4)),{status:403});
});

test('no public-only restrictions, pricing overrides, stale consent, invalid classes or restricted shows',()=>{
  for(const id of [6,7,8])assert.throws(()=>saveComp(access,draft(id)),{status:409});
  for(const patch of [{total:10},{category:'staff'},{guests:20},{promoCode:'QA'},{ageVersion:'old'},{consent:false}]){
    assert.throws(()=>saveComp(access,{...draft(9),...patch}));
  }
  const input=draft(9);
  store.exec("UPDATE shows SET time='20:00' WHERE id=9");
  assert.throws(()=>saveComp(access,input),{status:409});
  saveComp(access,draft(9));
  assert.equal(read(9).cashUp,165000);
});

test('contradictory proof, injected receipt or stray void identity fails closed',()=>{
  const {ref}=saveComp(access,draft(10));
  const {id}=record(ref);
  const inspect=()=>processAdmission(access,{action:'inspect',entry:ref,show:10});
  for(const sql of [
    "UPDATE bookings SET details=json_set(details,'$.complimentaryCategory','tradex') WHERE id=?",
    "INSERT INTO receipts(booking_id,amount,status) VALUES(?,1,'fully_paid')",
    "INSERT INTO tickets(booking_id,status) VALUES(?,'cancelled')",
  ]){
    store.exec('BEGIN');
    try{store.prepare(sql).run(id);assert.throws(()=>verifyComplimentary(Number(id)),{status:409})}
    finally{store.exec('ROLLBACK')}
  }
  assert.equal(inspect().record.balance,0);
});
