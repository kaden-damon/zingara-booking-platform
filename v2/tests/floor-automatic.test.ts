import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {adminIpUndertaking} from '@/lib/adminIpUndertaking';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {installAuth} from '../lib/auth-store';
import {performanceById} from '../lib/availability';
import {saveComp} from '../lib/comp-booking';
import {compDesk,compShow} from '../lib/comp-desk';
import {atomic,db} from '../lib/db';
import {automaticReminderState,automaticStatus,controlAssignment,placeConfirmedPartyInTransaction,processAssignmentBatch} from '../lib/floor-automatic';
import {manageFloor} from '../lib/floor-operations';
import {readFloor} from '../lib/floor-store';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {acceptTerms,changeStaff} from '../lib/staff';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)
  Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
installAuth(store);
store.exec(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor)
    VALUES ('owner','Owner','owner','local','unused','paired'),('staff','Staff','reviewer','local','unused','paired');
  INSERT INTO customers VALUES(1,'Fictional',NULL);`);
const owner={id:'owner',name:'Owner',role:'owner'} as const;
const access={user:owner,check(){},checkFresh(){}};
const staff={...access,user:{id:'staff',name:'Staff',role:'reviewer'} as const};
const terms={accepted:true,version:adminIpUndertaking.version};
acceptTerms(access,terms);
function fixture(show:number,venue='cape-town'){
  store.prepare("INSERT INTO shows VALUES(?,?,'2099-10-14','19:00','active',0,?,'{}','{}')")
    .run(show,venue,JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1250}}));
}
function stock(show:number,code:string,capacity:number){
  return Number(store.prepare(`INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override)
    VALUES(?,?,'golden-circle',?,'available',1,1,0)`).run(show,code,capacity).lastInsertRowid);
}
function order(showId:number,guests=3){
  const draft:GuestDraft={kind:'booking',showId,venue:'cape-town',guests,zone:'golden-circle',first:'River',last:'Vale',
    email:'fiction@example.invalid',phone:'+27 82 123 4567',company:'',requests:'',attending:'',callback:false,meals:{},
    consent:true,ageVersion:ageRestrictionPolicy.version};
  return placeGuest('guest',draft,randomUUID(),reviewGuest(draft).version,true);
}
function booking(show:number,guests=3,zone='golden-circle',imported=0){
  return Number(store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,imported)
    VALUES(?,?,1,'online',?,'confirmed','deposit_paid',?,20000,10000,10000,?)`)
    .run(randomUUID(),show,guests,zone,imported).lastInsertRowid);
}
const status=(show:number)=>automaticStatus(access,show);
const request=(show:number,action:string,extra={})=>({show,action,key:randomUUID(),version:status(show).version,...extra});
const change=(show:number,action:string,extra={})=>controlAssignment(access,request(show,action,extra)).status;
const defaults={enabled:true,days:10,threshold:70,reason:'Isolated venue verification'};
const resume={reason:'Reviewed the waiting queue'};
const plan=(show:number)=>readFloor(owner,show);
const unit=(show:number,code:string)=>plan(show).units.find(t=>t.code===code)!;
const id=(ref:string)=>Number(store.prepare('SELECT id FROM bookings WHERE ref=?').get(ref)?.id);

test('two-scope defaults, protected settings and limits are dormant until authorised and versioned',()=>{
  fixture(1);fixture(2,'johannesburg');stock(1,'401',6);stock(1,'403',4);stock(2,'401',6);
  assert.equal(status(1).global,false);assert.equal(status(1).threshold,70);assert.equal(status(1).baseline,415);
  assert.throws(()=>change(1,'enable'),{status:409});
  assert.throws(()=>automaticStatus(staff,1),{status:403});
  const grant=(role:string,revision:number)=>changeStaff(access,{target:'staff',version:1,revision,role,venues:['cape-town']});
  grant('floor-manager',0);
  assert.throws(()=>automaticStatus(staff,1),{status:403});
  grant('venue-manager',1);
  acceptTerms(staff,terms);
  assert.equal(automaticStatus(staff,1).canConfigure,false);
  assert.throws(()=>automaticStatus(staff,2),{status:403});
  assert.throws(()=>controlAssignment(staff,request(1,'venue',defaults)),{status:403});
  for(const patch of [{threshold:49.99},{threshold:100.01},{days:0},{days:61},{enabled:1},{reason:''}])
    assert.throws(()=>change(1,'venue',{...defaults,...patch}),{status:400});
  const first=request(1,'venue',defaults),stale=request(1,'venue',defaults);
  let checks=0;
  assert.throws(()=>controlAssignment({...access,checkFresh(){if(++checks===2)throw Error('revoked');}},first),/revoked/);
  assert.equal(status(1).global,false);
  assert.equal(controlAssignment(access,first).status.global,true);
  assert.ok(controlAssignment(access,first).replay);
  assert.throws(()=>controlAssignment(access,{...first,days:8}),{status:409});
  assert.throws(()=>controlAssignment(access,stale),{status:409});
  assert.equal(status(2).global,false);
  const prior=order(1);
  assert.equal(status(1).waiting,1);
  const enable=request(1,'enable');
  assert.equal(controlAssignment(staff,enable).status.active,true);
  assert.equal(status(1).waiting,1);
  const next=order(1);
  assert.equal(unit(1,'403').assignment,id(next.ref));
  assert.equal(unit(1,'401').assignment,null);
  assert.equal(plan(1).parties.find(p=>p.ref===prior.ref)?.eligible,true);
  assert.equal(store.prepare("SELECT actor FROM events WHERE action='floor.saved' AND target='1'").get()?.actor,'staff');
  const before=plan(1);
  atomic(()=>placeConfirmedPartyInTransaction(id(next.ref)));
  assert.deepEqual(plan(1),before);
  grant('floor-manager',2);
  assert.equal(status(1).active,false);
  order(1);
  assert.equal(unit(1,'401').assignment,null);
  grant('venue-manager',3);
  assert.equal(status(1).active,false,'regrant cannot revive an old approval');
});

