import assert from 'node:assert/strict';
import {test} from 'node:test';
import {register,lookup} from '../lib/register';
import {db,audit} from '../lib/db';
import {performanceById} from '../lib/availability';
import {defaultVenueSettings} from '@/lib/zingaraDemo';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const) Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null,sameDayCutoffTime:'12:00',sameDayCutoffEnabled:true});
store.prepare("INSERT INTO environment VALUES ('zingara-2-local','now',?)").run(JSON.stringify(config));
store.exec(`INSERT INTO shows VALUES(1,'cape-town','2099-01-02','18:00','active',0,'{}','{}','{}'),
  (2,'johannesburg','2099-01-02','17:00','active',0,'{}','{}','{}');
  INSERT INTO customers VALUES(1,'Guest One',null),(2,'Guest Two',null);`);
const save=store.prepare(`INSERT INTO bookings (id,ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,archived)
  VALUES(?,?,?,?,'online',1,'confirmed',?,'middle-ring',136000,55000,81000,?)`);
for(let n=1;n<=1070;n++)save.run(n,'ZNG-'+n,n>1000?2:1,n%2+1,n%2?'deposit_paid':'pending_payment',n===1070?1:0);

test('combined filters cover the full register before bounded pages, including literal wildcard and exact reference search',()=>{
  const conditions={venue:'johannesburg',payment:'deposit_paid',q:'two',zone:'middle-ring',show:'2'};
  const first=register(conditions);
  assert.equal(first.total,35);
  assert.equal(first.pages,2);
  const last=register({...conditions,page:'999'});
  assert.equal(last.rows.length,15);
  assert.equal(new Set([...first.rows,...last.rows].map(row=>row.id)).size,35);
  assert.equal(register({...conditions,venue:'cape-town'}).total,0);
  assert.equal(register({q:'%'}).total,0);
  assert.equal(register({q:'Guest _'}).total,0);
  assert.equal(register({q:'zng-1070',archived:'1'}).total,1);
  assert.equal(register({q:'zng-1070'}).total,0);
  assert.equal(lookup('ZNG-1070')?.booking.balance,81000);
});

test('no REST page cap, entitlement double counting or stale same-day sales',()=>{
  const before=new Date('2099-01-02T09:59:59Z');
  const after=new Date('2099-01-02T10:00:00Z');
  const seats=()=>performanceById(2,before)!.offers.find(o=>o.zone==='middle-ring')!.remaining;
  const prior=seats();
  assert.equal(prior,config.zonePricing['middle-ring'].maxSeats!-69);
  assert.equal(performanceById(2,after)?.bookable,false);
  store.prepare('UPDATE bookings SET entitlements=? WHERE id=1001').run('[{"pax":1,"zoneId":"golden-circle"}]');
  assert.equal(seats(),prior+1);
  store.exec("UPDATE shows SET buyout=1 WHERE id=2");
  assert.equal(performanceById(2,before)?.bookable,false);
});
test('append-only events preserve the original actor and target',()=>{
  audit('local','booking.created','local-ref');
  assert.throws(()=>store.exec("UPDATE events SET actor='other'"));
  assert.throws(()=>store.exec('DELETE FROM events'));
  assert.equal(store.prepare('SELECT actor FROM events').get()!.actor,'local');
});

test('booking service notes and 25-row timeline are owner-only and exclude unrelated events and raw payloads',async()=>{
  const {bookingActivity}=await import('../lib/register');
  const owner={id:'admin',role:'owner',name:'Admin'} as const;
  const ref='ZNG-1';
  const details={requests:'Aisle access',attendingGuestName:'Rae',addons:[{name:'Meal',quantity:1,price:55}],customer:{email:'private@example.invalid'}};
  store.prepare('UPDATE bookings SET details=? WHERE id=1').run(JSON.stringify(details));
  store.exec("INSERT INTO tables(id,show_id,code,zone,status,physical,configured,override) VALUES(1,1,'400','middle-ring','booked',1,1,0)");
  audit('guest','booking.created',ref,{paid:55000,fee:1000,private:'excluded'});
  for(let i=0;i<24;i++)audit('guest','ticket.name-edited',ref,{id:i});
  audit('staff','floor.saved','1',{bookings:[{id:1,table:1},{id:2,table:1}]});
  audit('staff','floor.saved','1',{bookings:[{id:2,table:1}]});
  audit('staff','auth.signed-in',ref);
  audit('other','booking.created','ZNG-10');
  assert.throws(()=>bookingActivity({...owner,role:'reviewer'},ref));
  const first=bookingActivity(owner,ref)!;
  assert.deepEqual(first.service,{requests:'Aisle access',attending:'Rae',meals:[{name:'Meal',quantity:1}]});
  assert.equal(first.activity[0].tableCode,'400');
  assert.equal(first.activity.length,25);
  audit('guest','ticket.name-edited',ref);
  const second=bookingActivity(owner,ref,first.next)!;
  assert.equal(second.activity.length,1);
  assert.equal(second.next,undefined);
  assert.equal(second.activity[0].paid,55000);
  assert.equal(second.activity[0].fee,1000);
  assert.doesNotMatch(JSON.stringify([first,second]),/private|excluded|other/);
  assert.equal(bookingActivity(owner,'absent'),undefined);
});

test('default booking list uses an ordered archive index without sorting the register',async()=>{
  const {readFileSync}=await import('node:fs');
  store.exec(readFileSync('lib/indexes.sql','utf8'));
  const plan=store.prepare('EXPLAIN QUERY PLAN SELECT b.id FROM bookings b JOIN shows s ON b.show_id=s.id JOIN customers c ON b.customer_id=c.id WHERE b.archived=0 ORDER BY b.id DESC LIMIT 20').all();
  assert.match(JSON.stringify(plan),/by_register/);
  assert.doesNotMatch(JSON.stringify(plan),/TEMP B-TREE/);
});
