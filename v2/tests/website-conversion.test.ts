import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {todaySA,type Access} from '../lib/access';
import {installAuth} from '../lib/auth-store';
import {changeBookingLock} from '../lib/booking-locks';
import {decideLocalCheckout,expireHolds} from '../lib/checkout';
import {db} from '../lib/db';
import {placeGuest,reserveGuest,resumeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {managementAnalytics} from '../lib/management-analytics';
import {manageBooking} from '../lib/management';
import {paymentRecord,recordEft} from '../lib/payments';
import {changePromotion} from '../lib/promotions-settings';
import {reinstate} from '../lib/reinstate';
import {changeStaff,staffList} from '../lib/staff';
import {websiteConversion} from '../lib/website-conversion';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)
  Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
installAuth(store);
store.exec(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('staff','Staff','reviewer','local','unused','paired');
  INSERT INTO shows VALUES(1,'cape-town','2099-06-01','19:30','active',0,'{}','{}','{}'),
  (2,'johannesburg','2099-06-01','19:30','active',0,'{}','{}','{}');`);
const owner:Access={user:{id:'owner',name:'Owner',role:'owner'},check(){},checkFresh(){}};
const buyer='fictional-guest';
const draft:GuestDraft={kind:'booking',showId:1,venue:'cape-town',zone:'golden-circle',guests:3,
  first:'Lake',last:'Guest',email:'lake@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,
  attending:'',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
const scope={from:'2026-04-01',to:'2026-04-02'};
const read=(input:unknown=scope)=>websiteConversion(owner,input).report;
const dated=store.prepare('UPDATE bookings SET created=? WHERE ref=?');
function create(when:string,extra:Partial<GuestDraft>={}){
  const data={...draft,...extra};
  const order=placeGuest(buyer,data,randomUUID(),reviewGuest(data).version,true);
  dated.run(when,order.ref);
  return order;
}

test('empty dates remain empty and missing event attribution stays unavailable',()=>{
  assert.equal(read({}).daily.length,30);
  assert.equal(read({...scope,to:'2026-05-01'}).daily.length,31);
  for(const input of [{...scope,to:'2026-05-02'},{...scope,to:'2026-03-31'},{...scope,from:'2026-02-29'},
    {venue:'other'},{venue:['cape-town']},{source:'public'},null])assert.throws(()=>read(input),{status:400});
  const data=read();
  assert.equal(data.holdAbandonment,null);
  assert.equal(data.denominator,0);
  assert.ok(data.daily.every(d=>d.visitors===null&&d.sessions===null&&d.payment_started===null));
  assert.ok([data.totals.visitors,data.totals.sessions,data.totals.payment_started,data.totals.payment_completed,
    data.sources,data.devices,data.totals.site_views].every(n=>n===null));
});

test('SAST booking date and venue count saved obligations, excluding test profiles, staff and imports',()=>{
  const first=create('2026-04-01 21:59:59');
  const second=create('2026-04-01 22:00:00',{showId:2,venue:'johannesburg'});
  assert.ok(first.payment<first.total&&first.fee>0);
  for(const extra of [{email:'lake@example.com'},{email:'lake+qa@example.invalid'},{first:'Test',last:'Demo'}])
    create('2026-04-01',extra);
  store.exec(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,archived,imported,created,details)
    SELECT 'ZNG-STAFF1',1,customer_id,'admin',3,status,payment,zone,total,paid,balance,0,0,created,details FROM bookings WHERE id=1;
    INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,archived,imported,created,details)
    SELECT 'ZNG-IMPORT',1,customer_id,'online',3,status,payment,zone,total,paid,balance,0,1,created,details FROM bookings WHERE id=1;`);
  try{
    const data=read();
    assert.equal(data.denominator,2);
    assert.deepEqual(data.daily.map(d=>[d.report_date,d.completed_bookings,d.completed_guests,d.completed_booking_value]),
      [['2026-04-01',1,3,first.total/100],['2026-04-02',1,3,second.total/100]]);
    assert.equal(data.totals.completed_booking_value,(first.total+second.total)/100);
    assert.equal(data.holdAbandonment,0);
    assert.doesNotMatch(JSON.stringify(data),/ZNG-|lake|@|fictional-guest|082123/i);
  }finally{store.exec("DELETE FROM bookings WHERE ref IN ('ZNG-STAFF1','ZNG-IMPORT')")}
  const filtered=managementAnalytics(owner,{bookingCreatedFrom:scope.from,bookingCreatedTo:scope.to,source:'staff',performanceId:'2'});
  assert.equal(filtered.core.bookings,0);
  assert.equal(filtered.conversion.report?.totals.completed_bookings,2);
  const wide=managementAnalytics(owner,{bookingCreatedFrom:scope.from,bookingCreatedTo:'2026-05-02'});
  assert.match(wide.conversion.error??'',/31 days/);
  assert.ok(wide.core.bookings>0);
});

