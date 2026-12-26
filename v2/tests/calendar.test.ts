import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {db} from '../lib/db';
import {calendar,nextPerformance,changePublicZone} from '../lib/calendar';
import {performanceById} from '../lib/availability';
import {configurePerformance} from '../lib/calendar-configuration';
import {readFloor} from '../lib/floor-store';
import {processAdmission} from '../lib/admission';
import {placeGuest,reserveGuest,resumeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
config.operationalSettings.publicBookings.johannesburg={...config.operationalSettings.publicBookings.johannesburg,enabled:true,opensAt:null};
store.prepare("INSERT INTO environment VALUES('zingara-2-local','now',?)").run(JSON.stringify(config));
const user={id:'owner',role:'owner',name:'Owner'} as const;
const access={user,check(){},checkFresh(){}};
const month='2099-05';
const venue='johannesburg';
const zone='golden-circle';
store.exec(`INSERT INTO customers(id,name) VALUES(1,'Guest');
  INSERT INTO shows VALUES
   (1,'johannesburg','2099-05-02','17:00','active',0,'{}','{"middle-ring":false}','{}'),
   (2,'johannesburg','2099-05-02','20:00','sold_out',0,'{}','{}','{}'),
   (3,'cape-town','2099-05-03','17:00','active',0,'{}','{}','{}'),
   (4,'cape-town','2099-06-01','17:00','blackout',0,'{}','{}','{}'),
   (5,'cape-town','2099-06-02','17:00','active',1,'{}','{}','{}'),
   (6,'johannesburg','2099-07-01','17:00','active',0,'{}','{}','{}'),
   (7,'johannesburg','2099-07-02','17:00','venue_closure',0,'{}','{}','{}');
  INSERT INTO bookings(id,ref,show_id,customer_id,source,guests,status,payment,zone,entitlements,total,paid,balance,archived,imported,details)
  VALUES
    (1,'A',1,1,'online',6,'confirmed','deposit_paid','golden-circle','[{"zoneId":"golden-circle","pax":2},{"zoneId":"middle-ring","pax":4}]',95100,5100,90000,0,1,'{"corporate":true}'),
    (2,'B',1,1,'online',4,'checked_in','comp_vip','royal-booths','[]',0,0,0,0,1,'{}'),
    (3,'C',1,1,'online',3,'cancelled','cancelled','middle-ring','[]',10000,10000,0,0,0,'{}'),
    (4,'D',1,1,'online',2,'confirmed','fully_paid','middle-ring','[]',10000,10000,0,1,0,'{}'),
    (5,'E',1,1,'online',2,'new','pending_payment','golden-circle','[]',20000,0,20000,0,0,'{}'),
    (6,'F',1,1,'online',2,'pending_payment','pending_payment','golden-circle','[]',5000,0,5000,0,0,'{}'),
    (7,'G',3,1,'online',1,'confirmed','fully_paid','golden-circle','[]',55000,55000,0,0,0,'{}');
  INSERT INTO receipts(booking_id,amount,fee,status) VALUES(1,5100,100,'deposit_paid');`);

test('calendar separates shows by time, active guest entitlements, monthly and authorised all-date totals',()=>{
  const result=calendar(user,{month,venue});
  assert.deepEqual(result.performances.map(s=>s.id),[1,2]);
  const first=result.selected!;
  assert.equal(first.id,1);
  assert.equal(first.guests,12);
  assert.equal(first.bookings,3);
  assert.equal(first.complimentary,1);
  assert.equal(first.corporate,1);
  assert.equal(first.value,100100);
  assert.deepEqual(first.financial,{paid:5100,due:95000,deposits:0,depositTotal:0,partial:true});
  for(const zone of ['golden-circle','middle-ring','royal-booths'])assert.equal(first.sections.find(t=>t.zone===zone)?.guests,4);
  assert.equal(result.global.guests,13);
  assert.equal(result.global.value,155100);
  assert.equal(result.global.paid,60100);
  assert.equal(result.global.due,95000);
  const next=calendar(user,{show:'2'});
  assert.equal(next.month,month);
  assert.equal(next.selected?.guests,0);
  assert.equal(next.bookable,false);
  assert.equal(calendar(user,{month,status:'sold_out'}).selected?.id,2);
  assert.equal(calendar(user,{month:'2099-01'}).performances.length,0);
  assert.throws(()=>calendar(user,{month,show:'4'}),{status:404});
  assert.throws(()=>calendar(user,{month:'2099-13'}),{status:400});
});

test('Home limits the next performance by South African wall time and keeps calendar finance and provisional demand separate',()=>{
  const before=new Date('2099-05-02T14:59:59.999Z'),start=new Date('2099-05-02T15:00:00Z');
  const next=nextPerformance(user,venue,before)!;
  assert.equal(next.show.id,1);
  assert.equal(nextPerformance(user,venue,start)?.show.id,2);
  assert.equal(nextPerformance(user,venue,new Date('2099-05-02T18:00:00Z'))?.show.id,6);
  assert.equal(nextPerformance(user,venue,new Date('2099-07-02T18:00:00Z')),null);
  assert.deepEqual(next.summary,{bookings:3,guests:12,value:100100,corporate:1,complimentary:1});
  assert.deepEqual(next.provisional,{bookings:1,guests:2});
  assert.deepEqual(next.financial,calendar(user,{month,venue}).selected?.financial);
  const writes=store.prepare('SELECT total_changes() n').get()?.n;
  store.exec('PRAGMA query_only=ON');
  try{assert.deepEqual(nextPerformance(user,venue,before),next)}
  finally{store.exec('PRAGMA query_only=OFF')}
  assert.equal(store.prepare('SELECT total_changes() n').get()?.n,writes);
  store.exec('ALTER TABLE receipts RENAME TO unavailable_receipts');
  try{
    const partial=nextPerformance(user,venue,before)!;
    assert.equal(partial.financial,null);
    assert.deepEqual(partial.summary,next.summary);
  }finally{store.exec('ALTER TABLE unavailable_receipts RENAME TO receipts')}
});
const command={request:randomUUID(),show:1,zone,revision:0,open:false,reason:'Scheduled change'};
test('venue scopes reach the page, totals and server mutation. Sales require fresh settings authority',()=>{
  installAuth(store);
  store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('staff','Staff','reviewer','test','test','test')");
  const staff={...user,role:'reviewer',id:'staff'} as const;
  assert.throws(()=>calendar(staff,{month}),{status:403});
  const grant=(role:string,revision:number)=>changeStaff(access,{target:'staff',venues:['cape-town'],role,revision,version:1});
  grant('finance',0);
  assert.throws(()=>nextPerformance(staff,venue),{status:403});
  const view=calendar(staff,{month});
  assert.deepEqual(view.performances.map(t=>t.id),[3]);
  assert.equal(view.global.value,55000);
  assert.equal(view.canChange,false);
  assert.throws(()=>calendar(staff,{venue,month}),{status:403});
  assert.throws(()=>calendar(staff,{show:'1'}),{status:404});
  assert.throws(()=>changePublicZone({...access,user:staff},{...command,show:3}),{status:403});
  grant('super-admin',1);
  assert.throws(()=>changePublicZone({...access,user:staff},command),{status:403});
  assert.throws(()=>changePublicZone(access,{...command,show:5}),{status:409});
  assert.throws(()=>changePublicZone(access,{...command,show:7}),{status:409});
  let checks=0;
  assert.throws(()=>changePublicZone({...access,checkFresh(){if(++checks===2)throw Error('revoked');}},command),/revoked/);
  assert.equal(calendar(user,{show:'1'}).selected?.revision,0);
});

test('closure takes effect at checkout, preserves original controls and holds, detects stale edits and readback retries',()=>{
  const draft:GuestDraft={kind:'booking',showId:1,venue,zone,guests:3,first:'Pat',last:'Example',
    email:'pat@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',
    requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const tentative=reviewGuest(draft);
  const initial=performanceById(1)!;
  const before=calendar(user,{show:'1'}).global;
  const closed=changePublicZone(access,command);
  assert.ok(closed.revision>0);
  assert.equal(changePublicZone(access,command).replay,true);
  assert.throws(()=>changePublicZone(access,{...command,open:true}),{status:409});
  assert.throws(()=>changePublicZone(access,{...command,request:randomUUID(),zone:'middle-ring'}),{status:409});
  assert.equal(performanceById(1)?.offers.find(t=>t.zone===zone)?.open,false);
  assert.throws(()=>placeGuest('guest',draft,randomUUID(),tentative.version,true));
  assert.deepEqual(calendar(user,{show:'1'}).global,before);
  assert.equal(store.prepare('SELECT controls FROM shows WHERE id=1').get()?.controls,'{"middle-ring":false}');
  const reopened=changePublicZone(access,{...command,request:randomUUID(),open:true,revision:closed.revision});
  assert.ok(reopened.revision>closed.revision);
  assert.deepEqual(performanceById(1),initial);
  assert.throws(()=>changePublicZone(access,command),{status:409});
  const offer={...draft,showId:6};
  placeGuest('guest',offer,randomUUID(),reviewGuest(offer).version,true);
  const checkout=calendar(user,{show:'6'}).selected!;
  assert.equal(checkout.financial?.deposits,1);
  assert.equal(checkout.financial?.depositTotal,checkout.financial?.paid);
  assert.equal(checkout.financial?.partial,false);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action LIKE 'show.zone-sales-%'").get()?.n,2);
});

test('an unavailable receipt panel does not remove successful calendar or guest totals',()=>{
  store.exec('ALTER TABLE receipts RENAME TO paused_receipts');
  try{
    const selected=calendar(user,{show:'1'}).selected!;
    assert.equal(selected.guests,12);
    assert.equal(selected.financial,null);
  }finally{store.exec('ALTER TABLE paused_receipts RENAME TO receipts');}
});

function create(date:string,time:string){
  const body={action:'create',date,time,venue,status:'inactive',request:randomUUID()};
  const result=configurePerformance(access,body);
  assert.equal(configurePerformance(access,body).replay,true);
  assert.throws(()=>configurePerformance(access,{...body,request:randomUUID()}),{status:409});
  return result;
}
const pricing=(show:number,revision:number,paymentPolicy='standard',custom=1250.45)=>({
  show,revision,paymentPolicy,action:'pricing',request:randomUUID(),enabled:true,zonePrices:{[zone]:custom}
});
const schedule=(show:number,revision:number,date:string,time:string,status='active')=>({
  show,revision,date,time,status,action:'schedule',request:randomUUID()
});
const draftFor=(showId:number):GuestDraft=>({kind:'booking',showId,venue,zone,guests:3,first:'Pat',last:'Example',
  email:'pat@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',
  requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version});

test('new shows start closed, preserve the approved stock, reject collisions and reschedule only when empty',()=>{
  const {show,revision}=create('2099-10-01','19:00');
  assert.equal(readFloor(user,show).units.length,74);
  assert.equal(performanceById(show),undefined);
  assert.equal(calendar(user,{show:String(show)}).configuration?.editableSchedule,true);
  assert.throws(()=>configurePerformance(access,schedule(2,0,'2099-10-01','14:00')),{status:409});
  assert.throws(()=>configurePerformance(access,schedule(show,revision,'2099-05-02','17:00')),{status:409});
  assert.throws(()=>configurePerformance(access,schedule(show,revision,'2099-02-29','19:00')),{status:400});
  const changed=configurePerformance(access,schedule(show,revision,'2099-10-02','19:30'));
  assert.equal(performanceById(show)?.date,'2099-10-02');
  assert.equal(performanceById(show)?.time,'19:30');
  assert.throws(()=>configurePerformance(access,pricing(show,revision)),{status:409});
  const offer=draftFor(show);
  const initial=reviewGuest(offer);
  const saved=configurePerformance(access,pricing(show,changed.revision));
  assert.equal(performanceById(show)?.offers.find(o=>o.zone===zone)?.price,125045);
  assert.equal(calendar(user,{show:String(show)}).configuration?.prices.zonePrices[zone],1250.45);
  assert.equal(store.prepare('SELECT pricing FROM shows WHERE id=?').get(show)?.pricing,'{}');
  assert.throws(()=>reserveGuest('guest',offer,randomUUID(),initial.version,true),{status:409});
  const key=randomUUID();
  const quote=reviewGuest(offer);
  const ref=reserveGuest('guest',offer,key,quote.version,true);
  assert.throws(()=>configurePerformance(access,schedule(show,saved.revision,'2099-10-03','19:30')),{status:409});
  assert.throws(()=>configurePerformance(access,pricing(show,saved.revision,'full-payment-only')),{status:409});
  const latest=configurePerformance(access,pricing(show,saved.revision,'standard',1600));
  assert.equal(reviewGuest(offer).summary.price,160000);
  const order=resumeGuest('guest',key);
  assert.equal(order.ref,ref);
  assert.equal(store.prepare('SELECT total FROM bookings WHERE ref=?').get(ref)?.total,quote.summary.total);
  const admission=processAdmission(access,{action:'inspect',show,entry:ref});
  assert.equal(admission.record.balance,quote.summary.balance);
  assert.throws(()=>configurePerformance(access,pricing(show,latest.revision,'full-payment-only')),{status:409});
  assert.equal(calendar(user,{show:String(show)}).configuration?.editablePolicy,false);
});

test('custom full-payment terms, NYE and stale authority are enforced at the transaction boundary',()=>{
  const {show,revision}=create('2099-10-05','18:00');
  for(const bad of [0,0.001,1000001,-1])assert.throws(()=>configurePerformance(access,pricing(show,revision,'standard',bad)),{status:400});
  assert.throws(()=>configurePerformance(access,{...pricing(show,revision),zonePrices:{}}),{status:400});
  let calls=0;
  assert.throws(()=>configurePerformance({...access,checkFresh(){if(++calls===2)throw Error('revoked');}},
    pricing(show,revision,'full-payment-only')),/revoked/);
  assert.equal(calendar(user,{show:String(show)}).selected?.revision,revision);
  const saved=configurePerformance(access,pricing(show,revision,'full-payment-only'));
  configurePerformance(access,schedule(show,saved.revision,'2099-10-05','18:00'));
  const offer=draftFor(show);
  const quote=reviewGuest(offer);
  assert.equal(quote.summary.balance,0);
  assert.equal(quote.summary.payment,quote.summary.total);
  const {ref}=placeGuest('guest',offer,randomUUID(),quote.version,true);
  assert.equal(processAdmission(access,{action:'inspect',show,entry:ref}).record.balance,0);
  const nye=create('2099-12-31','20:00');
  assert.throws(()=>configurePerformance(access,pricing(nye.show,nye.revision,'standard')),{status:409});
  configurePerformance(access,schedule(nye.show,nye.revision,'2099-12-31','20:00'));
  assert.equal(performanceById(nye.show)?.fullOnly,true);
});
