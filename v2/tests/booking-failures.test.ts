import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {bookingAttempt,bookingFailureJourney,recordBookingOutcome} from '../lib/booking-failures';
import {reserveGuest,reviewGuest,resumeGuest} from '../lib/guest';
import {decideLocalCheckout} from '../lib/checkout';
import type {GuestDraft} from '../lib/guest-types';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const settings=structuredClone(defaultVenueSettings);
Object.assign(settings.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','test',?)").run(JSON.stringify(settings));
store.exec("INSERT INTO shows VALUES(1,'cape-town','2099-02-14','19:30','active',0,'{}','{}','{}')");
const draft:GuestDraft={kind:'booking',showId:1,venue:'cape-town',zone:'golden-circle',guests:2,
  first:'Fictional',last:'Person',email:'fixture@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,
  attending:'',requests:'private-note',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
const actor='fictional-actor',version=reviewGuest(draft).version;
const body={action:'place',key:randomUUID(),accepted:true,version,draft};
const failure={reason:'concurrency-conflict' as const,status:409};
const count=(table:string)=>store.prepare('SELECT count(*) n FROM '+table).get()?.n;

test('Only a submitted ordinary attempt enters failure history, never request fields or caller-supplied status and amounts',()=>{
  for(const change of [{action:'review'},{action:'name'},{accepted:false},{key:'bad'},{version:'bad'},{draft:{...draft,kind:'waitlist'}},{draft:{...draft,kind:'corporate'}}])
    assert.equal(bookingAttempt(actor,{...body,...change}),null);
  const attempt=bookingAttempt(actor,{...body,draft:{...draft,zone:'private-note',quotedValue:4321}})!;
  assert.ok(!JSON.stringify(attempt).includes('private-note'));
  recordBookingOutcome(attempt);
  recordBookingOutcome(attempt,{...failure,status:200});
  recordBookingOutcome({...attempt,performance:{...attempt.performance!,venue:'johannesburg'}},failure);
  assert.equal(store.prepare("SELECT 1 FROM sqlite_schema WHERE name='booking_failures'").get(),undefined);
  recordBookingOutcome(attempt,failure);
  const stored=store.prepare('SELECT * FROM booking_failures').get()!;
  for(const sensitive of [actor,body.key,body.version,draft.first,draft.email,draft.phone,draft.requests])
    assert.ok(!JSON.stringify(stored).includes(sensitive));
  assert.equal(stored.quoted,null);
  assert.equal(stored.zone,null);
  assert.equal(stored.ref,null);
  assert.equal(stored.guests,2);
  assert.equal(stored.journey,bookingFailureJourney(attempt,'cape-town'));
  assert.notEqual(stored.journey,bookingFailureJourney({...attempt,actor:'other'},'cape-town'));
  assert.notEqual(stored.journey,bookingFailureJourney(attempt,'johannesburg'));
  assert.throws(()=>store.exec('UPDATE booking_failures SET status=200'),/immutable/);
  assert.throws(()=>store.exec('DELETE FROM booking_failures'),/immutable/);
});
test('Hold and isolated approval alone cannot establish recovery. Completion must match the original order and receipt',()=>{
  const {key}=body;
  const attempt=bookingAttempt(actor,body)!;
  const ref=reserveGuest(actor,draft,key,version,true);
  recordBookingOutcome(attempt);
  assert.equal(count('booking_recoveries'),0);
  decideLocalCheckout(actor,key,'approved');
  recordBookingOutcome(attempt,{reason:'application-error',status:503});
  assert.equal(store.prepare('SELECT count(DISTINCT journey) n FROM booking_failures').get()?.n,1);
  const row=store.prepare('SELECT ref,quoted FROM booking_failures ORDER BY id DESC LIMIT 1').get()!;
  assert.equal(row.ref,ref);
  assert.equal(row.quoted,reviewGuest(draft).summary.total);
  recordBookingOutcome(attempt);
  assert.equal(count('booking_recoveries'),0);
  const result=resumeGuest(actor,key);
  assert.equal(result.status,'confirmed');
  const resume=bookingAttempt(actor,{action:'resume',key})!;
  recordBookingOutcome({...resume,actor:'other'});
  assert.equal(count('booking_recoveries'),0);
  store.exec('SAVEPOINT corrupted;UPDATE receipts SET amount=amount+1');
  recordBookingOutcome(resume);
  assert.equal(count('booking_recoveries'),0);
  store.exec('ROLLBACK TO corrupted;RELEASE corrupted');
  recordBookingOutcome(resume);
  recordBookingOutcome(attempt);
  recordBookingOutcome(attempt,failure);
  assert.equal(count('booking_recoveries'),1);
  assert.equal(count('booking_failures'),2);
  assert.throws(()=>store.exec('DELETE FROM booking_recoveries'),/immutable/);
});
test('Independent journeys cannot convert one another and cancellation preserves the original failure',()=>{
  const key=randomUUID(),attempt=bookingAttempt(actor,{...body,key})!;
  const ref=reserveGuest(actor,draft,key,version,true);
  recordBookingOutcome(attempt,{reason:'payment-initiation-failed',status:409});
  decideLocalCheckout(actor,key,'cancelled');
  recordBookingOutcome(attempt);
  assert.equal(count('booking_recoveries'),1);
  assert.equal(store.prepare('SELECT reason FROM booking_failures WHERE ref=?').get(ref)?.reason,'payment-initiation-failed');
});

function evidence(key:string){
  const attempt=bookingAttempt(actor,{...body,key})!;
  const journey=bookingFailureJourney(attempt,'cape-town');
  const failures=()=>store.prepare('SELECT * FROM booking_failures WHERE journey=? ORDER BY occurred,id').all(journey);
  const recovery=()=>store.prepare('SELECT * FROM booking_recoveries WHERE journey=?').get(journey);
  return {attempt,failures,recovery};
}

test('a delayed rejection before reservation never acquires a later quote, and either after-response order recovers it exactly once',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  for(const successFirst of [true,false]){
    const key=randomUUID(),{attempt,failures,recovery}=evidence(key);
    const rejectedAt=Date.now();
    t.mock.timers.tick(2);
    const ref=reserveGuest(actor,draft,key,version,true);
    decideLocalCheckout(actor,key,'approved');
    t.mock.timers.tick(3);
    const completedAt=Date.now();
    resumeGuest(actor,key);
    t.mock.timers.tick(20);
    if(successFirst)recordBookingOutcome(attempt,undefined,completedAt+1);
    assert.equal(recovery(),undefined);
    const earlier={...attempt,performance:{...attempt.performance!,guests:5,zone:'middle-ring' as const}};
    recordBookingOutcome(earlier,failure,rejectedAt);
    const [row]=failures();
    assert.deepEqual([row.guests,row.zone,row.ref,row.quoted,row.occurred],[5,'middle-ring',null,null,rejectedAt]);
    const booking=store.prepare('SELECT id FROM bookings WHERE ref=?').get(ref)!;
    assert.equal(recovery()?.booking_id,booking.id);
    assert.equal(recovery()?.occurred,completedAt);
    recordBookingOutcome(attempt,undefined,completedAt+1);
    recordBookingOutcome(attempt);
    recordBookingOutcome(attempt,failure,completedAt);
    recordBookingOutcome(attempt,failure,completedAt+1);
    assert.equal(failures().length,1);
    assert.equal(recovery()?.occurred,completedAt);
    assert.doesNotMatch(JSON.stringify([failures(),recovery()]),new RegExp([actor,key,draft.email,draft.requests].join('|')));
  }
});

test('a failed fulfilment after approval can be captured after the successful resume, with its original saved quote',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const key=randomUUID(),{attempt,failures,recovery}=evidence(key);
  const ref=reserveGuest(actor,draft,key,version,true);
  decideLocalCheckout(actor,key,'approved');
  t.mock.timers.tick(5);
  store.exec("CREATE TRIGGER interrupt_checkout BEFORE INSERT ON tickets BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  try{assert.throws(()=>resumeGuest(actor,key),/interrupted/)}
  finally{store.exec('DROP TRIGGER interrupt_checkout')}
  const failed=Date.now();
  assert.equal(store.prepare("SELECT 1 FROM events WHERE target=? AND action='booking.created'").get(ref),undefined);
  t.mock.timers.tick(5);
  const done=Date.now();
  resumeGuest(actor,key);
  recordBookingOutcome(attempt);
  assert.equal(recovery(),undefined);
  const resume=bookingAttempt(actor,{action:'resume',key})!;
  recordBookingOutcome(resume,{reason:'application-error',status:503},failed);
  const [event]=failures();
  assert.deepEqual([event.ref,event.quoted,event.status],[ref,reviewGuest(draft).summary.total,503]);
  assert.equal(recovery()?.occurred,done);
});

test('a late failure never implies recovery from a mere reservation or from a mismatched receipt',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const key=randomUUID(),{attempt,failures,recovery}=evidence(key);
  const at=Date.now();
  t.mock.timers.tick(2);
  const ref=reserveGuest(actor,draft,key,version,true);
  recordBookingOutcome(attempt,failure,at);
  assert.equal(failures()[0].quoted,null);
  assert.equal(recovery(),undefined);
  decideLocalCheckout(actor,key,'approved');
  t.mock.timers.tick(3);
  resumeGuest(actor,key);
  store.prepare('UPDATE receipts SET amount=amount+1 WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)').run(ref);
  recordBookingOutcome(attempt,failure,at+1);
  assert.equal(failures().length,2);
  assert.equal(recovery(),undefined);
  recordBookingOutcome(attempt);
  assert.equal(recovery(),undefined);
});

