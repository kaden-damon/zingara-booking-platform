import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {todaySA} from '../lib/access';
import {installAuth} from '../lib/auth-store';
import {bookingFailureJourney,installFailureLedger,recordBookingOutcome} from '../lib/booking-failures';
import {decideLocalCheckout,expireHolds} from '../lib/checkout';
import {db} from '../lib/db';
import {failureReport} from '../lib/failure-report';
import {placeGuest,reserveGuest,resumeGuest,reviewGuest} from '../lib/guest';
import {changePromotion} from '../lib/promotions-settings';
import type {GuestDraft} from '../lib/guest-types';
import {changeStaff} from '../lib/staff';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const owner={id:'owner',role:'owner',name:'Owner'} as const;
const analyst={id:'analyst',role:'reviewer',name:'Analyst'} as const;
const guest={id:'guest',role:'reviewer',name:'Guest'} as const;
const admin={user:owner,check(){},checkFresh(){}};
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)
  config.operationalSettings.publicBookings[venue]={...config.operationalSettings.publicBookings[venue],enabled:true,opensAt:null};
store.prepare("INSERT INTO environment VALUES('zingara-2-local','test',?)").run(JSON.stringify(config));
const show=store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30','active',0,'{}','{}','{}')");
for(let id=1;id<=12;id++)show.run(id,id===2?'johannesburg':'cape-town','2099-05-'+String(id).padStart(2,'0'));
installAuth(store);
store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('analyst','Analyst','reviewer','local','unused','paired')");
changeStaff(admin,{target:'analyst',role:'finance',revision:0,version:1,venues:['cape-town']});
const windowFor=(date:string)=>({from:date,to:date});

test('an empty report is read-only and applies live analytics scope, valid date bounds and the 93-day maximum',()=>{
  store.exec('PRAGMA query_only=ON');
  try{
    const empty=failureReport(owner,{});
    assert.equal(empty.report.to,todaySA());
    assert.equal(Date.parse(empty.report.to)-Date.parse(empty.report.from),29*86400000);
    assert.equal(empty.report.summary.failed_journeys,0);
    assert.deepEqual(empty.report.rows,[]);
    assert.deepEqual(failureReport(analyst,{}).permitted,['cape-town']);
    assert.equal(failureReport(analyst,{venue:'all'}).filters.venue,'cape-town');
    assert.throws(()=>failureReport(analyst,{venue:'johannesburg'}),{status:403});
    assert.throws(()=>failureReport(guest,{}),{status:403});
    failureReport(owner,{from:'2025-01-01',to:'2025-04-03'});
    for(const input of [{from:'2025-01-01',to:'2025-04-04'},{from:'2025-02-29'},{from:'2025-02-03',to:'2025-02-02'},
      {performanceDate:'2025-02-29'},{reason:'anything'},{reason:['application-error','show-closed']},
      {zone:'imaginary'},{venue:'other'},{page:'0.5'},{page:'-1'},{actor:'staff'}]){
      assert.throws(()=>failureReport(owner,input),{status:400});
    }
    assert.equal(store.prepare("SELECT 1 FROM sqlite_schema WHERE name='booking_failures'").get(),undefined);
  }finally{store.exec('PRAGMA query_only=OFF')}
});

const keyFor=(n:number)=>bookingFailureJourney({actor:'fictional',key:String(n)},'cape-town');
function fail(n:number,when:number,showId=1,zone='golden-circle',reason='show-closed',guests=2,quoted:number|null=1000){
  store.prepare(`INSERT INTO booking_failures(journey,occurred,show_id,venue,performance_date,zone,guests,reason,status,quoted,ref)
    SELECT ?,?,id,venue,date,?,?,?,409,?,NULL FROM shows WHERE id=?`).run(keyFor(n),when,zone,guests,reason,quoted,showId);
}
test('SAST day boundaries, same-attempt filter matching, chronological scoped retries and maximum once per journey',()=>{
  installFailureLedger();
  const when=Date.parse('2025-01-01T22:00:00.000Z');
  fail(1,when-1,1,'golden-circle','booking-validation',10,500000);
  fail(1,when,1,'golden-circle','booking-validation',6,90005);
  fail(1,when+10,3,'middle-ring','show-closed',2,40000);
  fail(2,when+86400000-1,1,'golden-circle','application-error',3,null);
  fail(3,when+86400000);
  fail(4,when+20,2,'royal-booths','show-sold-out',4,19999);
  const filters=windowFor('2025-01-02');
  const {report}=failureReport(owner,filters);
  assert.deepEqual(report.summary,{failed_journeys:3,total_attempts:4,recovered_journeys:0,abandoned_journeys:0,unresolved_journeys:3,
    requested_guests:13,potential_value:1100.04});
  assert.equal(report.rows[0].hasQuote,false);
  assert.equal(report.rows[0].potentialValue,0);
  const subset=failureReport(analyst,{...filters,reason:'booking-validation',zone:'Golden Circle',performanceDate:'2099-05-01'}).report;
  assert.equal(subset.summary.failed_journeys,1);
  const [first]=subset.rows;
  assert.equal(first.firstFailedAt,'2025-01-01T22:00:00.000Z');
  assert.deepEqual([first.failedAttempts,first.latestFailureReason,first.performanceDate,first.seatingZone,first.potentialValue,first.requestedGuests],
    [2,'show-closed','2099-05-03','Middle Ring',900.05,6]);
  assert.deepEqual(first.timeline.map(t=>t.quotedValue),[900.05,400]);
  assert.equal(failureReport(analyst,filters).report.summary.failed_journeys,2);
  assert.equal(failureReport(owner,{...filters,zone:'middle-ring',reason:'booking-validation'}).report.summary.failed_journeys,0);
  assert.ok(!JSON.stringify(report).includes(keyFor(1)));
  assert.throws(()=>store.exec("UPDATE booking_failures SET quoted=0"),/immutable/);
});