test('expiry, explicit exits, live holds and interrupted approval produce distinct lower-funnel results',()=>{
  const period={from:'2026-05-10',to:'2026-05-10'};
  function hold(){
    const key=randomUUID(),ref=reserveGuest(buyer,draft,key,reviewGuest(draft).version,true);
    dated.run(period.from,ref);
    return key;
  }
  for(const outcome of ['failed','cancelled'] as const)decideLocalCheckout(buyer,hold(),outcome);
  hold();
  assert.equal(expireHolds(Date.now()+1800001),1);
  hold();
  const saved=hold();
  decideLocalCheckout(buyer,saved,'approved');
  const before=read(period);
  assert.equal(before.denominator,5);
  assert.equal(before.totals.completed_bookings,0);
  assert.equal(before.totals.active_incomplete_bookings,4);
  assert.equal(before.totals.abandoned_holds,1);
  assert.equal(before.holdAbandonment,20);
  resumeGuest(buyer,saved);
  resumeGuest(buyer,saved);
  const after=read(period);
  assert.equal(after.denominator,5);
  assert.equal(after.totals.completed_bookings,1);
  assert.equal(after.totals.active_incomplete_bookings,3);
  assert.equal(after.holdAbandonment,20);
});

test('financial mismatch withholds totals and scoped access revalidates on return',()=>{
  const period={from:'2026-06-01',to:'2026-06-01'};
  const {ref}=create(period.from);
  create(period.from,{showId:2,venue:'johannesburg'});
  const finance:Access={...owner,user:{id:'staff',name:'Finance',role:'reviewer'}};
  assert.throws(()=>websiteConversion(finance,period),{status:403});
  const {id:target,version,revision}=staffList(owner.user)[0];
  changeStaff(owner,{target,version,revision,role:'finance',venues:['cape-town']});
  const scoped=websiteConversion(finance,period).report;
  assert.equal(scoped.venue,'cape-town');
  assert.equal(scoped.totals.completed_bookings,1);
  assert.throws(()=>websiteConversion(finance,{...period,venue:'johannesburg'}),{status:403});
  let count=0;
  assert.throws(()=>websiteConversion({...finance,check(){if(++count>1)throw Error('Revoked')}},period),/Revoked/);
  const alter=store.prepare('UPDATE receipts SET fee=fee+? WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)');
  alter.run(1,ref);
  try{
    assert.throws(()=>read(period),{status:409});
    assert.equal(read({...period,venue:'johannesburg'}).totals.completed_bookings,1);
    assert.equal(store.isTransaction,false);
  }finally{alter.run(-1,ref)}
});

test('a later EFT and a subsequent cancellation never turn one completion into two or erase a paid outcome',()=>{
  const period={from:'2026-06-10',to:'2026-06-10'};
  const {ref,total}=create(period.from);
  const outcome=read(period).totals;
  assert.equal(outcome.completed_bookings,1);
  assert.equal(outcome.completed_booking_value,total/100);
  recordEft(owner,{confirmed:true,ref,version:paymentRecord(owner.user,ref).version,request:randomUUID(),
    received:todaySA(),amount:'100.01',bank:'Fictional receipt',note:'Fictional receipt'});
  assert.deepEqual(read(period).totals,outcome);
  const preview=manageBooking(owner,{action:'cancellation-preview',ref},true);
  assert.ok('revision' in preview);
  manageBooking(owner,{action:'cancel',ref,revision:preview.revision,request:randomUUID(),reason:'Fictional cancellation'},true);
  assert.deepEqual(read(period).totals,outcome);
  const scoped=managementAnalytics(owner,{bookingCreatedFrom:period.from,bookingCreatedTo:period.to});
  assert.deepEqual(scoped.conversion.report?.totals,outcome);
});

