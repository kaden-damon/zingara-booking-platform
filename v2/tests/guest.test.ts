import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { defaultVenueSettings } from '@/lib/zingaraDemo';
import { ageRestrictionPolicy } from '@/lib/ageRestrictionPolicy';
import { guestInfo, guestJourneyScope, recoverGuest, reviewGuest, placeGuest, ownOrder, ownOrders, renameTicket } from '../lib/guest';
import { performanceById, shows } from '../lib/availability';
import { db } from '../lib/db';
import { processAdmission } from '../lib/admission';
import type { GuestDraft } from '../lib/guest-types';

import {blankCorporate} from '../lib/corporate-request';
process.env.Z2_MEMORY = '1';
const connection = db();
assert.equal(connection.prepare('PRAGMA database_list').get()?.file,'');
const settings = structuredClone(defaultVenueSettings);
for (const venue of ['cape-town','johannesburg'] as const) {
  settings.operationalSettings.publicBookings[venue] = {
    ...settings.operationalSettings.publicBookings[venue], enabled:true, opensAt:null,
  };
}
connection.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(settings));
connection.exec("INSERT INTO customers(id,name) VALUES(-1,'Existing guest')");
const fixture = connection.prepare("INSERT INTO shows VALUES(?,?,?, '19:30',?,0,?,'{}','{}')");
for (const id of [1,2,3,4,5,6,7]) {
  fixture.run(id,id===2?'johannesburg':'cape-town','2099-01-0'+id,id===4?'sold_out':'active',
    JSON.stringify({enabled:true,paymentPolicy:id===3?'full-payment-only':'standard',zonePrices:{'golden-circle':1250}}));
}
const d: GuestDraft = {
  kind:'booking',showId:1,venue:'cape-town',zone:'golden-circle',guests:3,first:'Pat',last:'Guest',
  email:'customer@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',
  requests:'', meals:{}, consent:true, ageVersion:ageRestrictionPolicy.version,
};
const submit = (draft:GuestDraft,key=randomUUID()) => placeGuest('self',draft,key,reviewGuest(draft).version,true);

test('an unanswered checkout can be checked without creating a ledger',()=>{
  assert.notEqual(guestJourneyScope('self'),guestJourneyScope('other'));
  assert.deepEqual(recoverGuest('self',randomUUID()),{ref:null});
  assert.throws(()=>recoverGuest('self','invalid'));
  assert.equal(connection.prepare("SELECT 1 FROM sqlite_schema WHERE name='guest_orders'").get(),undefined);
});

test('one confirmed booking, receipt and local capture per key, gross excludes fee from booking allocation', () => {
  const key = randomUUID();
  const before = performanceById(1)!.offers.find(x=>x.zone===d.zone)!;
  const booking = submit(d,key);
  assert.equal(booking.status,'confirmed');
  assert.equal(booking.total,375000);
  assert.equal(booking.payment,165000);
  assert.equal(booking.balance,210000);
  assert.equal(booking.fee,1000);
  assert.equal(booking.tickets.length,3);
  // SQLite returns null-prototype rows that React Server Components reject.
  for(const record of [...shows(),...booking.tickets])assert.equal(Object.getPrototypeOf(record),Object.prototype);
  assert.equal(submit(d,key).ref,booking.ref);
  assert.throws(()=>submit({...d, guests:4},key),/already processed/);
  assert.equal(performanceById(1)!.offers.find(x=>x.zone===d.zone)?.remaining,before.remaining-3);
  assert.deepEqual(connection.prepare('SELECT topic FROM outbox ORDER BY id').all().map(r=>r.topic),['booking-confirmation','payment-received']);
  for(const table of ['bookings','receipts','events']) assert.equal(connection.prepare('SELECT count(*) n FROM '+table).get()?.n,1);
  assert.equal(connection.prepare('SELECT status FROM receipts').get()?.status,'deposit_paid');
  assert.equal(ownOrders('other').length,0);
  assert.throws(()=>ownOrder('other',booking.ref));
  const {id,revision} = booking.tickets[1];
  assert.throws(()=>renameTicket('other',booking.ref,id,revision,'A guest'));
  renameTicket('self',booking.ref,id,revision,'A guest');
  assert.throws(()=>renameTicket('self',booking.ref,id,revision,'Overwrite'),/changed/);
  assert.equal(ownOrder('self',booking.ref).tickets[1].name,'A guest');
  assert.equal(ownOrder('self',booking.ref).tickets[0].name,'Pat Guest');
});

test('both venues, eligible meals and full-only performances use saved rates',()=>{
  const meals = {'dietary-kosher':1,'dietary-strictly-halaal':1};
  assert.throws(()=>submit({...d,meals}),/meal/);
  const jhb = submit({...d,showId:2,venue:'johannesburg',meals});
  assert.equal(jhb.total,450000);
  assert.equal(jhb.addons,75000);
  assert.equal(jhb.balance,285000);
  const full = submit({...d,showId:3});
  assert.equal(full.total,full.payment);
  assert.equal(full.balance,0);
  assert.equal(guestInfo().venues.johannesburg.inclusions[0],'A welcome drink on arrival.');
});

