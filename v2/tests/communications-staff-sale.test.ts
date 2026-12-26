import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db,atomic} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {changeStaffSale} from '../lib/staff-sale';
import {activityDesk,updateActivity} from '../lib/communications-activity';
import {dailyReviews,runDaily,updateDaily} from '../lib/communications-daily';
import {paymentRecord,recordEft} from '../lib/payments';
import {manageBooking} from '../lib/management';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const venue='cape-town';
function account(id:string){
  const role=id==='owner'?'owner' as const:'reviewer' as const;
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(id,id,role);
  return {user:{id,name:id,role},check(){},checkFresh(){}};
}
const owner=account('owner'),creator=account('creator'),peer=account('peer'),other=account('other');
for(const {user} of [creator,peer,other]){
  changeStaff(owner,{target:user.id,version:1,revision:0,role:'venue-manager',venues:[user===other.user?'johannesburg':venue]});
}
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(defaultVenueSettings));
for(const id of [1,2]){
  store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30','active',0,'{}','{}','{}')").run(id,'2099-11-0'+id);
}
const now=Date.now(),day=86400000;
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Johannesburg'}).format(now);
const first=Date.parse(today+'T08:00:00+02:00')+day;
const run=(index:number)=>atomic(()=>runDaily(first+index*day));
const feed=(actor=creator)=>activityDesk(actor.user)!;
const history=(actor=creator)=>dailyReviews(actor.user,first).history;
function create(show:number){
  const fields={show,guests:3,first:'Fictional',last:'Guest',email:'fiction@example.invalid',phone:'+27821234567',
    option:'deposit',consent:true,ageVersion:ageRestrictionPolicy.version,
    allocations:[{zoneId:'golden-circle',paidPax:2,complimentaryPax:1,complimentaryCategory:'media'}]};
  const quote=changeStaffSale(creator,{...fields,action:'review'});
  assert.ok(quote.revision&&quote.balance);
  const request={...fields,action:'pay',revision:quote.revision,request:randomUUID()};
  const {ref}=changeStaffSale(creator,request);
  assert.ok(ref);
  assert.deepEqual(changeStaffSale(creator,request),{ref,replay:true});
  return {ref,balance:quote.balance};
}

test('verified staff sale reaches the scoped activity feed and only its creator’s daily review',()=>{
  const {ref,balance}=create(1);
  updateDaily(owner,{action:'daily',enabled:true,time:'08:00',subject:'Review {{reportDate}}',revision:0},now);
  const initial=feed();
  for(const who of [creator,peer,owner]){
    assert.deepEqual(feed(who).items.map(r=>r.topic),['payment-received','new-booking']);
    assert.ok(feed(who).items.every(row=>row.link==='/bookings?selected='+ref));
    assert.ok(!JSON.stringify(feed(who)).includes('example.invalid'));
  }
  assert.equal(feed(other).unread,0);
  updateActivity(creator,{action:'mark-read',id:initial.items[0].id});
  assert.equal(feed().unread,1);
  assert.equal(feed(peer).unread,2);
  assert.equal(run(0),1);
  assert.equal(run(0),0);
  assert.equal(history(peer).length,0);
  assert.equal(history(owner).length,0);
  assert.equal(history(other).length,0);
  const [item]=history()[0].items;
  assert.equal(item.ref,ref);
  assert.equal(item.guests,3);
  assert.equal(item.payment,'Deposit paid');
  assert.deepEqual(item.attention,['Table needed','Payment outstanding']);
  const receipt={confirmed:true,ref,version:paymentRecord(owner.user,ref).version,received:'2025-01-01',
    bank:randomUUID(),note:'Reviewed fictional bank receipt',request:randomUUID(),amount:(balance/100).toFixed(2)};
  recordEft(owner,receipt);
  assert.equal(recordEft(owner,receipt).replay,true);
  assert.equal(feed().items.filter(item=>item.topic==='payment-received').length,2);
  assert.equal(run(1),1);
  assert.deepEqual(history().map(h=>h.items[0].payment),['Paid','Deposit paid']);
  assert.deepEqual(history()[0].items[0].attention,['Table needed']);
  const preview=manageBooking(peer,{ref,action:'cancellation-preview'},true);
  assert.ok('revision' in preview);
  manageBooking(peer,{ref,action:'cancel',revision:preview.revision,reason:'Fictional review',request:randomUUID()},true);
  assert.equal(feed().items[0].message,'Booking cancelled: '+ref);
  assert.equal(run(2),1);
  assert.deepEqual(history()[0].items[0].attention,['Cancelled record']);
  assert.equal(history()[0].items[0].tables,'Not required');
  assert.equal(history(peer).length,0);
  assert.equal(run(8),0);
});

test('changed sale evidence, restored grants and reprovisioned accounts cannot inherit staff sale digests',()=>{
  const {ref}=create(2);
  assert.equal(run(9),1);
  assert.ok(history().some(d=>d.items.some(item=>item.ref===ref)));
  store.exec('SAVEPOINT held_receipt');
  try{
    store.prepare('UPDATE receipts SET fee=0 WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)').run(ref);
    assert.ok(!feed().items.some(item=>item.link.endsWith(ref)));
    assert.ok(!history().some(d=>d.items.some(item=>item.ref===ref)));
    assert.equal(dailyReviews(owner.user,first+10*day).preview.length,0);
  }finally{store.exec('ROLLBACK TO held_receipt; RELEASE held_receipt')}
  assert.ok(feed().items.some(item=>item.link.endsWith(ref)));
  store.exec('SAVEPOINT reissued_account');
  try{
    store.prepare('UPDATE auth_accounts SET version=version+1 WHERE id=?').run(creator.user.id);
    store.prepare('UPDATE staff_grants SET account_version=2 WHERE actor=?').run(creator.user.id);
    assert.equal(history().length,0);
    assert.equal(dailyReviews(owner.user,first+10*day).preview.length,0);
  }finally{store.exec('ROLLBACK TO reissued_account; RELEASE reissued_account')}
  for(const [revision,location] of [[1,'johannesburg'],[2,venue]]){
    changeStaff(owner,{target:creator.user.id,version:1,revision,role:'venue-manager',venues:[location]});
    assert.equal(history().length,0);
    assert.equal(feed().items.length,0);
  }
  assert.equal(run(10),0);
  assert.ok(feed(peer).items.some(item=>item.link.endsWith(ref)));
});