test('checkout survives late claim failure, pause does not affect sales, and a reviewed resume reconciles once',()=>{
  fixture(3);stock(3,'401',6);stock(3,'402',6);
  change(3,'enable');
  store.exec(`CREATE TRIGGER reject_auto BEFORE INSERT ON floor_positions WHEN NEW.assignment IS NOT NULL
    BEGIN SELECT RAISE(ABORT,'late floor failure'); END`);
  const {ref,tickets}=order(3);
  store.exec('DROP TRIGGER reject_auto');
  assert.equal(tickets.length,3);
  assert.equal(store.prepare('SELECT amount FROM receipts WHERE booking_id=?').get(id(ref))?.amount,165000);
  assert.equal(plan(3).revision,0);
  assert.equal(unit(3,'401').assignment,null);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target='3' AND action='floor.assignment-failed'").get()?.n,1);
  const before=performanceById(3);
  const paused=change(3,'pause');
  assert.equal(paused.state,'manual_paused');
  assert.deepEqual(performanceById(3),before);
  order(3);
  assert.equal(status(3).waiting,2);
  assert.throws(()=>change(3,'resume'),{status:400});
  const body=request(3,'resume',resume);
  const control=controlAssignment(access,body);
  const job=control.status.job!.id;
  assert.equal(control.status.override,true);
  assert.equal(processAssignmentBatch(3,job),false);
  assert.equal(status(3).job?.assigned,2);
  assert.equal(status(3).job?.status,'completed');
  assert.equal(status(3).waiting,0);
  const saved=plan(3);
  assert.equal(processAssignmentBatch(3,job),false);
  assert.equal(controlAssignment(access,body).status.job?.id,job);
  assert.deepEqual(plan(3),saved);
  assert.equal(change(3,'threshold',{threshold:60}).override,false);
});

test('crossing the approved 415-seat denominator pauses before placement and protects imported claims',()=>{
  fixture(4);stock(4,'401',6);stock(4,'402',6);
  const held=booking(4,5,'golden-circle',1);
  store.prepare("UPDATE tables SET booking_id=?,status='booked' WHERE show_id=4 AND code='402'").run(held);
  booking(4,138,'royal-booths',1);booking(4,125,'middle-ring',1);booking(4,20,'royal-balcony',1);
  assert.equal(change(4,'enable').active,true);
  assert.equal(status(4).guests,288);
  const {ref}=order(4);
  const paused=status(4);
  assert.equal(paused.guests,291);
  assert.equal(paused.percent,70.12);
  assert.equal(paused.state,'threshold_paused');
  const reminder=automaticReminderState(4);
  assert.equal(reminder.state,'threshold_paused');
  assert.equal(reminder.global,true);
  assert.equal(store.prepare("SELECT json_extract(data,'$.remainingTicketCapacity') remaining FROM events WHERE id=?")
    .get(reminder.revision)?.remaining,124);
  assert.equal(unit(4,'401').assignment,null);
  assert.equal(unit(4,'402').locked,held);
  const job=change(4,'resume',resume).job!;
  processAssignmentBatch(4,job.id);
  assert.equal(status(4).job?.skipped,3);
  assert.equal(status(4).job?.assigned,1);
  assert.equal(unit(4,'401').assignment,id(ref));
  assert.equal(unit(4,'402').locked,held);
  assert.equal(change(4,'threshold',{threshold:50}).state,'threshold_paused');
});

