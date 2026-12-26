import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { physicalTableDefinitions } from '@/lib/physicalTables';
import { defaultVenueSettings } from '@/lib/zingaraDemo';
import { ageRestrictionPolicy } from '@/lib/ageRestrictionPolicy';
import { placeGuest, reviewGuest } from '../lib/guest';
import type { GuestDraft } from '../lib/guest-types';
import { lookup } from '../lib/register';
import { performanceById, shows } from '../lib/availability';
import { db } from '../lib/db';
import { readFloor, saveFloor } from '../lib/floor-store';
import { editOf, placementError, seatFits, type Command, type Plan } from '../lib/floor-model';

process.env.Z2_MEMORY = '1';
const store = db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
config.operationalSettings.publicBookings.johannesburg = {
  ...config.operationalSettings.publicBookings.johannesburg, enabled:true, opensAt:null
};
store.prepare("INSERT INTO environment VALUES('zingara-2-local','now',?)").run(JSON.stringify(config));
const owner = {id:'local-owner',role:'owner',name:'Owner'} as const;
const reviewer = {...owner,id:'other',role:'reviewer'} as const;
const showRow = store.prepare("INSERT INTO shows VALUES(?,?,'2099-05-01','17:00','active',0,'{}','{}','{}')");
const stock = store.prepare("INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES(?,?,?,?,'available',1,1,0)");
store.exec("INSERT INTO customers(id,name) VALUES(1,'Guest')");
const create = store.prepare(`INSERT INTO bookings(id,ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance)
  VALUES(?,?,?,1,'online',?,'confirmed','deposit_paid',?,349000,110000,239000)`);
for (const id of [1,2,3,4,5,6,7]) {
  showRow.run(id,id%2?'cape-town':'johannesburg');
  for (const table of physicalTableDefinitions) stock.run(id,table.code,table.zoneId,table.defaultCapacity);
  create.run(id,'B'+id,id,2,'golden-circle');
}
function edit(plan:Plan,code='401') {
  return editOf(plan.units.find(t=>t.code===code)!);
}
function change(plan:Plan,code='401'):Command {
  return {show:plan.show,key:randomUUID(),revision:plan.revision,edits:[{...edit(plan,code),note:'Clear aisle'}]};
}
test('both venues have collision-free geometry and retain the physical booth baseline independently of fit',()=>{
  for (const id of [1,2]) {
    const plan=readFloor(owner,id);
    assert.equal(plan.units.length,74);
    for (const unit of plan.units) assert.equal(placementError(unit,plan.units),'');
    const booth=plan.units.find(t=>t.code==='1')!;
    assert.equal(booth.capacity,6);
    assert.equal(booth.max,8);
    assert.equal(plan.units.find(t=>t.code==='400')!.zone,'middle-ring');
    assert.equal(seatFits(booth,plan.parties[0]),false);
  }
});

test('owner session needed for reading or committing geometry, notes or assignments',()=>{
  assert.throws(()=>readFloor(reviewer,1),{status:403});
  assert.throws(()=>saveFloor(reviewer,change(readFloor(owner,1))),{status:403});
});

test('the entire initial Studio payload uses plain records across the React server boundary',()=>{
  const inspect = (value:unknown):void=>{
    if (Array.isArray(value)) return value.forEach(inspect);
    if (value===null || typeof value!=='object') return;
    assert.equal(Object.getPrototypeOf(value),Object.prototype,'SQLite row leaked to a client prop');
    Object.values(value).forEach(inspect);
  };
  inspect({shows:shows(),initial:readFloor(owner,1)});
});

test('shared revisions detect concurrent saves, preserve the first writer and deduplicate retries',()=>{
  const left=readFloor(owner,1),right=readFloor(owner,1);
  const first=change(left);
  first.edits[0].r=47;
  const saved=saveFloor(owner,first);
  assert.equal(saved.revision,1);
  assert.deepEqual(saveFloor(owner,first),saved);
  assert.throws(()=>saveFloor(owner,change(right)),{status:409});
  assert.throws(()=>saveFloor(owner,{...first,edits:[{...first.edits[0],r:86}]}),{status:409});
  assert.deepEqual(edit(readFloor(owner,1)),first.edits[0]);
  assert.equal(edit(readFloor(owner,2)).note,'');
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target='1'").get()?.n,1);
});

test('retry after a lost response cannot acknowledge a later writer’s revision',()=>{
  const first=change(readFloor(owner,7));
  saveFloor(owner,first);
  const second=change(readFloor(owner,7));
  second.edits[0].note='Leave room for service';
  const latest=saveFloor(owner,second);
  assert.throws(()=>saveFloor(owner,first),{status:409});
  assert.deepEqual(readFloor(owner,7),latest);
  assert.equal(edit(latest).note,second.edits[0].note);
  assert.equal(store.prepare('SELECT count(*) n FROM floor_changes WHERE show_id=7').get()?.n,2);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='floor.saved' AND target='7'").get()?.n,2);
});