test('age, pricing, status, count, closed sales and zone bounds fail closed',()=>{
  for(const invalid of [{guests:20},{guests:1.1},{zone:'royal-booths' as const},{ageVersion:'old'},{consent:false},{showId:4},{venue:'johannesburg' as const}])
    assert.throws(()=>submit({...d,...invalid}));
  const draft = {...d,showId:5};
  const quote = reviewGuest(draft);
  connection.prepare('UPDATE shows SET pricing=? WHERE id=5').run(JSON.stringify({enabled:true,zonePrices:{'golden-circle':1400}}));
  assert.throws(()=>placeGuest('self',draft,randomUUID(),quote.version,true),/price/);
  const updated = reviewGuest(draft);
  connection.prepare('UPDATE shows SET controls=? WHERE id=5').run(JSON.stringify({'golden-circle':false}));
  assert.throws(()=>placeGuest('self',draft,randomUUID(),updated.version,true),/Availability/);
  assert.equal(connection.prepare('SELECT count(*) n FROM bookings WHERE show_id=5').get()?.n,0);
});

test('a pre-approval hold failure rolls back order, customer, capacity, receipts and tickets',()=>{
  const counts = () => ['customers','bookings','receipts','tickets','admission_tickets','guest_orders','events'].map(table=>connection.prepare('SELECT count(*) n FROM '+table).get()?.n);
  const before = counts();
  connection.exec("CREATE TRIGGER fail_capture BEFORE INSERT ON guest_orders BEGIN SELECT RAISE(ABORT,'order fault'); END;");
  try {assert.throws(()=>submit({...d,showId:6}),/order fault/);}
  finally {connection.exec('DROP TRIGGER fail_capture');}
  assert.deepEqual(counts(),before);
});

test('a late outbox failure rolls back fulfilment and recovers the same approval without a second charge',()=>{
  const draft={...d,showId:6};
  const key=randomUUID();
  const total=(table:string)=>Number(connection.prepare('SELECT count(*) n FROM '+table).get()?.n);
  const tables=['customers','bookings','receipts','tickets','admission_tickets','guest_orders','events','outbox','checkout_decisions'];
  const before=tables.map(total);
  const change=()=>tables.map((t,i)=>total(t)-before[i]);
  connection.exec("CREATE TRIGGER fail_capture BEFORE INSERT ON outbox WHEN new.topic='payment-received' BEGIN SELECT RAISE(ABORT,'outbox fault'); END;");
  try{assert.throws(()=>submit(draft,key),/outbox fault/);}
  finally{connection.exec('DROP TRIGGER fail_capture');}
  assert.deepEqual(change(),[1,1,0,0,0,1,0,0,1]);
  const pending=recoverGuest('self',key);
  assert.equal(pending.ref,null);
  assert.ok(pending.checkout&&!pending.checkout.closed&&pending.checkout.approved);
  const booking=submit(draft,key);
  assert.equal(booking.tickets.length,3);
  assert.deepEqual(change(),[1,1,1,3,3,1,1,2,1]);
  assert.equal(recoverGuest('self',key).ref,booking.ref);
});

test('same Waitlist contact on one show deduplicates and Corporate enquiry creates no financial record',()=>{
  const before = connection.prepare('SELECT count(*) n FROM bookings').get()?.n;
  const wait:GuestDraft = {...d,kind:'waitlist',showId:4,zone:''};
  assert.equal(submit(wait).ref,submit(wait).ref);
  assert.equal(submit({...d,kind:'corporate',company:'Example',corporate:blankCorporate('cape-town','2099-02-15'),guests:20,showId:7}).status,'received');
  assert.equal(connection.prepare('SELECT count(*) n FROM bookings').get()?.n,before);
});

test('twentieth qualifying pair protects the next checkout and leaves other party sizes available',()=>{
  fixture.run(8,'cape-town','2099-01-08','active','{}');
  const pair={...d,showId:8,guests:2};
  const competing = reviewGuest(pair);
  const booking = connection.prepare(`INSERT INTO bookings
    (ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance)
    VALUES(?,8,-1,'online',2,'confirmed','deposit_paid','golden-circle',300000,110000,190000)`);
  for(let i=0;i<20;i++) booking.run('pair-'+i);
  assert.throws(()=>placeGuest('self',pair,randomUUID(),competing.version,true),/Availability/);
  assert.doesNotThrow(()=>reviewGuest({...pair,guests:3}));
});

