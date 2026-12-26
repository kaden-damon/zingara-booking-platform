import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {personFields,companyFields} from '../lib/customer-fields';
import {changeCustomer} from '../lib/customers';
import {corporateCreate} from '../lib/corporate-desk';
import {changeCorporate,reviewAllocation} from '../lib/corporate-office';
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

test('verified Corporate checkout alerts are local, venue and preference scoped, and separate from later bank receipts',()=>{
  const clerk=staff('clerk','box-office-staff');
  updateActivity(clerk,{action:'activity-preference',topic:'payment-received',enabled:false,revision:feed(clerk).revision});
  const blank=(fields:Record<string,string>)=>Object.fromEntries(Object.keys(fields).map(k=>[k,'']));
  const base={action:'create',id:null,revision:0,venue};
  const firm=changeCustomer(owner,{...base,tab:'companies',request:randomUUID(),
    values:{...blank(companyFields),legalName:'Fictional Media'}});
  const person=changeCustomer(owner,{...base,tab:'customers',request:randomUUID(),
    values:{...blank(personFields),name:'Lia Snow',email:'lia@example.invalid',mobile:'+27824445555'}});
  changeCustomer(owner,{tab:'customers',id:person.id,action:'link',request:randomUUID(),revision:1,companyRevision:1,company:firm.id});
  for(const option of ['full','deposit'] as const){
    const show=option==='full'?3:4;
    store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30','active',0,'{}','{}','{}')").run(show,'2099-11-0'+show);
    const d=corporateCreate(owner,show,undefined,'lia@example.invalid');
    const selection={show,version:d.version,guests:4,option,extras:[],
      allocations:[{zoneId:'golden-circle',paidPax:3,complimentaryPax:1,complimentaryCategory:'media'}]};
    const review=reviewAllocation(owner,{...selection,action:'review-allocation'});
    const {ticket,discount,gratuity,total}=review;
    const command={...selection,ticket,discount,gratuity,total,action:'create',request:randomUUID(),allocationProof:review.proof,
      contact:d.contacts[0].key,search:d.search,attending:'',requests:'',ageVersion:ageRestrictionPolicy.version,
      consent:true,basis:'online',seating:[{zoneId:'golden-circle',pax:4}]};
    const {ref}=changeCorporate(owner,command);
    assert.ok(ref);
    assert.equal(changeCorporate(owner,command).replay,true);
    const notices=(who=manager)=>feed(who).items.filter(item=>item.link==='/bookings?selected='+ref);
    assert.deepEqual(notices().map(i=>i.topic),['payment-received','new-booking']);
    assert.deepEqual(notices(clerk).map(i=>i.topic),['new-booking']);
    assert.deepEqual(notices(other),[]);
    assert.deepEqual(notices(floor),[]);
    assert.equal(JSON.stringify(notices()).includes('example.invalid'),false);
    const id=notices()[1].id;
    updateActivity(manager,{action:'mark-read',id});
    if(option==='deposit'){
      const due=paymentRecord(owner.user,ref);
      const receipt={confirmed:true,note:'Fictional deposit balance',ref,version:due.version,
        amount:(Number(due.booking.balance)/100).toFixed(2),bank:randomUUID(),request:randomUUID(),received:'2026-01-01'};
      recordEft(owner,receipt);
      recordEft(owner,receipt);
      assert.deepEqual(notices().map(i=>i.topic),['payment-received','payment-received','new-booking']);
      assert.deepEqual(notices(clerk).map(i=>i.topic),['new-booking']);
    }
    const saved=notices();
    assert.ok(saved.find(i=>i.id===id)?.read);
    store.exec('SAVEPOINT broken_receipt');
    try{
      store.prepare('UPDATE receipts SET fee=fee+1 WHERE id=(SELECT min(r.id) FROM receipts r JOIN bookings b ON b.id=r.booking_id WHERE b.ref=?)').run(ref);
      assert.deepEqual(notices(clerk),[]);
      assert.deepEqual(notices(),[]);
    }finally{store.exec('ROLLBACK TO broken_receipt; RELEASE broken_receipt')}
    assert.deepEqual(notices(),saved);
    const preview=manageBooking(owner,{ref,action:'cancellation-preview'},true);
    assert.ok('revision' in preview);
    manageBooking(owner,{ref,action:'cancel',reason:'Fictional activity check',revision:preview.revision,request:randomUUID()},true);
    assert.equal(notices()[0].topic,'booking-cancelled');
    assert.deepEqual(notices().slice(1),saved);
  }
});