test('confirmed party occupies one real table. Booking, money, capacity and previous claims are protected',()=>{
  const before=store.prepare('SELECT * FROM bookings WHERE id=2').get();
  const plan=readFloor(owner,2);
  const command=change(plan);
  command.edits[0].assignment=2;
  const result=saveFloor(owner,command);
  assert.equal(edit(result).assignment,2);
  assert.equal(readFloor(owner,2).parties[0].eligible,false);
  const table=store.prepare('SELECT status,booking_id,capacity FROM tables WHERE id=?').get(edit(plan).id);
  assert.equal(table?.status,'booked');
  assert.equal(table?.capacity,6);
  assert.equal(table?.booking_id,2);
  assert.deepEqual(store.prepare('SELECT * FROM bookings WHERE id=2').get(),before);
  assert.throws(()=>saveFloor(owner,{...change(result),edits:[{...edit(result),assignment:null}]}),{status:409});
});

test('late placement conflict and double seating roll back the full transaction',()=>{
  const plan=readFloor(owner,3);
  const first={...edit(plan),assignment:3};
  const other=edit(plan,'402');
  for(const second of [{...other,x:first.x,y:first.y},{...other,assignment:3}]) {
    assert.throws(()=>saveFloor(owner,{...change(plan),edits:[first,second]}));
    assert.deepEqual(readFloor(owner,3),plan);
  }
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target='3'").get()?.n,0);
});

test('no-fit, wrong zone, stale booking, invalid note and cross-show requests leave the venue unchanged',()=>{
  const plan=readFloor(owner,4);
  const command=change(plan);
  for(const failed of [
    {...edit(plan,'200'),assignment:4},{...edit(plan),assignment:5},{...edit(readFloor(owner,5)),assignment:4},
    {...edit(plan),x:445,y:445},{...edit(plan),r:900},{...edit(plan),note:'!'.repeat(1001)},
  ]) assert.throws(()=>saveFloor(owner,{...command,edits:[failed]}));
  assert.deepEqual(readFloor(owner,4),plan);
  const assign={...edit(plan),assignment:4};
  store.exec("UPDATE bookings SET guests=18 WHERE id=4");
  assert.throws(()=>saveFloor(owner,{...command,edits:[assign]}),{status:409});
  store.exec("UPDATE bookings SET guests=2,status='cancelled' WHERE id=4");
  assert.throws(()=>saveFloor(owner,{...command,edits:[assign]}),{status:409});
});

test('unsupported inventory stays inspectable with its original code. Existing claims never offer a second slot',()=>{
  const plan=readFloor(owner,5);
  const extra=stock.run(5,'611','golden-circle',4).lastInsertRowid;
  store.prepare("UPDATE tables SET booking_id=5,status='booked' WHERE id=?").run(extra);
  const held=readFloor(owner,5);
  assert.equal(held.inventory[0]?.code,'611');
  assert.equal(held.parties[0].eligible,false);
  assert.throws(()=>saveFloor(owner,{...change(plan),edits:[{...edit(plan),assignment:5}]}),{status:409});
});

test('a real isolated guest checkout can be assigned once and reopened in Admin without changing money, tickets or sales',()=>{
  const draft:GuestDraft = {
    kind:'booking',showId:6,venue:'johannesburg',zone:'golden-circle',guests:3,first:'Pat',last:'Guest',
    email:'pat@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',
    requests:'', meals:{}, consent:true, ageVersion:ageRestrictionPolicy.version
  };
  const order=placeGuest('guest',draft,randomUUID(),reviewGuest(draft).version,true);
  const before=lookup(order.ref)!;
  const availability=performanceById(6);
  assert.equal(before.tables.length,0);
  const plan=readFloor(owner,6);
  const party=plan.parties.find(b=>b.ref===order.ref)!;
  const unit=plan.units.find(t=>seatFits(t,party))!;
  assert.ok(unit);
  saveFloor(owner,{...change(plan),edits:[{...editOf(unit),assignment:party.id}]});
  const after=lookup(order.ref)!;
  assert.equal(after.tables.length,1);
  assert.equal(after.tables[0].code,unit.code);
  assert.deepEqual({...after,tables:[]},before);
  assert.deepEqual(performanceById(6),availability);
});

test('new claims stop when active commitments exceed operational capacity or source stock becomes merged',()=>{
  const plan=readFloor(owner,5);
  create.run(70,'B70',5,3,'golden-circle');
  create.run(71,'B71',5,500,'golden-circle');
  const assign={...edit(plan),assignment:70};
  assert.throws(()=>saveFloor(owner,{...change(plan),edits:[assign]}),{status:409});
  store.exec('UPDATE bookings SET archived=1 WHERE id=71');
  store.prepare("UPDATE tables SET parent_id=? WHERE id=?").run(edit(plan,'402').id,assign.id);
  assert.throws(()=>saveFloor(owner,{...change(plan),edits:[assign]}),{status:409});
});
