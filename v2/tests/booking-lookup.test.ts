import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {decideLocalCheckout,expireHolds} from '../lib/checkout';
import {ownOrder,placeGuest,renameTicket,reserveGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {findBooking,manageBooking} from '../lib/management';
import {readBookingContact,saveBookingContact} from '../lib/register-edits';
import {changePromotion} from '../lib/promotions-settings';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const settings=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)
  Object.assign(settings.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(settings));
for(let id=1;id<=12;id++)
  store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30','active',0,'{}','{}','{}')")
    .run(id,id===2?'johannesburg':'cape-town','2099-06-'+String(id).padStart(2,'0'));
const owner={user:{id:'owner',role:'owner' as const,name:'Owner'},check(){},checkFresh(){}};
const customer=(id:string)=>({user:{id,role:'reviewer' as const,name:'Fictional'},check(){},checkFresh(){throw Error('staff only')}});
const base:GuestDraft={kind:'booking',venue:'cape-town',showId:1,zone:'golden-circle',guests:2,first:'Alex',last:'Guest',
  email:'alex@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',
  meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
function book(id:string,options:Partial<GuestDraft>={}){
  const draft={...base,...options};
  return placeGuest(id,draft,randomUUID(),reviewGuest(draft).version,true);
}
const email=(ref:string,value=base.email)=>({action:'find',bookingReference:ref,verificationType:'email',emailAddress:value,location:null});
const mobile=(ref:string,value='082 123 4567')=>({action:'find',bookingReference:ref,verificationType:'mobile',mobileNumber:value});
const miss={status:404,message:"We couldn't locate a booking matching those details."};
const limited={status:429,message:'Too many requests. Please wait a moment and try again.'};

test('no order, wrong account, mismatched contact or venue and malformed queries return the one release message',()=>{
  const access=customer('buyer');
  assert.throws(()=>findBooking(access,email('ZNG-ABC234')),miss);
  assert.equal(store.prepare("SELECT 1 FROM sqlite_schema WHERE name='guest_orders'").get(),undefined);
  const {ref}=book('buyer',{showId:2,venue:'johannesburg'});
  const before=store.prepare('SELECT count(*) n FROM events').get()?.n;
  assert.deepEqual(findBooking(access,{...email(' '+ref.toLowerCase()+' ',' ALEX@EXAMPLE.INVALID '),location:'johannesburg'}),{ref});
  assert.deepEqual(findBooking(access,mobile(ref)),{ref});
  assert.deepEqual(findBooking(access,mobile(ref,'+27821234567')),{ref});
  assert.throws(()=>findBooking(access,{...email(ref),location:'cape-town'}),miss);
  assert.throws(()=>findBooking(access,email(ref,'alex+alias@example.invalid')),miss);
  assert.throws(()=>findBooking(access,mobile(ref,'082 111 2222')),miss);
  assert.throws(()=>findBooking(customer('other'),email(ref)),miss);
  assert.throws(()=>findBooking(owner,mobile(ref)),miss);
  for(const change of [{verificationType:'other'},{emailAddress:''},{emailAddress:42},{location:'joburg'},
    {mobileNumber:base.phone},{returnTickets:true},{bookingReference:ref+'-01'},{bookingReference:null}]){
    assert.throws(()=>findBooking(customer('invalid'),{...email(ref),...change}),miss);
  }
  assert.equal(store.prepare('SELECT count(*) n FROM events').get()?.n,before);
  const counters=store.prepare('SELECT * FROM management_limits').all();
  assert.ok(counters.every(row=>/^[\da-f]{64}$/.test(String(row.scope))));
  for(const value of [ref,base.email,base.phone,'buyer','invalid'])assert.ok(!JSON.stringify(counters).includes(value));
});

test('only current booking contacts qualify, never ticket aliases, stale edited contacts or another booking',()=>{
  const access=customer('contacts');
  const {ref,tickets}=book(access.user.id,{showId:3});
  const ticket=tickets[1];
  renameTicket(access.user.id,ref,ticket.id,ticket.revision,'Alternative Guest',access.check,
    {email:'alias@example.invalid',mobile:'+27 82 222 3333'});
  assert.throws(()=>findBooking(access,email(ref,'alias@example.invalid')),miss);
  assert.throws(()=>findBooking(access,mobile(ref,'0822223333')),miss);
  const current=readBookingContact(owner.user,ref);
  saveBookingContact(owner.user,{...current,request:randomUUID(),
    values:{...current.values,email:'corrected@example.invalid',phone:'+27 82 456 7890'}},owner.check);
  assert.throws(()=>findBooking(access,email(ref)),miss);
  assert.throws(()=>findBooking(access,mobile(ref)),miss);
  assert.deepEqual(findBooking(access,email(ref,'corrected@example.invalid')),{ref});
  assert.deepEqual(findBooking(access,mobile(ref,'0824567890')),{ref});
  const second=book(access.user.id,{showId:4});
  assert.throws(()=>findBooking(access,email(second.ref,'corrected@example.invalid')),miss);
  assert.deepEqual(findBooking(access,email(second.ref)),{ref:second.ref});
});

test('holds, closed checkout, imported or archived records, void tickets and inconsistent receipts never disclose a reference',()=>{
  const access=customer('states');
  const draft={...base,showId:5};
  const key=randomUUID();
  const held=reserveGuest(access.user.id,draft,key,reviewGuest(draft).version,true);
  assert.throws(()=>findBooking(access,email(held)),miss);
  expireHolds(Date.now()+3600000);
  assert.throws(()=>findBooking(access,email(held)),miss);
  const cancelledKey=randomUUID();
  const closed=reserveGuest(access.user.id,draft,cancelledKey,reviewGuest(draft).version,true);
  decideLocalCheckout(access.user.id,cancelledKey,'cancelled');
  assert.throws(()=>findBooking(access,email(closed)),miss);
  for(const [index,query] of [
    'UPDATE bookings SET imported=1 WHERE ref=?','UPDATE bookings SET archived=1 WHERE ref=?',
    "UPDATE bookings SET payment='refunded' WHERE ref=?",
    "UPDATE tickets SET status='void' WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)",
    'UPDATE receipts SET amount=amount-1 WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)',
    "UPDATE guest_orders SET actor='another' WHERE ref=?"
  ].entries()){
    const {ref}=book(access.user.id,{showId:index+6});
    store.prepare(query).run(ref);
    assert.throws(()=>findBooking(access,mobile(ref)),miss);
    assert.throws(()=>findBooking(customer('another'),mobile(ref)),miss);
  }
  const {ref}=book(access.user.id,{showId:12});
  const preview=manageBooking(owner,{action:'cancellation-preview',ref},true);
  assert.ok('revision' in preview);
  manageBooking(owner,{action:'cancel',ref,revision:preview.revision,reason:'Fictional cancellation',request:randomUUID()},true);
  assert.throws(()=>findBooking(access,mobile(ref)),miss);
  assert.equal(ownOrder(access.user.id,ref).status,'cancelled');
});

test('lookup accepts a proven fully discounted native ticket without opening a payment or issuing a new pass',()=>{
  const access=customer('discounted'),code='QA-FIND-ORDER';
  const saved=changePromotion(owner,{action:'create',name:'Fictional zero value',code,showId:1,location:'cape-town',
    usageLimit:1,discountValue:100,discountType:'percentage',validFrom:'',validUntil:''});
  changePromotion(owner,{action:'activate',...saved});
  const {ref,total}=book(access.user.id,{promoCode:code});
  assert.equal(total,0);
  const count=()=>store.prepare('SELECT count(*) n FROM admission_tickets').get()?.n;
  const before=count();
  assert.deepEqual(findBooking(access,mobile(ref)),{ref});
  assert.equal(count(),before);
  assert.equal(store.prepare('SELECT 1 FROM checkout_holds h JOIN bookings b ON b.id=h.booking_id WHERE b.ref=?').get(ref),undefined);
});

test('actor and reference windows count all methods and remain independent of management, with no lockout spillover',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const access=customer('limited-actor'),{ref}=book(access.user.id);
  const interrupted={...access,check:(()=>{let calls=0;return ()=>{if(++calls===2)throw Error('expired')}})()};
  assert.throws(()=>findBooking(interrupted,email(ref)),/expired/);
  for(let i=0;i<7;i++)assert.throws(()=>findBooking(access,i%2?email(ref.toLowerCase(),'incorrect@example.invalid'):
    mobile(' '+ref+' ','082 999 8888')),miss);
  assert.deepEqual(findBooking(access,email(ref)),{ref});
  assert.throws(()=>findBooking(access,{...mobile(ref),location:'cape-town'}),limited);
  assert.throws(()=>findBooking(customer('other-actor'),mobile(ref)),miss);
  assert.throws(()=>manageBooking(access,{action:'move-options',ref,mobile:'invalid'}),{status:404});
  for(let i=0;i<21;i++)assert.throws(()=>findBooking(access,email('ZNG-'+String(i).padStart(6,'0'))),miss);
  assert.throws(()=>findBooking(access,email('ZNG-ABC999')),limited);
  t.mock.timers.tick(299999);
  assert.throws(()=>findBooking(access,email(ref)),limited);
  t.mock.timers.tick(1);
  assert.deepEqual(findBooking(access,mobile(ref)),{ref});
});