test('bounded queue failure, restart, ineligible changes and a later pause preserve completed batches',()=>{
  fixture(5);stock(5,'401',6);stock(5,'402',6);stock(5,'403',4);
  for(let i=0;i<51;i++)booking(5,2);
  change(5,'enable');change(5,'pause');
  const job=change(5,'resume',resume).job!;
  assert.equal(job.total,51);
  store.exec(`CREATE TRIGGER reject_progress BEFORE INSERT ON events WHEN NEW.action='floor.assignment-progress'
    AND json_extract(NEW.data,'$.processed')>0 BEGIN SELECT RAISE(ABORT,'late progress failure'); END`);
  assert.equal(processAssignmentBatch(5,job.id),false);
  store.exec('DROP TRIGGER reject_progress');
  assert.equal(status(5).job?.status,'failed');
  assert.equal(status(5).job?.processed,0);
  assert.equal(plan(5).revision,0);
  assert.equal(status(5).waiting,51);
  change(5,'continue');
  assert.equal(processAssignmentBatch(5,job.id),true);
  assert.equal(status(5).job?.processed,25);
  assert.equal(status(5).job?.assigned,3);
  assert.equal(status(5).job?.manual,22);
  const saved=plan(5);
  change(5,'pause');
  assert.equal(processAssignmentBatch(5,job.id),false);
  assert.deepEqual(plan(5),saved);
});

test('automatic placement honours parent minima, valid temporary stock, blocked rows and single-unit no-fit',()=>{
  fixture(6);
  const members=[stock(6,'401',6),stock(6,'402',6)];
  stock(6,'403',3);
  const merged=manageFloor(owner,{show:6,action:'merge',members,revision:0,key:randomUUID()});
  const temporary=manageFloor(owner,{show:6,action:'temporary',code:'Event 4',zone:'golden-circle',
    note:'Keep',capacity:3,price:1800,disabled:false,key:randomUUID(),revision:merged.revision});
  manageFloor(owner,{show:6,action:'temporary',code:'Blocked 6',zone:'golden-circle',
    note:'Blocked',capacity:3,price:1700,disabled:true,key:randomUUID(),revision:temporary.revision});
  assert.equal(change(6,'enable').available,2);
  const three=order(6);
  assert.equal(unit(6,'Event 4').assignment,id(three.ref));
  assert.equal(three.total,375000);
  const more=order(6);
  assert.equal(plan(6).parties.find(b=>b.ref===more.ref)?.eligible,true);
  assert.equal(unit(6,'403').assignment,null,'capacity differs from the approved physical maximum');
  const party=order(6,9);
  assert.equal(unit(6,'401+402').assignment,id(party.ref));
  assert.equal(unit(6,'401').assignment,null);
  assert.equal(unit(6,'402').assignment,null);
  assert.equal(unit(6,'Blocked 6').assignment,null);
  assert.equal(status(6).waiting,1);
});

test('automatic COMP uses current immutable proof, and cancellation releases its only claim without creating cash',()=>{
  fixture(7);stock(7,'401',6);
  change(7,'enable');
  const {ref}=saveComp(access,{action:'create',show:7,request:randomUUID(),version:compShow(owner,7).version,category:'media',
    guests:3,zone:'golden-circle',first:'Nova',last:'Guest',email:'media@example.invalid',phone:'',
    consent:true,ageVersion:ageRestrictionPolicy.version});
  const {selected,bookings}=compDesk(owner,7);
  assert.equal(bookings![0].assigned,true);
  assert.equal(unit(7,'401').assignment,id(ref));
  assert.equal(store.prepare('SELECT count(*) n FROM receipts WHERE booking_id=?').get(id(ref))?.n,0);
  saveComp(access,{action:'cancel',show:7,request:randomUUID(),version:selected!.version,ref,revision:bookings![0].revision});
  assert.equal(unit(7,'401').assignment,null);
});

test('a physical booth follows the venue minimum while its six chairs accept up to eight without splitting',()=>{
  const zone='royal-booths';
  for(const [show,guests] of [[8,5],[9,6],[10,8],[11,9],[12,5]]){
    fixture(show);
    if(show===12)store.exec(`UPDATE environment SET settings=json_set(settings,
      '$.bookingLimits."cape-town"."royal-booths"',json('{"minGuests":5,"maxGuests":8}'))`);
    store.prepare("UPDATE tables SET zone=? WHERE id=?").run(zone,stock(show,'1',6));
    change(show,'enable');
    const party=booking(show,guests,zone);
    atomic(()=>placeConfirmedPartyInTransaction(party));
    const table=unit(show,'1');
    assert.equal(table.capacity,6);
    assert.equal(table.min,show===12?5:6);
    assert.equal(table.assignment,[8,11].includes(show)?null:party);
  }
});