test('verified zero-value completion contributes a party and no money, provider or payment start',()=>{
  const code='QA-CONVERSION';
  const saved=changePromotion(owner,{action:'create',code,name:'Fictional report check',discountType:'percentage',
    discountValue:100,usageLimit:null,location:'cape-town',showId:1,validFrom:'',validUntil:''});
  changePromotion(owner,{action:'activate',...saved});
  const period={from:'2026-07-11',to:'2026-07-11'};
  const zero=create(period.from,{promoCode:code});
  assert.equal(zero.total,0);
  const {totals}=read(period);
  assert.deepEqual([totals.completed_bookings,totals.completed_guests,totals.completed_booking_value],[1,3,0]);
  assert.equal(totals.payment_started,null);
  assert.equal(totals.payment_completed,null);
});

test('an invalid order projection withholds this panel only and the report never settles pending checkouts',()=>{
  const period={from:'2026-08-01',to:'2026-08-01'};
  const ref=reserveGuest(buyer,draft,randomUUID(),reviewGuest(draft).version,true);
  dated.run(period.from,ref);
  const original=store.prepare('SELECT summary FROM guest_orders WHERE ref=?').get(ref)!;
  const changes=()=>store.prepare('SELECT total_changes() n').get()?.n;
  const start=changes();
  assert.equal(read(period).totals.active_incomplete_bookings,1);
  assert.equal(changes(),start);
  const set=store.prepare('UPDATE guest_orders SET summary=? WHERE ref=?');
  try{
    for(const state of ['{}',JSON.stringify({...JSON.parse(String(original.summary)),payment:1})]){
      set.run(state,ref);
      assert.throws(()=>read(period),{status:409});
      const data=managementAnalytics(owner,{bookingCreatedFrom:period.from,bookingCreatedTo:period.to,source:'staff'});
      assert.match(data.conversion.error??'',/receipt evidence/);
      assert.equal(data.conversion.report,undefined);
      assert.equal(data.core.bookings,0);
    }
  }finally{set.run(original.summary,ref)}
});

test('restoring an expired hold removes abandonment but only a verified receipt completes it',()=>{
  store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('owner','Owner','owner','local','unused','paired')");
  const period={from:'2026-09-01',to:'2026-09-01'};
  const ref=reserveGuest(buyer,draft,randomUUID(),reviewGuest(draft).version,true);
  dated.run(period.from,ref);
  expireHolds(Date.now()+1800001);
  assert.equal(read(period).holdAbandonment,100);
  const editor=randomUUID(),lockId=changeBookingLock(owner,{ref,action:'acquire',editor}).lock!.id;
  const cmd={ref,editor,lockId};
  const preview=reinstate(owner,{...cmd,action:'preview'});
  assert.ok('revision' in preview&&preview.unpaid);
  reinstate(owner,{...cmd,action:'reinstate',request:randomUUID(),revision:preview.revision});
  const restored=read(period);
  assert.equal(restored.holdAbandonment,0);
  assert.equal(restored.totals.active_incomplete_bookings,1);
  assert.equal(restored.totals.completed_bookings,0);
  recordEft(owner,{confirmed:true,ref,version:paymentRecord(owner.user,ref).version,request:randomUUID(),
    received:todaySA(),amount:'1650.00',bank:'Fictional restoration',note:'Fictional restoration'});
  const paid=read(period);
  assert.equal(paid.denominator,1);
  assert.equal(paid.totals.completed_bookings,1);
  assert.equal(paid.totals.abandoned_holds,0);
});
