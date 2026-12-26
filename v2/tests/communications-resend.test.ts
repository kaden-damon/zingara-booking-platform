import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {changeBookingLock} from '../lib/booking-locks';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {processAdmission} from '../lib/admission';
import {changePause} from '../lib/communications-pauses';
import {compose,composeOptions} from '../lib/communications-compose';
import {changeRule,dispatch,mailbox} from '../lib/communications';

process.env.Z2_MEMORY='1';
const store=db(),venue='cape-town';
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
function account(id:string){
  const user={id,name:'Fictional '+id,role:id==='owner'?'owner' as const:'reviewer' as const};
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')")
    .run(id,user.name,user.role);
  return {user,check(){},checkFresh(){}};
}
const owner=account('owner'),guest=account('guest'),staff=account('staff'),foreign=account('foreign'),marketing=account('marketing');
for(const {user} of [staff,foreign,marketing])changeStaff(owner,{target:user.id,revision:0,version:1,
  role:user===marketing.user?'marketing':'box-office',venues:[user===foreign.user?'johannesburg':venue]});
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const ticket='ticket-resend',confirmation='confirmation-resend',now=Date.parse('2099-03-12T16:00:00+02:00');
function booking(showId:number){
  store.prepare("INSERT INTO shows VALUES(?,?,'2099-03-13','18:00','active',0,?,'{}','{}')").run(showId,venue,
    JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1250}}));
  const draft:GuestDraft={kind:'booking',venue,showId,guests:2,zone:'golden-circle',first:'Lake',last:'Guest',
    email:'example'+showId+'@example.invalid',phone:'+2782123456'+showId,company:'',requests:'',attending:'Sky Example',
    callback:false,meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const result=placeGuest(guest.user.id,draft,randomUUID(),reviewGuest(draft).version,true);
  dispatch(now);
  return result;
}
function preview(ref:string,kind:string,at=now){
  const body={ref,venue,kind};
  const checked=compose(staff,{...body,action:'preview'},at);
  assert.ok('version' in checked);
  return {checked,save:{...body,version:checked.version,request:randomUUID(),action:'file'}};
}
function file(save:Record<string,unknown>,at=now){
  const result=compose(staff,save,at);
  assert.ok('id' in result);
  return result;
}
function inbox(ref:string,topic:string){
  const filters={q:ref,topic};
  const item=mailbox(guest.user,filters,true);
  return {...item,body:item.count?mailbox(guest.user,{...filters,id:String(item.rows[0].id)},true).body:null};
}
const denied={status:409};

test('controlled resend rebuilds the lead ticket or original confirmation separately and never changes an admission identity',()=>{
  const {ref,showId}=booking(1);
  const original=inbox(ref,'booking-confirmation').body!;
  const passes=()=>store.prepare(`SELECT t.id,t.status,a.digest FROM tickets t JOIN admission_tickets a ON a.ticket=t.id
    JOIN bookings b ON t.booking_id=b.id WHERE b.ref=? ORDER BY t.id`).all(ref);
  const before=passes();
  const resend=preview(ref,ticket),again=preview(ref,confirmation);
  assert.equal(again.checked.message,original.message);
  assert.equal(resend.checked.subject,'Your Zingara Ticket · '+ref);
  assert.ok(resend.checked.message.startsWith('ZINGARA · THE ROYAL COUNTESS\nYOUR TICKET\nGuest: Sky Example\nBooking reference: '+ref+'\n'));
  assert.ok(resend.checked.message.includes('Guest information: Ticket 1 of 2'));
  assert.ok(resend.checked.message.includes('Open live ticket: http://localhost:4270/book?ref='+ref));
  assert.doesNotMatch(JSON.stringify(resend.checked),/Ticket reference:|qr_payload|ticketCode|sealed|digest/i);
  assert.equal(inbox(ref,ticket).count,0);
  for(const patch of [{message:'New text'},{subject:'Changed'},{to:'other@example.invalid'},{channel:'push'},
    {actor:'other'},{kind:confirmation},{version:'stale'}])assert.throws(()=>file({...resend.save,...patch}));
  const first=file(resend.save);
  assert.equal(first.replay,false);
  assert.deepEqual(file(resend.save,now+120000),{...first,replay:true});
  assert.deepEqual(file({...resend.save,request:randomUUID()},now+60000),{...first,replay:true});
  assert.throws(()=>file({...again.save,request:resend.save.request}),denied);
  assert.equal(file(again.save).replay,false);
  assert.deepEqual(inbox(ref,confirmation).body,original);
  assert.equal(inbox(ref,ticket).body!.message,resend.checked.message);
  assert.equal(inbox(ref,ticket).body!.to,'example1@example.invalid');
  assert.equal(inbox(ref,'booking-confirmation').count,1);
  assert.equal(inbox(ref,'payment-received').count,1);
  assert.equal(file({...resend.save,request:randomUUID()},now+60001).replay,false);
  assert.equal(dispatch(now+60002).delivered,0);
  assert.equal(inbox(ref,ticket).count,2);
  assert.equal(mailbox(staff.user,{q:ref,topic:ticket},true).count,0);
  assert.equal(mailbox(foreign.user,{q:ref,topic:ticket},false).count,0);
  assert.equal(mailbox(staff.user,{q:ref,topic:ticket},false).count,2);
  assert.deepEqual(passes(),before);
  assert.equal(processAdmission(staff,{action:'inspect',show:showId,entry:ref}).record.entered,0);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND actor='staff' AND action='communication.ticket-resend'").get(ref)?.n,2);
});

