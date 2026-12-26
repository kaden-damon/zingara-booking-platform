import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { physicalTableDefinitions } from '@/lib/physicalTables';
import { defaultVenueSettings } from '@/lib/zingaraDemo';
import { ageRestrictionPolicy } from '@/lib/ageRestrictionPolicy';
import { placeGuest, reviewGuest } from '../lib/guest';
import type { GuestDraft } from '../lib/guest-types';
import { bookingActivity, lookup } from '../lib/register';
import { performanceById, shows } from '../lib/availability';
import { db } from '../lib/db';
import { layouts,previewLayout,saveLayout } from '../lib/floor-layouts';
import { readFloor, saveFloor,commitFloorInTransaction,readFloorInTransaction } from '../lib/floor-store';
import { editOf, placementError, seatFits, type Command, type LayoutCommand, type Plan } from '../lib/floor-model';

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
for (const id of [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18]) {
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

function assigned(show:number) {
  const plan=readFloor(owner,show);
  return saveFloor(owner,{...change(plan),edits:[{...edit(plan),assignment:show}]});
}
function transfer(plan:Plan,target?:string):Command {
  const source=edit(plan);
  return {...change(plan),edits:[
    {...source,assignment:null,release:plan.show},
    ...(target?[{...edit(plan,target),assignment:plan.show}]:[]),
  ]};
}

test('whole booking moves under one lock and timeline event, then returns to queue without changing receipts or tickets',()=>{
  for(const show of [8,9]) {
    const ref='B'+show;
    store.prepare("INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,110000,1000,'paid')").run(show);
    store.prepare("INSERT INTO tickets(booking_id,status) VALUES(?,'valid'),(?,'valid')").run(show,show);
    const before=lookup(ref)!;
    const availability=performanceById(show);
    const plan=assigned(show);
    const move=transfer(plan,'402');
    move.edits.reverse();
    const moved=saveFloor(owner,move);
    assert.deepEqual(saveFloor(owner,move),moved);
    assert.deepEqual(readFloor(owner,show),moved);
    assert.equal(edit(moved,'401').assignment,null);
    assert.equal(edit(moved,'402').assignment,show);
    assert.equal(moved.parties[0].source,edit(moved,'402').id);
    assert.equal(lookup(ref)?.tables[0]?.code,'402');
    assert.throws(()=>saveFloor(owner,transfer(plan)),{status:409});
    const command={...change(moved),edits:[{...edit(moved,'402'),assignment:null,release:show}]};
    const released=saveFloor(owner,command);
    assert.deepEqual(released,saveFloor(owner,command));
    assert.equal(readFloor(owner,show).parties[0].eligible,true);
    assert.deepEqual(lookup(ref),before);
    assert.deepEqual(performanceById(show),availability);
    const events=bookingActivity(owner,ref)!.activity;
    assert.deepEqual(events.map(e=>[e.actor,e.tableCode,e.fromCode,e.released]),[
      [owner.id,'402',null,1],[owner.id,'402','401',null],[owner.id,'401',null,null]
    ]);
  }
});

test('wrong zone, occupied target, duplicate target, interrupted grant and late placement failure preserve the original assignment',()=>{
  const plan=assigned(10);
  const move=transfer(plan,'402');
  const invalidGeometry=transfer(plan,'402');
  invalidGeometry.edits[1].x=0;
  for(const candidate of [
    transfer(plan,'800'),invalidGeometry,
    {...move,edits:[...move.edits,{...edit(plan,'403'),assignment:10}]},
    {...move,edits:[move.edits[1]]},
    {...move,edits:[{...move.edits[0],release:9}]},
  ])assert.throws(()=>saveFloor(owner,candidate));
  assert.throws(()=>saveFloor(reviewer,move),{status:403});
  let checks=0;
  assert.throws(()=>saveFloor(owner,move,()=>{if(++checks>1)throw Error('Access expired')}),/Access expired/);
  assert.equal(checks,2);
  assert.deepEqual(readFloor(owner,10),plan);
  assert.equal(bookingActivity(owner,'B10')!.activity.length,1);
  create.run(190,'B190',10,2,'golden-circle');
  store.prepare("UPDATE tables SET booking_id=190,status='booked' WHERE id=?").run(edit(plan,'402').id);
  assert.throws(()=>saveFloor(owner,move),{status:409});
  assert.deepEqual(lookup('B10')!.tables.map(t=>t.code),['401']);
  assert.deepEqual(lookup('B190')!.tables.map(t=>t.code),['402']);
});

test('legacy, multi-claim, stale, checked-in and multi-zone arrangements cannot be partially released',()=>{
  const stale=readFloor(owner,11);
  store.prepare("UPDATE tables SET booking_id=11,status='booked' WHERE id=?").run(edit(stale).id);
  assert.throws(()=>saveFloor(owner,transfer(stale)),{status:409});
  const plan=assigned(12);
  const release=transfer(plan);
  store.exec("UPDATE bookings SET status='checked_in' WHERE id=12");
  assert.throws(()=>saveFloor(owner,release),{status:409});
  store.prepare("UPDATE bookings SET status='confirmed',entitlements=? WHERE id=12").run(
    JSON.stringify([{zoneId:'golden-circle',pax:1},{zoneId:'middle-ring',pax:1}]));
  assert.throws(()=>saveFloor(owner,release),{status:409});
  store.exec("UPDATE bookings SET entitlements='[]' WHERE id=12");
  store.prepare("UPDATE tables SET booking_id=12,status='booked' WHERE id=?").run(edit(plan,'402').id);
  assert.throws(()=>saveFloor(owner,release),{status:409});
  assert.equal(lookup('B12')!.tables.length,2);
});

function createLayout(plan:Plan,name:string):LayoutCommand{
  return {action:'create',key:randomUUID(),show:plan.show,revision:plan.revision,name};
}

test('layouts retain positions only, matching code and zone to target IDs and leaving claims, notes and seats alone',()=>{
  const original=readFloor(owner,13);
  const changed=change(original);
  changed.edits[0].r=37;
  const from=saveFloor(owner,changed);
  const command=createLayout(from,'Aisle access');
  const layout=saveLayout(owner,command);
  assert.deepEqual(saveLayout(owner,command),layout);
  assert.deepEqual(layouts(owner,13).filter(l=>l.id===layout.id),[layout]);
  assert.equal(layouts(owner,14).some(l=>l.id===layout.id),false);
  assert.throws(()=>previewLayout(owner,14,layout),{status:409});
  assert.throws(()=>saveLayout(owner,createLayout(from,' AISLE ACCESS ')),{status:409});
  const raw=store.prepare('SELECT geometry FROM floor_layouts WHERE id=?').get(layout.id)!;
  for(const entry of JSON.parse(String(raw.geometry)))assert.deepEqual(Object.keys(entry).sort(),['code','r','x','y','zone']);
  const to=assigned(15);
  const old=lookup('B15');
  const preview=previewLayout(owner,15,layout);
  assert.equal(preview.places.length,74);
  assert.deepEqual(preview.unmatched,[]);
  const pos=preview.places.find(t=>t.id===edit(to).id)!;
  assert.notEqual(pos.id,edit(from).id);
  assert.equal(pos.r,37);
  const saved=saveFloor(owner,{...change(to),layout,edits:[{...edit(to),...pos}]});
  assert.deepEqual(edit(saved),{...edit(to),r:37});
  assert.equal(edit(saved).note,'');
  assert.deepEqual(lookup('B15'),old);
  assert.deepEqual(readFloor(owner,13),from);
  const ref=previewLayout(owner,15,{id:'reference',revision:1});
  assert.equal(ref.places.find(t=>t.id===pos.id)?.r,edit(original).r);
});

test('versioned templates duplicate independently, detect stale edits and never overwrite immutable history',()=>{
  const plan=readFloor(owner,16);
  const first=saveLayout(owner,createLayout(plan,'Front row'));
  const copied=saveLayout(owner,{...createLayout(plan,'Spare'),action:'duplicate',source:first});
  const rename:LayoutCommand={...createLayout(plan,'Accessible'),action:'rename',source:first};
  const renamed=saveLayout(owner,rename);
  assert.equal(renamed.revision,2);
  assert.equal(renamed.id,first.id);
  assert.deepEqual(saveLayout(owner,rename),renamed);
  assert.throws(()=>saveLayout(owner,{...rename,key:randomUUID()}),{status:409});
  assert.throws(()=>saveLayout(owner,{...rename,name:'Missed'}),{status:409});
  assert.throws(()=>saveFloor(owner,{...change(plan),layout:first}),{status:409});
  const rotated=change(plan);
  rotated.edits[0].r=85;
  const saved=saveFloor(owner,rotated);
  assert.throws(()=>saveLayout(owner,createLayout(plan,'Stale')), {status:409});
  const update:LayoutCommand={...createLayout(saved,renamed.name),action:'update',source:renamed};
  const current=saveLayout(owner,update);
  assert.equal(current.revision,3);
  assert.equal(previewLayout(owner,16,current).places.find(t=>t.id===edit(saved).id)?.r,85);
  assert.equal(previewLayout(owner,16,copied).places.find(t=>t.id===edit(saved).id)?.r,edit(plan).r);
  assert.throws(()=>previewLayout(owner,16,renamed),{status:409});
  assert.throws(()=>saveLayout(owner,rename),{status:409});
  assert.equal(store.prepare('SELECT count(*) n FROM floor_layouts WHERE id=?').get(first.id)?.n,3);
  assert.throws(()=>store.prepare("UPDATE floor_layouts SET name='x' WHERE id=?").run(first.id),/cannot be changed/);
  assert.throws(()=>store.prepare("DELETE FROM floor_layouts WHERE id=?").run(first.id),/cannot be deleted/);
});

test('layout access checks precede reads and commit, reject ambiguous targets and expose unmatched stock',()=>{
  const plan=readFloor(owner,17);
  const command=createLayout(plan,'Second layout');
  assert.throws(()=>layouts(reviewer,17),{status:403});
  assert.throws(()=>saveLayout(reviewer,command),{status:403});
  let passes=0;
  assert.throws(()=>saveLayout(owner,command,()=>{if(++passes===2)throw Error('Denied')}),/Denied/);
  assert.equal(layouts(owner,17).some(l=>l.name===command.name),false);
  const saved=saveLayout(owner,command);
  assert.throws(()=>previewLayout(reviewer,17,saved),{status:403});
  assert.throws(()=>saveLayout(owner,{...createLayout(plan,'Altered'),action:'rename',source:{id:'reference',revision:1}}));
  store.prepare("UPDATE tables SET code='unknown' WHERE id=?").run(edit(plan).id);
  const partial=previewLayout(owner,17,saved);
  assert.equal(partial.places.length,73);
  assert.ok(partial.unmatched.includes('Golden Circle 401'));
  assert.ok(partial.unmatched.includes('unknown'));
  assert.throws(()=>saveLayout(owner,{...createLayout(plan,saved.name),action:'update',source:saved}),{status:409});
  stock.run(17,'402','golden-circle',4);
  assert.throws(()=>previewLayout(owner,17,saved),{status:409});
});

test('internal blackout permits use of existing tables only, with no public sales or implicit buyout override',()=>{
  const set=store.prepare('UPDATE shows SET status=?,buyout=? WHERE id=18');
  set.run('blackout',0);
  const before=performanceById(18);
  assert.ok(!before?.bookable);
  const assignedPlan=assigned(18);
  assert.deepEqual(performanceById(18),before);
  const release=transfer(assignedPlan);
  for(const [status,buyout] of [['archived',0],['venue_closure',0],['special_event',0],['blackout',1]] as const){
    set.run(status,buyout);
    assert.throws(()=>saveFloor(owner,release));
    assert.equal(lookup('B18')!.tables[0].code,'401');
  }
  set.run('blackout',0);
  assert.throws(()=>readFloorInTransaction(owner,18));
  assert.throws(()=>commitFloorInTransaction(owner,release));
  store.exec('BEGIN IMMEDIATE');
  try{
    assert.throws(()=>readFloorInTransaction(reviewer,18),{status:403});
    assert.throws(()=>commitFloorInTransaction(reviewer,release),{status:403});
    assert.equal(readFloorInTransaction(owner,18).revision,assignedPlan.revision);
    commitFloorInTransaction(owner,release);
    assert.equal(lookup('B18')!.tables.length,0);
  }finally{store.exec('ROLLBACK');}
  assert.deepEqual(readFloor(owner,18),assignedPlan);
});
