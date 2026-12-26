import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {installAuth} from '../lib/auth-store';
import {compActor} from '../lib/comp-proof';
import type {Actor} from '../lib/common';
import {audit,atomic,db} from '../lib/db';
import {editOf} from '../lib/floor-model';
import {moveOwnPartyInTransaction,readFloor,saveFloor} from '../lib/floor-store';
import {ledger} from '../lib/guest';
import {changeStaff} from '../lib/staff';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
ledger();
store.prepare("INSERT INTO environment VALUES('zingara-2-local','now',?)").run(JSON.stringify(defaultVenueSettings));
store.exec(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES
    ('staff','Staff','reviewer','local','unused','paired');
  INSERT INTO shows VALUES(1,'cape-town','2099-01-01','19:00','active',0,'{}','{}','{}');
  INSERT INTO customers(id,name) VALUES(1,'Nova Guest');
  INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES
    (1,'401','golden-circle',6,'available',1,1,0),(1,'402','golden-circle',6,'available',1,1,0);`);
const owner={id:'owner',role:'owner',name:'Owner'} as const;
const staff={id:'staff',role:'reviewer',name:'Staff'} as const;
const ref='ZNG-ABC123',creator=owner.id,zone='golden-circle',category='media';
store.prepare(`INSERT INTO bookings(id,ref,show_id,customer_id,source,guests,status,payment,zone,
  total,paid,balance,subtotal,gratuity,discount,addons,details)
  VALUES(1,?,1,1,'admin',3,'confirmed','comp_vip',?,0,0,0,0,0,0,0,?)`).run(ref,zone,JSON.stringify({
    bookingOrigin:'admin_staff',createdByStaffId:creator,agreedPriceSource:'complimentary',complimentaryCategory:category,
    pricingProvenance:{source:'complimentary',agreedPricePerPerson:0,authorizedByStaffId:creator}}));
store.prepare('INSERT INTO guest_orders(actor,request,fingerprint,ref,booking_id,summary) VALUES(?,?,?,?,1,?)')
  .run(compActor(ref),randomUUID(),'fictional',ref,JSON.stringify({kind:'booking',showId:1,guests:3,venue:'cape-town',
    section:'Golden Circle',price:0,addons:0,total:0,payment:0,balance:0,fee:0}));
store.exec("INSERT INTO tickets VALUES(1,1,'valid'),(2,1,'valid'),(3,1,'valid')");
const plan=readFloor(owner,1);
const assigned=saveFloor(owner,{show:1,key:randomUUID(),revision:plan.revision,edits:[{...editOf(plan.units[0]),assignment:1}]});
const grant=(role:string,venue:string,revision:number)=>changeStaff({user:owner,check(){},checkFresh(){}},
  {target:staff.id,role,version:1,venues:[venue],revision});
const cancel=()=>store.exec("UPDATE bookings SET status='cancelled' WHERE id=1;UPDATE tickets SET status='cancelled' WHERE booking_id=1");
const change=(actor:Actor,destination:number|null=null,callback=cancel)=>atomic(()=>moveOwnPartyInTransaction(actor,ref,destination,callback));

test('a zero-valued internal order alone cannot release a table, including for its internal order ID or an owner',()=>{
  assert.throws(()=>change(owner),{status:409});
  audit(creator,'comp.created',ref,{category,creator,id:1,show:1,guests:3,zone,tickets:[1,2,3],atVenue:'cape-town'});
  assert.throws(()=>change({...staff,id:compActor(ref)}),{status:404});
  grant('floor-manager','cape-town',0);
  assert.throws(()=>change(staff),{status:404});
  grant('box-office','johannesburg',1);
  assert.throws(()=>change(staff),{status:404});
  grant('box-office','cape-town',2);
  assert.throws(()=>readFloor(staff,1),{status:403});
  assert.throws(()=>change(staff,2),{status:409});
  assert.deepEqual(readFloor(owner,1),assigned);
});

test('COMP release rejects wrong origins, finance, status and conflicting claims, and rolls back callback failures',()=>{
  for(const update of [
    "UPDATE bookings SET source='online'","UPDATE bookings SET payment='fully_paid'",
    "UPDATE bookings SET details=json_set(details,'$.bookingOrigin','customer_public')",
    "UPDATE bookings SET imported=1","UPDATE bookings SET archived=1","UPDATE bookings SET status='checked_in'",
    "UPDATE tickets SET status='checked_in' WHERE id=1","UPDATE tickets SET status='cancelled' WHERE id=1",
    "UPDATE bookings SET total=1","INSERT INTO receipts(booking_id,amount,fee,status) VALUES(1,0,0,'fully_paid')",
    "UPDATE tables SET booking_id=1 WHERE code='402'"
  ]){
    let called=false;
    assert.throws(()=>atomic(()=>{
      store.exec(update);
      moveOwnPartyInTransaction(staff,ref,null,()=>{called=true;cancel();});
    }),{status:/source=|payment=|bookingOrigin|imported=|archived=/.test(update)?404:409});
    assert.equal(called,false);
  }
  assert.throws(()=>change(staff,null,()=>{cancel();throw Error('ticket failure');}),/ticket failure/);
  assert.throws(()=>change(staff,null,()=>store.exec("UPDATE bookings SET status='refunded'")),{status:409});
  assert.deepEqual(readFloor(owner,1),assigned);
  assert.equal(store.prepare("SELECT count(*) n FROM tickets WHERE status='valid'").get()?.n,3);
});

test('scoped booking cancellation releases only the COMP claim and records the staff actor without granting a floor read',()=>{
  assert.deepEqual(change(staff),{table:null});
  const latest=readFloor(owner,1);
  assert.equal(latest.units[0].assignment,null);
  assert.equal(latest.units[0].status,'available');
  assert.deepEqual(latest.units[1],assigned.units[1]);
  assert.equal(latest.parties.length,0);
  assert.equal(store.prepare("SELECT actor FROM events WHERE action='floor.saved' ORDER BY id DESC LIMIT 1").get()?.actor,staff.id);
  assert.equal(store.prepare("SELECT count(*) n FROM receipts").get()?.n,0);
  assert.throws(()=>change(staff),{status:409});
  assert.throws(()=>readFloor(staff,1),{status:403});
});