test('incomplete seat information cannot produce a booking or a false Waitlist invitation',()=>{
  fixture.run(9,'cape-town','2099-01-09','active','{}');
  connection.exec(`INSERT INTO bookings
    (ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance)
    VALUES('unresolved',9,-1,'online',2,'confirmed','deposit_paid',null,300000,110000,190000)`);
  const orderCount=ownOrders('self').length;
  assert.throws(()=>submit({...d,showId:9,kind:'waitlist'}),/availability/);
  assert.throws(()=>submit({...d,showId:9}),/Availability/);
  assert.equal(ownOrders('self').length,orderCount);
});

test('an imminent performance blocks new restricted meals even when the client submits them directly',()=>{
  const tomorrow = new Date(Date.now()+24*60*60*1000).toISOString().slice(0,10);
  fixture.run(10,'johannesburg',tomorrow,'active','{}');
  const shortNotice:GuestDraft={...d,showId:10,venue:'johannesburg'};
  assert.doesNotThrow(()=>reviewGuest(shortNotice));
  assert.throws(()=>reviewGuest({...shortNotice,meals:{'dietary-kosher':1}}),/72 hours/);
});

test('a confirmed booking that becomes checked in cannot be edited through old ticket details',()=>{
  fixture.run(11,'cape-town','2099-01-11','active','{}');
  const booking=submit({...d,showId:11});
  const {id,revision}=booking.tickets[0];
  const access={user:{id:'owner',name:'Fixture',role:'owner'} as const,check(){},checkFresh(){}};
  const target={show:booking.showId,entry:booking.ref};
  const {record}=processAdmission(access,{...target,action:'inspect'});
  processAdmission(access,{...target,action:'admit',version:record.version,selection:id,request:randomUUID()});
  assert.throws(()=>renameTicket('self',booking.ref,id,revision,'New name'),/unavailable/);
  const {tickets}=ownOrder('self',booking.ref);
  assert.equal(tickets[0].name,'Pat Guest');
  assert.equal(tickets[0].issued,false);
  assert.ok(tickets.slice(1).every(t=>t.issued));
});

test('lost confirmation survives closed sales and retry without a second capture, with a new key for a deliberate booking',()=>{
  fixture.run(12,'cape-town','2099-01-12','active','{}');
  const request = {...d,showId:12};
  const key = randomUUID();
  const quote = reviewGuest(request);
  const placed = placeGuest('self',request,key,quote.version,true);
  connection.exec("UPDATE shows SET status='sold_out' WHERE id=12");
  assert.deepEqual(recoverGuest('other',key),{ref:null});
  assert.deepEqual(recoverGuest('self',randomUUID()),{ref:null});
  assert.deepEqual(recoverGuest('self',key),{ref:placed.ref});
  assert.equal(placeGuest('self',request,key,quote.version,true).ref,placed.ref);
  assert.throws(()=>placeGuest('self',{...request,guests:4},key,quote.version,true),/already processed/);
  const count = (table:string)=>connection.prepare('SELECT count(*) n FROM '+table+' WHERE booking_id IN (SELECT id FROM bookings WHERE show_id=12)').get()?.n;
  assert.equal(connection.prepare('SELECT count(*) n FROM bookings WHERE show_id=12').get()?.n,1);
  assert.equal(count('tickets'),request.guests);
  assert.equal(connection.prepare('SELECT count(*) n FROM admission_tickets WHERE show_id=12').get()?.n,request.guests);
  for (const table of ['guest_orders','receipts']) assert.equal(count(table),1);
  assert.equal(count('outbox'),2);
  assert.equal(connection.prepare('SELECT count(*) n FROM events WHERE target=?').get(placed.ref)?.n,1);
  connection.exec("UPDATE shows SET status='active' WHERE id=12");
  assert.notEqual(submit(request,randomUUID()).ref,placed.ref);
});

test('inactive days only supply calendar markers, never slots, drafts or eligibility',()=>{
  connection.exec('SAVEPOINT switched_off');
  try{
    fixture.run(881,'cape-town','2099-01-18','inactive','{}');
    fixture.run(882,'cape-town','2099-01-19','inactive','{}');
    fixture.run(883,'cape-town','2099-01-20','archived','{}');
    fixture.run(884,'cape-town','2099-01-21','inactive','{}');
    connection.exec(`INSERT INTO events(actor,action,target,data) VALUES('owner','show.create','882','{}'),
      ('owner','show.create','884','{}'),('owner','show.edit','884','{"before":{"status":"active","date":"2099-01-21"}}')`);
    const info=guestInfo(new Date('2099-01-01T10:00:00+02:00'));
    assert.deepEqual(info.venues['cape-town'].switchedOff,['2099-01-18','2099-01-21']);
    assert.deepEqual(info.venues.johannesburg.switchedOff,[]);
    assert.ok(info.venues['cape-town'].shows.every(s=>s.id<881));
    assert.equal(performanceById(881),undefined);
  }finally{connection.exec('ROLLBACK TO switched_off; RELEASE switched_off')}
});