const actor='fictional-customer';
function reserve(showId:number){
  const draft:GuestDraft={kind:'booking',showId,venue:'cape-town',zone:'golden-circle',guests:2,
    first:'Fictional',last:'Customer',email:'buyer@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,
    attending:'',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const key=randomUUID(),attempt={actor,key};
  const ref=reserveGuest(actor,draft,key,reviewGuest(draft).version,true);
  const held=store.prepare('SELECT h.* FROM checkout_holds h JOIN bookings b ON b.id=h.booking_id WHERE b.ref=?').get(ref)!;
  recordBookingOutcome(attempt,{reason:'payment-initiation-failed',status:503},Number(held.started));
  return {ref,key,attempt,id:Number(held.booking_id),expires:Number(held.expires)};
}
function complete(showId:number){
  const item=reserve(showId);
  decideLocalCheckout(actor,item.key,'approved');
  resumeGuest(actor,item.key);
  recordBookingOutcome(item.attempt);
  return item;
}

test('checkout reservation, failure, expiry, abandoned checkout, interrupted approval and receipt-backed recovery stay distinct',()=>{
  const pending=reserve(3);
  const failed=reserve(4);
  decideLocalCheckout(actor,failed.key,'failed');
  const cancelled=reserve(5);
  decideLocalCheckout(actor,cancelled.key,'cancelled');
  const interrupted=reserve(6);
  decideLocalCheckout(actor,interrupted.key,'approved');
  recordBookingOutcome(interrupted.attempt);
  const active=complete(7);
  const filters=windowFor(todaySA());
  const before=failureReport(owner,filters).report;
  assert.equal(before.summary.failed_journeys,5);
  assert.equal(before.summary.recovered_journeys,1);
  assert.equal(before.summary.abandoned_journeys,1);
  assert.equal(before.summary.unresolved_journeys,3);
  assert.equal(before.rows.find(row=>row.performanceId==='5')!.outcome,'abandoned');
  const saved=before.rows.find(row=>row.successfulBookingReference===active.ref)!;
  assert.equal(saved.paymentStatus,'deposit_paid');
  assert.equal(saved.amountPaid,1100);
  assert.equal(saved.totalAmount,saved.potentialValue);
  const payload=JSON.stringify(before);
  for(const privateValue of [actor,active.key,bookingFailureJourney(active.attempt,'cape-town'),'example.invalid',cancelled.ref,failed.ref])
    assert.ok(!payload.includes(privateValue));
  expireHolds(pending.expires+1);
  assert.equal(failureReport(owner,filters).report.rows.find(row=>row.performanceId==='3')!.outcome,'unresolved');
  resumeGuest(actor,interrupted.key);
  recordBookingOutcome(interrupted.attempt);
  recordBookingOutcome(interrupted.attempt);
  store.exec('PRAGMA query_only=ON');
  try{
    const after=failureReport(analyst,filters).report;
    assert.equal(after.summary.recovered_journeys,2);
    assert.equal(after.summary.unresolved_journeys,2);
    assert.equal(after.summary.abandoned_journeys,1);
  }finally{store.exec('PRAGMA query_only=OFF')}
});

test('mismatched receipts, imported records and incorrect recovery links cannot create a recovery or expose money',()=>{
  const unverified=complete(8),foreign=complete(9);
  store.prepare('UPDATE receipts SET fee=fee+1 WHERE booking_id=?').run(unverified.id);
  store.prepare('UPDATE bookings SET imported=1 WHERE id=?').run(foreign.id);
  const unrelated=reserve(10);
  decideLocalCheckout(actor,unrelated.key,'approved');
  resumeGuest(actor,unrelated.key);
  fail(100,Date.now()-1,11);
  store.prepare('INSERT INTO booking_recoveries VALUES(?,?,?)').run(keyFor(100),unrelated.id,Date.now());
  const data=failureReport(owner,windowFor(todaySA())).report;
  assert.equal(data.summary.recovered_journeys,2);
  for(const row of data.rows.filter(row=>['8','9','10','11'].includes(row.performanceId!))){
    assert.deepEqual([row.outcome,row.amountPaid,row.totalAmount,row.successfulBookingReference],['unresolved',0,0,null]);
  }
});

test('pagination never splits journeys, limits the timeline to the latest 50 and keeps totals across pages',()=>{
  const when=Date.parse('2025-04-01T12:00:00Z');
  for(let i=0;i<28;i++)fail(500+i,when+i);
  for(let i=0;i<72;i++)fail(527,when+50+i,1,'golden-circle','zone-unavailable',2,10000+i);
  const filters=windowFor('2025-04-01');
  const first=failureReport(owner,filters).report;
  const second=failureReport(owner,{...filters,page:'1'}).report;
  assert.equal(first.pageSize,25);
  assert.equal(first.rows.length,25);
  assert.equal(second.rows.length,3);
  assert.deepEqual(first.summary,second.summary);
  assert.equal(first.summary.total_attempts,100);
  assert.equal(first.rows[0].failedAttempts,73);
  assert.equal(first.rows[0].timeline.length,50);
  assert.equal(first.rows[0].timeline[0].quotedValue,100.22);
  assert.equal(first.rows[0].timeline.at(-1)?.quotedValue,100.71);
});

test('a verified zero-value promotion can recover a journey without creating quoted value, a provider approval or revenue',()=>{
  const draft:GuestDraft={kind:'booking',showId:12,venue:'cape-town',zone:'golden-circle',guests:2,
    first:'Fictional',last:'Buyer',email:'fictional@example.invalid',phone:'+27821234567',company:'',callback:false,
    attending:'',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version,promoCode:'QA-RECOVERED'};
  const saved=changePromotion(admin,{action:'create',name:'Fictional recovery',code:draft.promoCode,location:draft.venue,
    showId:12,usageLimit:1,validFrom:'',validUntil:'',discountType:'percentage',discountValue:100});
  changePromotion(admin,{...saved,action:'activate'});
  const key=randomUUID(),attempt={actor,key,performance:{id:12,venue:'cape-town',zone:'golden-circle',guests:2} as const};
  recordBookingOutcome(attempt,{reason:'application-error',status:503});
  const result=placeGuest(actor,draft,key,reviewGuest(draft).version,true);
  recordBookingOutcome(attempt);
  store.exec('PRAGMA query_only=ON');
  try{
    const {report}=failureReport(owner,{...windowFor(todaySA()),performanceDate:'2099-05-12'});
    assert.equal(report.summary.recovered_journeys,1);
    const [row]=report.rows;
    assert.deepEqual([row.totalAmount,row.amountPaid,row.successfulBookingReference,row.hasQuote,row.potentialValue],
      [0,0,result.ref,false,0]);
    assert.equal(store.prepare('SELECT 1 FROM checkout_decisions d JOIN bookings b ON b.id=d.booking_id WHERE b.ref=?').get(result.ref),undefined);
  }finally{store.exec('PRAGMA query_only=OFF')}
});

test('shared malformed identifiers cannot mix venue timelines and unknown reasons cannot surface untrusted content',()=>{
  const at=Date.parse('2025-06-01T12:00:00Z');
  fail(900,at,1,'golden-circle','show-closed',2,1200);
  fail(900,at,2,'royal-booths','booking-cutoff',3,1800);
  fail(901,at,2,'unsupported','private-note@example.invalid');
  const range=windowFor('2025-06-01');
  const {report}=failureReport(owner,range);
  assert.equal(report.summary.failed_journeys,2);
  assert.equal(report.summary.potential_value,30);
  for(const row of report.rows){
    assert.equal(row.timeline.length,1);
    assert.equal(row.timeline[0].venue,row.venue);
  }
  const single=failureReport(analyst,range).report;
  assert.equal(single.summary.failed_journeys,1);
  assert.equal(single.summary.potential_value,12);
  assert.doesNotMatch(JSON.stringify(single),/private-note|johannesburg|royal-booths/);
});
