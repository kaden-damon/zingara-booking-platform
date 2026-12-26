import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {activityDesk,updateActivity} from '../lib/communications-activity';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {blankCorporate} from '../lib/corporate-request';
import {manageBooking} from '../lib/management';
import {recordEft,paymentRecord} from '../lib/payments';
import {processAdmission} from '../lib/admission';
import {updateEnquiry} from '../lib/enquiry-actions';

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
const owner=account('owner');
function staff(id:string,role:string,other=false){
  const who=account(id);
  changeStaff(owner,{target:id,version:1,revision:0,role,venues:[other?'johannesburg':venue]});
  return who;
}
const office=staff('office','box-office-staff'),manager=staff('manager','venue-manager'),floor=staff('floor','floor-manager');
const finance=staff('finance','finance'),other=staff('other','venue-manager',true),buyer=account('visitor');
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
store.exec(`INSERT INTO shows VALUES(1,'cape-town','2099-10-14','19:00','active',0,'{}','{}','{}'),
  (2,'cape-town','2099-10-15','19:00','sold_out',0,'{}','{}','{}');`);
const draft:GuestDraft={kind:'booking',showId:1,venue,guests:2,zone:'golden-circle',first:'Guest',last:'Fictional',
  email:'fictional@example.invalid',phone:'+27 82 123 4567',company:'',requests:'',attending:'',callback:false,meals:{},
  consent:true,ageVersion:ageRestrictionPolicy.version};
function submit(overrides:Partial<GuestDraft>={}){
  const purchase={...draft,...overrides};
  return placeGuest('visitor',purchase,randomUUID(),reviewGuest(purchase).version,true).ref;
}
const feed=(access=owner)=>activityDesk(access.user)!;
test('activity uses the completed action, active role and venue, never a duplicate admission, blank push or checkout intent',()=>{
  const ref=submit();
  assert.equal(feed().unread,2);
  assert.equal(feed(office).unread,2);
  assert.equal(feed(manager).unread,2);
  assert.equal(feed(floor).unread,0);
  assert.equal(feed(other).unread,0);
  assert.equal(activityDesk(finance.user),null);
  assert.equal(activityDesk(buyer.user),null);
  assert.deepEqual(feed().items.map(n=>n.title),['Payment Received','New Booking']);
  assert.equal(feed().items[0].link,'/bookings?selected='+ref);
  assert.ok(!JSON.stringify(feed()).includes('example.invalid'));
  const {record}=processAdmission(owner,{action:'inspect',show:1,entry:ref});
  const command={action:'admit',show:1,entry:ref,version:record.version,selection:'remaining',request:randomUUID()};
  assert.equal(processAdmission(owner,command).admitted,2);
  assert.equal(processAdmission(owner,command).replay,true);
  assert.equal(feed().unread,3);
  assert.equal(feed(manager).items[0].message,'Guest checked in: '+ref);
  assert.equal(feed(office).unread,2);
  const adminRef=submit(),version=paymentRecord(owner.user,adminRef).version;
  const receipt={confirmed:true,note:'Checked test receipt',ref:adminRef,version,amount:'100.00',bank:randomUUID(),request:randomUUID(),received:'2026-01-01'};
  recordEft(owner,receipt);
  recordEft(owner,receipt);
  assert.equal(feed().items.filter(n=>n.message==='Payment received: '+adminRef).length,2);
  const cancelRef=submit();
  const preview=manageBooking(owner,{ref:cancelRef,action:'cancellation-preview'},true);
  assert.ok('revision' in preview);
  manageBooking(owner,{ref:cancelRef,action:'cancel',reason:'Private activity review',revision:preview.revision,request:randomUUID()},true);
  assert.equal(feed().items[0].message,'Booking cancelled: '+cancelRef);
  const request=submit({kind:'corporate',company:'Fictional',guests:23,corporate:blankCorporate(venue,'2099-11-25')});
  assert.equal(feed().items[0].link,'/enquiries?kind=corporate&q='+request);
  const waitlist=submit({kind:'waitlist',zone:'',showId:2});
  const promote={action:'promote',ref:waitlist,revision:0,request:randomUUID()};
  updateEnquiry(owner,promote);
  updateEnquiry(owner,promote);
  assert.equal(feed().items[0].link,'/enquiries?kind=waitlist&q='+waitlist);
  assert.equal(feed(office).items.filter(n=>n.topic==='waitlist-promotion').length,1);
  assert.equal(feed(floor).unread,0);
  assert.equal(feed(other).unread,0);
});

test('mark one, mark visible and trigger visibility are private to the current generation and reject stale lists',()=>{
  const initial=feed(office);
  assert.ok(initial.unread);
  const mark={action:'mark-read',id:initial.items[0].id};
  assert.throws(()=>updateActivity(buyer,mark),{status:403});
  assert.throws(()=>updateActivity(other,mark),{status:404});
  let calls=0;
  assert.throws(()=>updateActivity({...office,check(){if(++calls>1)throw Error('expired')}},mark),/expired/);
  assert.equal(feed(office).unread,initial.unread);
  updateActivity(office,mark);
  updateActivity(office,mark);
  assert.equal(feed(office).unread,initial.unread-1);
  assert.equal(feed(office).items[0].read,true);
  assert.equal(feed().items[0].read,false);
  const mute={action:'activity-preference',topic:'new-booking',enabled:false,revision:initial.revision};
  assert.throws(()=>updateActivity(office,{...mute,topic:'scam-report'}),{status:400});
  updateActivity(office,mute);
  assert.throws(()=>updateActivity(office,mute),{status:409});
  assert.equal(feed(office).items.some(i=>i.topic==='new-booking'),false);
  assert.ok(feed(manager).items.some(i=>i.topic==='new-booking'));
  const prior=feed(office);
  submit();
  assert.throws(()=>updateActivity(office,{action:'mark-all-read',version:prior.version}),{status:409});
  updateActivity(office,{action:'mark-all-read',version:feed(office).version});
  assert.equal(feed(office).unread,0);
  updateActivity(office,{...mute,enabled:true,revision:feed(office).revision});
  assert.ok(feed(office).unread>0);
  changeStaff(owner,{target:'office',version:1,revision:1,role:'box-office-staff',venues:['johannesburg']});
  assert.equal(feed(office).items.length,0);
  changeStaff(owner,{target:'office',version:1,revision:2,role:'box-office-staff',venues:[venue]});
  assert.equal(feed(office).items.length,0);
  submit();
  assert.equal(feed(office).unread,2);
  store.prepare("UPDATE auth_accounts SET version=version+1 WHERE id='office'").run();
  assert.equal(activityDesk(office.user),null);
  assert.throws(()=>updateActivity(office,mark),{status:403});
});
