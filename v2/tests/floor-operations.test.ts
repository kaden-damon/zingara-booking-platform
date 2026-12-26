import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {installAuth} from '../lib/auth-store';
import {performanceById} from '../lib/availability';
import {atomic,db} from '../lib/db';
import {editOf,seatFits,type FloorAction,type Plan} from '../lib/floor-model';
import {manageFloor} from '../lib/floor-operations';
import {floorReview} from '../lib/floor-planning';
import {moveOwnPartyInTransaction,readFloor,saveFloor} from '../lib/floor-store';
import {layouts,previewLayout,saveLayout} from '../lib/floor-layouts';
import {placeGuest,reviewGuest} from '../lib/guest';
import {changeStaff} from '../lib/staff';
import type {GuestDraft} from '../lib/guest-types';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
config.operationalSettings.publicBookings.johannesburg={...config.operationalSettings.publicBookings.johannesburg,enabled:true,opensAt:null};
store.prepare("INSERT INTO environment VALUES('zingara-2-local','now',?)").run(JSON.stringify(config));
store.exec("INSERT INTO customers(id,name) VALUES(1,'Guest')");
const owner={id:'owner',role:'owner',name:'Owner'} as const;
const guest={id:'guest',role:'reviewer',name:'Guest'} as const;
const zone='golden-circle' as const;
function fixture(id:number,venue='cape-town'){
  store.prepare("INSERT INTO shows VALUES(?,?,'2099-01-01','17:00','active',0,'{}','{}','{}')").run(id,venue);
}
function stock(show:number,code:string,seats:number,area:string=zone){
  return Number(store.prepare(`INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override)
    VALUES(?,?,?,?,'available',1,1,0)`).run(show,code,area,seats).lastInsertRowid);
}
function create(show:number,guests:number,area:string=zone){
  return Number(store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance)
    VALUES(?,?,1,'online',?,'confirmed','deposit_paid',?,900000,100000,800000)`).run(randomUUID(),show,guests,area).lastInsertRowid);
}
const temp={action:'temporary',code:'Bar 9',zone,capacity:4,price:1100.15,disabled:false,note:'Near stage'} as const;
const get=(id:number)=>readFloor(owner,id);
const request=(plan:Plan,action:FloorAction)=>({...action,show:plan.show,revision:plan.revision,key:randomUUID()});
const run=(plan:Plan,action:FloorAction)=>manageFloor(owner,request(plan,action));
const seat=(plan:Plan,id:number,assignment:number)=>saveFloor(owner,{show:plan.show,revision:plan.revision,key:randomUUID(),
  edits:[{...editOf(plan.units.find(t=>t.id===id)!),assignment}]});

test('temporary price, notes, block, zero seats and recovery retain identity and never change public sales or existing charges',()=>{
  fixture(1);const booking=create(1,4);
  const baseline=performanceById(1);
  const request1=request(get(1),temp);
  const plan=manageFloor(owner,request1);
  assert.deepEqual(manageFloor(owner,request1),plan);
  const {id,price,note}=plan.units[0];
  assert.equal(price,110015);
  assert.equal(note,'Near stage');
  assert.deepEqual(performanceById(1),baseline);
  assert.equal(plan.areas.find(a=>a.zone===zone)?.temporary,4);
  assert.throws(()=>run(plan,{...temp,code:'bar 9'}),{status:409});
  assert.throws(()=>run(plan,{...temp,code:'401'}),{status:409});
  for(const action of [{...temp,price:-10},{...temp,capacity:0},{...temp,code:'Wrong+'},{...temp,price:0.001}])
    assert.throws(()=>run(plan,action),{status:400});
  const taken=seat(plan,id,booking);
  assert.throws(()=>run(taken,{...temp,id,disabled:true}),{status:409});
  assert.throws(()=>run(taken,{...temp,id,capacity:2}),{status:409});
  const clear=saveFloor(owner,{show:1,key:randomUUID(),revision:taken.revision,
    edits:[{...editOf(taken.units[0]),release:booking,assignment:null}]});
  const blocked=run(clear,{...temp,id,capacity:0});
  assert.equal(blocked.units[0].status,'disabled');
  assert.equal(blocked.areas.find(a=>a.zone===zone)?.temporary,0);
  assert.throws(()=>seat(blocked,id,booking),{status:409});
  const recovered=run(blocked,{...temp,id,price:null,code:'Bar 12'});
  assert.equal(recovered.units[0].id,id);
  assert.equal(recovered.units[0].price,null);
  assert.equal(recovered.units[0].status,'available');
  assert.equal(store.prepare('SELECT total FROM bookings WHERE id=?').get(booking)?.total,900000);
  assert.equal(get(1).units[0].code,'Bar 12');
  create(1,119);
  assert.throws(()=>run(recovered,{...temp,id,disabled:true}),{status:409});
  assert.equal(get(1).revision,recovered.revision);
});

test('flat merge, extend and restore keep physical chairs, notes, fit minima and original layout identities',()=>{
  fixture(2);fixture(3);
  const a=stock(2,'401',6),b=stock(2,'403',4),c=stock(2,'402',6),other=stock(2,'200',4,'middle-ring');
  const foreign=stock(3,'402',6);
  const party=create(2,9);
  const plan=get(2);
  for(const members of [[a,a],[b,other],[a,foreign],[a],[a,b,c,c]])assert.throws(()=>run(plan,{action:'merge',members}));
  const noted=saveFloor(owner,{show:2,key:randomUUID(),revision:0,edits:[{...editOf(plan.units.find(t=>t.id===a)!),note:'Keep'}]});
  let checks=0;
  assert.throws(()=>manageFloor(owner,request(noted,{action:'merge',members:[a,b]}),()=>{
    if(++checks===2)throw Error('revoked');
  }),/revoked/);
  assert.deepEqual(get(2),noted);
  const merged=run(noted,{action:'merge',members:[b,a]});
  const parent=merged.units.find(t=>t.kind==='merged')!;
  assert.equal(parent.code,'401+403');
  assert.equal(parent.max,10);
  assert.equal(parent.min,4);
  assert.equal(seatFits(parent,{...merged.parties[0],guests:3}),false);
  assert.equal(merged.areas.find(t=>t.zone===zone)?.temporary,0);
  assert.throws(()=>run(merged,{action:'merge',members:[a,c]}),{status:409});
  assert.throws(()=>run(merged,{action:'merge',members:[parent.id,c]}),{status:409});
  assert.throws(()=>seat(merged,a,party),{status:409});
  const held=seat(merged,parent.id,party);
  assert.throws(()=>run(held,{action:'unmerge',parent:parent.id}),{status:409});
  assert.throws(()=>run(held,{action:'merge',parent:parent.id,members:[c]}),{status:409});
  const clear=saveFloor(owner,{show:2,key:randomUUID(),revision:held.revision,
    edits:[{...editOf(parent),release:party,assignment:null}]});
  const extended=run(clear,{action:'merge',parent:parent.id,members:[c]});
  const combined=extended.units.find(t=>t.id===parent.id)!;
  assert.equal(combined.code,'401+402+403');
  assert.equal(combined.max,16);
  assert.equal(combined.min,6);
  const layout=saveLayout(owner,{action:'create',name:'Gallery',revision:extended.revision,show:2,key:randomUUID()});
  const preview=previewLayout(owner,2,layout);
  assert.equal(preview.places.length,4);
  assert.deepEqual(preview.unmatched,[combined.code]);
  const restored=run(extended,{action:'unmerge',parent:parent.id});
  assert.deepEqual(restored.units,noted.units);
  const again=run(restored,{action:'merge',members:[a,b]});
  assert.notEqual(again.units.find(t=>t.kind==='merged')!.id,parent.id);
  assert.deepEqual(store.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('malformed or incomplete parent evidence is quarantined, never counted as extra seats',()=>{
  fixture(4);
  const a=stock(4,'401',6),b=stock(4,'402',6);
  const plan=run(get(4),{action:'merge',members:[a,b]});
  const parent=plan.units.find(t=>t.kind==='merged')!;
  store.prepare('UPDATE tables SET capacity=8 WHERE id=?').run(parent.id);
  const damaged=get(4);
  assert.equal(damaged.units.some(t=>t.kind),false);
  assert.equal(damaged.inventory[0].code,parent.code);
  assert.equal(damaged.areas.find(a=>a.zone===zone)?.temporary,0);
  assert.throws(()=>run(damaged,{action:'unmerge',parent:parent.id}),{status:409});
});

test('the shared planner seats whole confirmed parties on existing merged, temporary and booth units only, preserving holds',()=>{
  fixture(5);
  const a=stock(5,'401',6),b=stock(5,'402',6);
  stock(5,'1',6,'royal-booths');
  const protectedTable=stock(5,'403',4);
  const split=stock(5,'404',8);
  const booked=create(5,6);
  store.prepare("UPDATE tables SET booking_id=?,status='booked' WHERE id IN (?,?)").run(booked,protectedTable,split);
  const large=create(5,11),small=create(5,2),booth=create(5,8,'royal-booths');
  create(5,14);
  const plan=run(run(get(5),{action:'merge',members:[a,b]}),temp);
  const review=floorReview(owner,5);
  assert.equal(review.assignments.length,3);
  assert.equal(review.unresolved.length,1);
  const command=request(plan,{action:'allocate',snapshot:review.snapshot});
  const changed=create(5,1);
  assert.throws(()=>manageFloor(owner,command),{status:409});
  store.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(changed);
  const updated=request(plan,{action:'allocate',snapshot:floorReview(owner,5).snapshot});
  const saved=manageFloor(owner,updated);
  assert.deepEqual(manageFloor(owner,updated),saved);
  assert.equal(saved.units.find(t=>t.kind==='merged')?.assignment,large);
  assert.equal(saved.units.find(t=>t.kind==='temporary')?.assignment,small);
  assert.equal(saved.units.find(t=>t.code==='1')?.assignment,booth);
  assert.equal(saved.units.filter(t=>t.locked===booked).length,2);
  assert.equal(saved.parties.filter(p=>p.eligible).length,1);
  assert.equal(saved.units.length,plan.units.length);
  assert.throws(()=>run(plan,{action:'allocate',snapshot:review.snapshot}),{status:409});
});

test('show-wide capacity plan binds the exact current demand and proposed chairs and never assigns a guest',()=>{
  fixture(6);create(6,5);create(6,2);create(6,22);
  const plan=get(6);
  const review=floorReview(owner,6);
  const selected=review.zones.find(z=>z.zone===zone)!;
  const capacities=selected.proposals.flatMap(p=>p.extra);
  assert.deepEqual(capacities,[6,2]);
  const action={action:'capacity',confirm:true,zone,capacities,snapshot:review.snapshot} as const;
  assert.throws(()=>run(plan,{...action,capacities:[6,3]}),{status:409});
  assert.throws(()=>run(plan,{...action,confirm:'yes'} as unknown as FloorAction),{status:409});
  const baseline=performanceById(6);
  const submitted=request(plan,action);
  const saved=manageFloor(owner,submitted);
  assert.equal(saved.units.length,2);
  assert.deepEqual(manageFloor(owner,submitted),saved);
  assert.equal(saved.units.every(t=>t.kind==='temporary' && !t.assignment),true);
  assert.equal(saved.parties.filter(p=>p.eligible).length,3);
  assert.deepEqual(performanceById(6),baseline);
  assert.throws(()=>run(saved,action),{status:409});
});

test('venue grants constrain both layout and operational writes and separate parties from ordinary table operations',()=>{
  fixture(7);fixture(8,'johannesburg');const a=stock(7,'401',6);const party=create(7,4);
  installAuth(store);
  store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('staff','Staff','reviewer','test','test','test')");
  const staff={...guest,id:'staff'};
  const grant=(role:string,revision:number)=>changeStaff({user:owner,check(){},checkFresh(){}},
    {target:'staff',role,version:1,venues:['cape-town'],revision});
  grant('floor-manager',0);
  const plan=readFloor(staff,7);
  assert.equal(plan.canSeat,false);
  assert.equal(plan.parties.length,0);
  for(const attempt of [()=>readFloor(staff,8),()=>layouts(staff,8),()=>floorReview(staff,7),
    ()=>manageFloor(staff,request(get(8),temp)),()=>saveFloor(staff,{show:7,revision:0,key:randomUUID(),
      edits:[{...editOf(plan.units[0]),assignment:party}]})])assert.throws(attempt,{status:403});
  const saved=manageFloor(staff,request(plan,temp));
  assert.equal(saved.units.length,2);
  grant('venue-manager',1);
  assert.equal(readFloor(staff,7).parties.length,1);
  assert.equal(floorReview(staff,7).assignments.length,1);
  assert.throws(()=>readFloor(staff,8),{status:403});
  grant('box-office',2);
  assert.throws(()=>readFloor(staff,7),{status:403});
  assert.equal(get(7).units.find(t=>t.id===a)?.assignment,null);
});

test('guest transfer or cancellation releases only the actor’s exact native booking, with full rollback and no floor read grant',()=>{
  for(const id of [9,10,11]){fixture(id,'johannesburg');stock(id,'401',6);}
  const draft:GuestDraft={kind:'booking',showId:9,venue:'johannesburg',zone,guests:3,first:'Pat',last:'Example',
    email:'pat@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',
    requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const {ref}=placeGuest(guest.id,draft,randomUUID(),reviewGuest(draft).version,true);
  const plan=get(9);
  const taken=seat(plan,plan.units[0].id,plan.parties[0].id);
  const relocate=(show:number)=>()=>{store.prepare('UPDATE bookings SET show_id=? WHERE ref=?').run(show,ref);};
  assert.throws(()=>readFloor(guest,9),{status:403});
  assert.throws(()=>atomic(()=>moveOwnPartyInTransaction({...guest,id:'other'},ref,10,relocate(10))),{status:404});
  assert.throws(()=>atomic(()=>moveOwnPartyInTransaction(guest,ref,10,relocate(11))),{status:409});
  create(11,130);
  assert.throws(()=>atomic(()=>moveOwnPartyInTransaction(guest,ref,11,relocate(11))),{status:409});
  assert.deepEqual(get(9),taken);
  assert.deepEqual(atomic(()=>moveOwnPartyInTransaction(guest,ref,10,relocate(10))),{table:'401'});
  assert.equal(get(9).units[0].assignment,null);
  assert.equal(get(10).units[0].assignment,plan.parties[0].id);
  assert.equal(store.prepare("SELECT actor FROM events WHERE action='floor.saved' ORDER BY id DESC LIMIT 1").get()?.actor,guest.id);
  atomic(()=>moveOwnPartyInTransaction(owner,ref,null,()=>{store.prepare("UPDATE bookings SET status='cancelled' WHERE ref=?").run(ref);}));
  assert.equal(get(10).units[0].assignment,null);
});