test('legacy second-precision creation events retain ordinary recovery and never manufacture an order of events',()=>{
  const key=randomUUID(),{attempt,failures,recovery}=evidence(key);
  recordBookingOutcome(attempt,failure);
  const ref=reserveGuest(actor,draft,key,version,true);
  decideLocalCheckout(actor,key,'approved');
  // A historical fixture deliberately predating completedAt. No existing
  // booking event, receipt or immutable trigger is rewritten.
  const held=store.prepare('SELECT b.id,h.due,h.fee FROM bookings b JOIN checkout_holds h ON h.booking_id=b.id WHERE b.ref=?').get(ref)!;
  const receipt=store.prepare("INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,?,?,'deposit_paid')")
    .run(held.id,held.due,held.fee).lastInsertRowid;
  store.prepare("UPDATE bookings SET paid=?,balance=total-?,status='confirmed',payment='deposit_paid' WHERE id=?")
    .run(held.due,held.due,held.id);
  store.prepare("INSERT INTO events(actor,action,target,data) VALUES(?,'booking.created',?,?)")
    .run(actor,ref,JSON.stringify({receipt,paid:held.due,fee:held.fee,guests:draft.guests,show:draft.showId,atVenue:draft.venue}));
  recordBookingOutcome(attempt,failure,Date.now()-10);
  assert.equal(failures().length,1);
  assert.equal(recovery(),undefined);
  const now=Date.now();
  recordBookingOutcome(attempt,undefined,now);
  assert.equal(recovery()?.booking_id,held.id);
  assert.equal(recovery()?.occurred,now);
});