test('resend checks venue, live grant, exclusive editor, fresh access, original buyer, payment and ticket validity at filing',()=>{
  const {ref,showId,tickets}=booking(2);
  const {save}=preview(ref,ticket);
  assert.deepEqual(composeOptions(marketing.user).resendVenues,[]);
  for(const user of [guest,foreign,marketing])assert.throws(()=>compose(user,save,now),{status:403});
  assert.throws(()=>compose(owner,save,now),denied);
  const editor=randomUUID(),holder=changeBookingLock(owner,{action:'acquire',ref,editor}).lock!;
  assert.throws(()=>file(save),denied);
  changeBookingLock(owner,{action:'release',ref,editor,lockId:holder.id});
  let calls=0;
  assert.throws(()=>compose({...staff,checkFresh(){if(++calls===2)throw Error('session expired')}},save,now),/session expired/);
  const id=store.prepare('SELECT id FROM bookings WHERE ref=?').get(ref)!.id;
  const details=JSON.parse(String(store.prepare('SELECT details FROM bookings WHERE id=?').get(id)?.details));
  details.customer.email='changed@example.invalid';
  const original=Number(store.prepare('SELECT amount FROM receipts WHERE booking_id=?').get(id)?.amount);
  for(const [table,key,value,selection,status] of [
    ['staff_grants','role','marketing',"actor='staff'",403],
    ['guest_orders','actor','other','booking_id='+id,409],
    ['guest_orders','actor','internal-staff:ref','booking_id='+id,404],
    ['bookings','details',JSON.stringify(details),'id='+id,409],
    ['bookings','payment','refunded','id='+id,404],
    ['bookings','status','cancelled','id='+id,404],
    ['bookings','archived',1,'id='+id,404],
    ['bookings','imported',1,'id='+id,404],
    ['receipts','amount',original-1,'booking_id='+id,409],
    ['tickets','status','cancelled','id='+tickets[0].id,409],
  ] as const){
    const saved=store.prepare('SELECT '+key+' FROM '+table+' WHERE '+selection).get()![key];
    const update=store.prepare('UPDATE '+table+' SET '+key+'=? WHERE '+selection);
    update.run(value);
    try{assert.throws(()=>file(save),{status})}finally{update.run(saved)}
  }
  const inspection=processAdmission(staff,{action:'inspect',show:showId,entry:ref});
  processAdmission(staff,{action:'admit',show:showId,entry:ref,version:inspection.record.version,selection:tickets[0].id,request:randomUUID()});
  assert.throws(()=>file(save),denied);
  assert.equal(inbox(ref,ticket).count,0);
  assert.equal(store.prepare("SELECT 1 FROM outbox WHERE topic='ticket-resend' AND booking_id=?").get(id),undefined);
});

test('customer pause bypass is confined to ticket resend, and a changed confirmation rule suppresses only its intended copy',()=>{
  const {ref}=booking(3);
  const notice=preview(ref,confirmation);
  const customer=Number(store.prepare('SELECT customer_id FROM bookings WHERE ref=?').get(ref)?.customer_id);
  changePause(owner,{customer,channel:'email',action:'pause',reason:'Updating booking details',revision:0,request:randomUUID(),duration:'1-hour'},now);
  const paused=file(notice.save);
  assert.ok(paused.reason);
  assert.ok(preview(ref,confirmation).checked.reason);
  assert.equal(file(preview(ref,ticket).save).reason,null);
  assert.equal(file(notice.save,now+3600001).replay,true);
  assert.equal(inbox(ref,confirmation).count,0);
  const resumed=preview(ref,confirmation,now+3600001);
  assert.equal(resumed.checked.reason,null);
  changeRule(owner,{topic:'booking-confirmation',revision:0,enabled:false});
  assert.equal(file(resumed.save,now+3600001).reason,'Notification disabled.');
  assert.equal(mailbox(staff.user,{q:ref,topic:confirmation,state:'suppressed'},false).count,2);
  assert.equal(inbox(ref,ticket).count,1);
  assert.deepEqual(store.prepare('PRAGMA foreign_key_check').all(),[]);
});
