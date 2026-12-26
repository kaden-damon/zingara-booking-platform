import {activityDesk} from '../lib/communications-activity';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {adminIpUndertaking} from '@/lib/adminIpUndertaking';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {installAuth} from '../lib/auth-store';
import {db} from '../lib/db';
import {saveAttendance} from '../lib/attendance';
import {reminderDue} from '../lib/guest-copy';
import {changeRule,dispatch,dispatchScheduled} from '../lib/communications';
import {saveNotice} from '../lib/communications-staff';
import {invoiceRequests,operationalDesk,saveOperationalSettings} from '../lib/communications-operational';
import {acceptTerms,changeStaff} from '../lib/staff';
import {changeQuote} from '../lib/quotes';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {blankCorporate} from '../lib/corporate-request';
import {automaticStatus,controlAssignment} from '../lib/floor-automatic';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const venue='cape-town';
const config=structuredClone(defaultVenueSettings);
for(const location of [venue,'johannesburg'] as const)
  Object.assign(config.operationalSettings.publicBookings[location],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
store.exec(`INSERT INTO shows VALUES(1,'cape-town','2099-10-14','19:00','active',0,'{}','{}','{}'),
  (2,'johannesburg','2099-11-14','19:00','active',0,'{}','{}','{}'),
  (3,'cape-town','2099-10-16','19:00','active',0,'{"enabled":true,"paymentPolicy":"standard","zonePrices":{"golden-circle":1250}}','{}','{}');
  INSERT INTO customers VALUES(1,'Fictional',NULL);`);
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
const finance=staff('finance','finance'),remote=staff('distant','finance',true),sales=staff('sales','box-office-manager');
const floor=staff('floor','floor-manager'),foreign=staff('other','floor-manager',true),audience=account('buyer');
const invoice='invoice-request-reminders';
function request(showId:number){
  const id='fiction-'+randomUUID(),buyer=account(id);
  const location=showId===1?venue:'johannesburg';
  const source:GuestDraft={kind:'corporate',venue:location,showId,zone:'golden-circle',guests:22,
    first:'Fictional',last:'Guest',company:'Example Firm',phone:'+27 82 123 4567',email:id+'@example.invalid',
    callback:false,attending:'',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version,corporate:blankCorporate(location,'2099-10-25')};
  const {ref}=placeGuest(id,source,randomUUID(),reviewGuest(source).version,true);
  const draft={action:'draft',ref,version:0,request:randomUUID(),customerName:source.company,customerEmail:source.email,
    billingAddress:'1 Example Street',documentDate:'2026-12-26',validUntil:'2099-01-30',amountType:'no-tax',
    paymentTerms:'Full payment is required upfront to confirm the booking.',customerNotes:'Fictional group.',
    lines:[{description:'Fictional ticket',quantity:'22',unitPrice:'100',taxRatePercent:'',taxCode:null}]};
  changeQuote(owner,draft);
  const command=(action:string)=>({action,ref,request:randomUUID(),version:1});
  changeQuote(owner,command('issue'));
  changeQuote(buyer,command('accept'));
  changeQuote(owner,command('request-invoice'));
  return ref;
}
test('avoids activation of held or unrouted notifications, rechecks Accounts grants and preserves creator or subscriber boundaries',()=>{
  assert.throws(()=>operationalDesk(audience.user),{status:403});
  assert.throws(()=>invoiceRequests(floor.user,venue),{status:403});
  assert.throws(()=>invoiceRequests(remote.user,venue),{status:403});
  assert.equal(invoiceRequests(finance.user,venue).total,0);
  assert.equal(operationalDesk(owner.user).configurations[0].invoice.enabled,false);
  assert.equal(operationalDesk(finance.user).routes.length,0);
  const enable={action:'invoice-route',venue,enabled:true,revision:0,route:0};
  const to={id:'finance',version:1,copy:'to'},cc={id:'sales',version:1,copy:'cc'};
  const route={action:'route',topic:invoice,recipients:[to,cc],venue,revision:0};
  assert.throws(()=>changeRule(owner,{topic:'scam-report',enabled:true,revision:0}),{status:400});
  assert.throws(()=>saveNotice(owner,{...route,topic:'scam-report'}),{status:400});
  assert.throws(()=>saveNotice(owner,{...route,recipients:[cc]}),{status:400});
  assert.throws(()=>saveNotice(owner,{...route,recipients:[{...to,id:'distant'}]}),{status:400});
  assert.throws(()=>saveNotice(finance,route),{status:403});
  assert.throws(()=>saveNotice(owner,{...route,action:'subscription',enabled:true}),{status:403});
  assert.throws(()=>saveOperationalSettings(owner,enable),{status:400});
  assert.throws(()=>saveOperationalSettings(finance,enable),{status:403});
  request(1);
  saveNotice(owner,route);
  assert.throws(()=>saveOperationalSettings(owner,enable),{status:409});
  let checks=0;
  assert.throws(()=>saveOperationalSettings({...owner,checkFresh(){if(++checks>1)throw Error('expired')}},{...enable,route:1}),/expired/);
  assert.equal(operationalDesk(owner.user).configurations[0].invoice.enabled,false);
  saveOperationalSettings(owner,{...enable,route:1});
  assert.throws(()=>saveOperationalSettings(owner,{...enable,route:1}),{status:409});
  const start=Date.parse('2090-07-10T08:00:00+02:00'),day=86400000;
  const personal=()=>operationalDesk(finance.user).history;
  dispatchScheduled(start);
  assert.equal(personal().length,0,'no old requests on activation');
  const ref=request(1);
  request(2);
  const queue=invoiceRequests(finance.user,venue);
  assert.equal(queue.total,2);
  assert.equal(invoiceRequests(remote.user,'johannesburg').total,1);
  assert.equal(invoiceRequests(owner.user,venue).rows[1].ref,ref);
  assert.equal(queue.rows[1].totalCents,220000);
  assert.deepEqual(Object.keys(queue.rows[0]).sort(),['acceptedAt','ref','reference','requestedAt','totalCents','venue','version']);
  dispatchScheduled(start+day-1);
  dispatchScheduled(start+3600000);
  assert.equal(personal().length,0);
  dispatchScheduled(start+day);
  dispatchScheduled(start+day+1);
  assert.equal(personal().length,1);
  const copy=personal()[0];
  assert.equal(copy.copy,'to');
  assert.equal(copy.link,'/payments/accounts?venue=cape-town#requests');
  assert.equal(copy.subject,'Zingara | Invoices Awaiting Processing');
  assert.ok(copy.detail.includes(queue.rows[1].reference)&&!copy.detail.includes(queue.rows[0].reference));
  assert.ok(copy.detail.includes('Example Firm')&&!copy.detail.includes('example.invalid'));
  assert.equal(operationalDesk(sales.user).history[0].copy,'cc');
  for(const {user} of [owner,remote,floor])assert.equal(operationalDesk(user).history.length,0);
  for(let i=0;i<25;i++)request(1);
  dispatchScheduled(start+2*day);
  assert.equal(personal().length,2);
  assert.match(personal()[0].detail,/26 quotations awaiting invoicing/);
  assert.match(personal()[0].detail,/1 more requests are available in Zingara/);
  assert.equal(invoiceRequests(sales.user,venue).rows.length,25);
  assert.equal(invoiceRequests(sales.user,venue,2).rows.length,2);
  assert.throws(()=>store.exec("UPDATE staff_operational_notices SET detail='changed'"),/Immutable/);
  changeStaff(owner,{target:'finance',version:1,revision:1,role:'finance',venues:['johannesburg']});
  assert.deepEqual(personal(),[]);
  dispatchScheduled(start+3*day);
  assert.equal(operationalDesk(sales.user).history.length,2,'no CC-only delivery');
  store.prepare("UPDATE auth_accounts SET version=2 WHERE id='finance'").run();
  changeStaff(owner,{target:'finance',version:2,revision:2,role:'finance',venues:[venue]});
  assert.deepEqual(personal(),[]);
  dispatchScheduled(start+4*day);
  assert.deepEqual(personal(),[]);
});

test('automatic assignment alerts and dated reviews use the saved threshold evidence once, with role-bound links and no false capacity',()=>{
  acceptTerms(owner,{accepted:true,version:adminIpUndertaking.version});
  store.exec(`INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override)
    VALUES(3,'401','golden-circle',6,'available',1,1,0);`);
  const imported=store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,imported)
    VALUES(?,3,1,'online',?,'confirmed','deposit_paid',?,20000,10000,10000,1)`);
  imported.run(randomUUID(),5,'golden-circle');
  imported.run(randomUUID(),138,'royal-booths');
  imported.run(randomUUID(),125,'middle-ring');
  imported.run(randomUUID(),20,'royal-balcony');
  const change=(action:string,extra={})=>controlAssignment(owner,{show:3,action,key:randomUUID(),version:automaticStatus(owner,3).version,...extra});
  change('venue',{enabled:true,days:10,threshold:70,reason:'Private fictional venue test'});
  change('enable');
  const draft:GuestDraft={kind:'booking',showId:3,venue,guests:3,zone:'golden-circle',first:'River',last:'Vale',
    email:'fiction@example.invalid',phone:'+27 82 123 4567',company:'',requests:'',attending:'',callback:false,meals:{},
    consent:true,ageVersion:ageRestrictionPolicy.version};
  placeGuest('buyer',draft,randomUUID(),reviewGuest(draft).version,true);
  assert.equal(automaticStatus(owner,3).state,'threshold_paused');
  const reviewAt=Date.parse('2099-10-06T19:00:00+02:00');
  const alerts=(who=floor)=>operationalDesk(who.user).history.filter(row=>row.topic==='floor-assignment-paused');
  dispatchScheduled(reviewAt-1);
  dispatchScheduled(reviewAt-1);
  assert.equal(alerts().length,1);
  assert.match(alerts()[0].detail,/291 guests \(70.12%\) reached the 70% physical-layout threshold/);
  assert.match(alerts()[0].detail,/124 ticket-sale seats remain/);
  assert.equal(alerts()[0].link,'/floor?show=3');
  assert.equal(alerts(owner).length,1);
  assert.equal(alerts(sales)[0].link,'');
  assert.equal(alerts(foreign).length,0);
  assert.equal(alerts(finance).length,0);
  dispatchScheduled(reviewAt);
  dispatchScheduled(reviewAt+60000);
  assert.equal(alerts().length,2);
  assert.equal(alerts()[0].subject,'Table Assignment Review');
  assert.equal(activityDesk(floor.user)?.items.filter(i=>i.topic==='floor-assignment-paused').length,2);
  assert.equal(activityDesk(sales.user)?.items.find(i=>i.topic==='floor-assignment-paused')?.link,'');
  assert.equal(activityDesk(foreign.user)?.items.length,0);
  change('resume',{reason:'Private manual review completed'});
  dispatchScheduled(reviewAt+86400000);
  assert.equal(alerts().length,2);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='notification.operational-pending'").get()?.n,0);
});

test('YES and NO notification settings are independent, the operational decline survives email suppression, and an answer never changes the sale',()=>{
  const topic='attendance-confirmations',show=4,date='2099-11-03';
  store.prepare("INSERT INTO shows VALUES(?,? ,?,'19:00','active',0,'{}','{}','{}')").run(show,venue,date);
  const draft:GuestDraft={kind:'booking',showId:show,venue,guests:2,zone:'golden-circle',first:'Guest',last:'Example',
    email:'fictional@example.invalid',phone:'+27 82 123 4567',company:'',requests:'',attending:'',callback:false,meals:{},
    consent:true,ageVersion:ageRestrictionPolicy.version};
  const {ref}=placeGuest(audience.user.id,draft,randomUUID(),reviewGuest(draft).version,true);
  const rule={action:'attendance-route',enabled:true,venue,revision:0,route:0,confirmed:true,declined:false};
  assert.throws(()=>saveOperationalSettings(owner,rule),{status:400});
  const route={action:'route',topic,venue,revision:0,recipients:[{id:'sales',version:1,copy:'to'},{id:'owner',version:1,copy:'cc'}]};
  assert.throws(()=>saveNotice(owner,{...route,recipients:[{id:'floor',version:1,copy:'to'}]}),{status:400});
  saveNotice(owner,route);
  assert.throws(()=>saveOperationalSettings(owner,rule),{status:409});
  assert.throws(()=>saveOperationalSettings(owner,{...rule,route:1,declined:null}),{status:400});
  saveOperationalSettings(owner,{...rule,route:1});
  changeRule(owner,{topic:'pre-show',enabled:true,revision:0});
  const when=reminderDue(date,venue);
  dispatch(when);
  const reply=(version:number,answer:string,check=()=>{})=>saveAttendance(audience.user.id,{ref,show,answer,version},check);
  const history=(who=sales)=>operationalDesk(who.user).history.filter(row=>row.topic.startsWith('attendance-'));
  const state=()=>store.prepare('SELECT guests,show_id,status,payment,paid,total,balance FROM bookings WHERE ref=?').get(ref);
  const before=state();
  let checks=0;
  assert.throws(()=>reply(0,'confirmed',()=>{if(++checks===2)throw Error('revoked')}),/revoked/);
  assert.equal(history().length,0);
  reply(0,'confirmed');
  assert.equal(history().length,1);
  reply(0,'confirmed');
  dispatch(when+1);
  assert.equal(history().length,1);
  assert.equal(history()[0].subject,'Guest attending · '+ref);
  assert.match(history()[0].detail,/The booking remains active. This response does not mark the guest as arrived./);
  assert.equal(history(owner)[0].copy,'cc');
  assert.equal(history(floor).length,0);
  reply(1,'declined');
  assert.equal(history().length,2);
  dispatch(when+2);
  assert.equal(history().length,2);
  assert.equal(history()[0].topic,'attendance-declined');
  saveOperationalSettings(owner,{...rule,route:1,confirmed:false,declined:true,revision:1});
  reply(2,'confirmed');
  dispatch(when+3);
  assert.equal(history().length,2);
  store.exec(`CREATE TRIGGER reject_attendance BEFORE INSERT ON staff_operational_notices
    WHEN new.topic='attendance-confirmations' BEGIN SELECT RAISE(ABORT,'unavailable'); END`);
  assert.equal(reply(3,'declined').version,4);
  dispatch(when+4);
  assert.equal(history().length,2);
  store.exec('DROP TRIGGER reject_attendance');
  dispatch(when+5);
  dispatch(when+6);
  assert.equal(history().length,4);
  assert.ok(history().some(r=>r.subject==='Guest cannot attend · '+ref));
  assert.equal(history().filter(r=>r.topic==='attendance-declined').length,2);
  saveOperationalSettings(owner,{...rule,route:1,enabled:false,revision:2});
  reply(4,'confirmed');
  dispatch(when+7);
  reply(5,'declined');
  dispatch(when+8);
  assert.equal(history().length,5);
  assert.equal(history().filter(r=>r.topic==='attendance-declined').length,3);
  saveOperationalSettings(owner,{...rule,route:1,enabled:true,declined:true,revision:3});
  reply(6,'confirmed');
  reply(7,'declined');
  assert.equal(history().length,8);
  dispatch(when+9);
  assert.equal(history().length,8);
  assert.equal(activityDesk(sales.user)?.items.filter(i=>i.topic==='attendance-declined').length,4);
  assert.equal(activityDesk(floor.user)?.items.some(i=>i.topic==='attendance-declined'),false);
  assert.deepEqual(state(),before);
  changeStaff(owner,{target:'sales',version:1,revision:1,role:'box-office-manager',venues:['johannesburg']});
  assert.equal(history().length,0);
  assert.equal(history(owner).length,8);
});
