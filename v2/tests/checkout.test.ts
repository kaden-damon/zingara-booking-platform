import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {performanceById} from '../lib/availability';
import {expireHolds,decideLocalCheckout} from '../lib/checkout';
import {maintenanceState,saveMaintenance} from '../lib/maintenance';
import {reserveGuest,recoverGuest,reviewGuest,ownOrder,resumeGuest} from '../lib/guest';
import {processAdmission} from '../lib/admission';
import type {GuestDraft} from '../lib/guest-types';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const settings=structuredClone(defaultVenueSettings);
Object.assign(settings.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','test',?)").run(JSON.stringify(settings));
const draft:GuestDraft={kind:'booking',showId:1,venue:'cape-town',zone:'golden-circle',guests:2,
  first:'Lake',last:'Test',email:'example@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,
  attending:'',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
const access={user:{id:'staff',role:'owner' as const,name:'Door'},check(){},checkFresh(){}};
for(let n=1;n<=12;n++)store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30','active',0,'{}','{}','{}')")
  .run(n,'2099-05-'+String(n).padStart(2,'0'));
function reserve(showId:number){
  const key=randomUUID(),request={...draft,showId};
  const version=reviewGuest(request).version;
  const ref=reserveGuest('guest',request,key,version,true);
  assert.equal(reserveGuest('guest',request,key,version,true),ref);
  const held=store.prepare('SELECT * FROM checkout_holds h JOIN bookings b ON b.id=h.booking_id WHERE b.ref=?').get(ref)!;
  assert.equal(Number(held.expires)-Number(held.started),1800000);
  assert.deepEqual([held.payment,held.status,held.paid,held.balance],['pending_payment','pending_payment',0,held.total]);
  assert.throws(()=>ownOrder('guest',ref),{status:404});
  assert.throws(()=>processAdmission(access,{action:'inspect',entry:ref,show:showId}));
  assert.deepEqual(recoverGuest('other',key),{ref:null});
  assert.throws(()=>resumeGuest('other',key),{status:409});
  return {ref,key,id:Number(held.id),expires:Number(held.expires)};
}
const remaining=(n:number)=>performanceById(n)!.offers.find(o=>o.zone===draft.zone)!.remaining;
test('server-side deadline releases only the held seats and cannot be revived by retry',()=>{
  const before=remaining(1);
  const {key,expires,id}=reserve(1);
  assert.equal(remaining(1),before-2);
  assert.equal(expireHolds(expires-1),0);
  assert.equal(expireHolds(expires),1);
  assert.equal(expireHolds(expires),0);
  assert.equal(remaining(1),before);
  assert.deepEqual(recoverGuest('guest',key),{ref:null,checkout:{closed:true}});
  assert.throws(()=>resumeGuest('guest',key),{status:409});
  assert.equal(store.prepare('SELECT outcome FROM checkout_decisions WHERE booking_id=?').get(id)?.outcome,'expired');
  assert.equal(store.prepare('SELECT count(*) n FROM receipts').get()?.n,0);
});
test('an original timely approval protects capacity through expiry, lost access and interrupted ticket issuance',()=>{
  const before=remaining(2);
  const {key,id,expires}=reserve(2);
  assert.throws(()=>decideLocalCheckout('guest',key,'approved',()=>{throw Error('Revoked')}),/Revoked/);
  const count=()=>store.prepare('SELECT count(*) n FROM checkout_decisions WHERE booking_id=?').get(id)?.n;
  assert.equal(count(),0);
  decideLocalCheckout('guest',key,'approved');
  decideLocalCheckout('guest',key,'approved');
  assert.equal(count(),1);
  assert.throws(()=>decideLocalCheckout('guest',key,'failed'),{status:409});
  assert.equal(expireHolds(expires+1),0);
  assert.equal(remaining(2),before-2);
  store.exec("CREATE TRIGGER fault BEFORE INSERT ON tickets BEGIN SELECT RAISE(ABORT,'ticket fault'); END;");
  try{assert.throws(()=>resumeGuest('guest',key),/ticket fault/)}finally{store.exec('DROP TRIGGER fault')}
  assert.equal(store.prepare('SELECT count(*) n FROM receipts WHERE booking_id=?').get(id)?.n,0);
  const result=resumeGuest('guest',key);
  assert.equal(resumeGuest('guest',key).ref,result.ref);
  assert.equal(result.payment,110000);
  assert.equal(result.tickets.length,2);
  assert.equal(store.prepare('SELECT gross FROM checkout_decisions WHERE booking_id=?').get(id)?.gross,111000);
  assert.equal(store.prepare('SELECT count(*) n FROM receipts WHERE booking_id=?').get(id)?.n,1);
  assert.throws(()=>store.exec('DELETE FROM checkout_decisions'),/retained/);
  assert.throws(()=>store.exec('UPDATE checkout_holds SET due=1'),/immutable/);
});
test('server failures and cancellations leave no tickets or receipts and cannot change later',()=>{
  for(const [n,result] of [[3,'cancelled'],[4,'failed']] as const){
    const before=remaining(n);
    const {key,id}=reserve(n);
    decideLocalCheckout('guest',key,result);
    assert.equal(remaining(n),before);
    assert.throws(()=>resumeGuest('guest',key),{status:409});
    assert.equal(store.prepare('SELECT count(*) n FROM tickets WHERE booking_id=?').get(id)?.n,0);
    assert.equal(store.prepare('SELECT count(*) n FROM receipts WHERE booking_id=?').get(id)?.n,0);
    assert.equal(store.prepare('SELECT outcome FROM checkout_decisions WHERE booking_id=?').get(id)?.outcome,result);
  }
});
test('paid, issued, communicated or changed records cannot expire into available seats',()=>{
  for(const [i,query] of [
    "INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,110000,1000,'deposit_paid')",
    "INSERT INTO tickets(booking_id,status) VALUES(?,'valid')",
    "INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'booking-confirmation','{}')",
    "UPDATE bookings SET status='confirmed' WHERE id=?",
    "UPDATE bookings SET imported=1 WHERE id=?",
    "UPDATE bookings SET paid=1 WHERE id=?",
  ].entries()){
    const {id,expires}=reserve(5+i);
    store.prepare(query).run(id);
    expireHolds(expires+1);
    assert.equal(store.prepare('SELECT archived FROM bookings WHERE id=?').get(id)?.archived,0);
  }
});

test('maintenance stops new sales and decisions but never discards timely approval, replays or expiry',()=>{
  const admin={...access,user:{...access.user,id:'owner'}};
  const set=(mode:'bookings'|'payments'|'full'|'off')=>{
    const {config,revision}=maintenanceState();
    config.public.enabled=mode!=='off';
    config.public.scope=mode==='off'?'full':mode;
    saveMaintenance(admin,{config,revision,confirmed:true});
  };
  const allowed=reserve(10),unpaid=reserve(11);
  const d={...draft,showId:12},version=reviewGuest(d).version;
  decideLocalCheckout('guest',allowed.key,'approved');
  set('payments');
  const capacity=remaining(12);
  assert.throws(()=>reserveGuest('guest',d,randomUUID(),version,true),{status:503});
  assert.equal(remaining(12),capacity);
  assert.throws(()=>resumeGuest('guest',unpaid.key),{status:503});
  assert.equal(store.prepare('SELECT count(*) n FROM checkout_decisions WHERE booking_id=?').get(unpaid.id)!.n,0);
  set('full');
  assert.throws(()=>reviewGuest(d),{status:503});
  assert.equal(resumeGuest('guest',allowed.key).ref,allowed.ref);
  assert.equal(resumeGuest('guest',allowed.key).ref,allowed.ref);
  assert.equal(store.prepare('SELECT count(*) n FROM receipts WHERE booking_id=?').get(allowed.id)!.n,1);
  expireHolds(unpaid.expires+1);
  assert.equal(store.prepare('SELECT outcome FROM checkout_decisions WHERE booking_id=?').get(unpaid.id)!.outcome,'expired');
  set('bookings');
  assert.throws(()=>reserveGuest('guest',d,randomUUID(),version,true),{status:503});
  set('off');
  assert.equal(reviewGuest(d).version,version);
});
