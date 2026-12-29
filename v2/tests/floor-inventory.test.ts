import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {physicalTableDefinitions} from '@/lib/physicalTables';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {performanceById} from '../lib/availability';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {readFloor,saveFloor} from '../lib/floor-store';
import {manageFloor} from '../lib/floor-operations';
import {previewLayout,saveLayout} from '../lib/floor-layouts';
import {editOf,placementError,type Plan,type InventorySetting} from '../lib/floor-model';
import {chairLocations,closestChair,type Shape} from '../lib/floor-geometry';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','now',?)").run(JSON.stringify(config));
installAuth(store);
store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('agent','Agent','reviewer','test','test','test')");
const owner={id:'owner',role:'owner',name:'Owner'} as const;
const agent={id:'agent',role:'reviewer',name:'Agent'} as const;
changeStaff({user:owner,check(){},checkFresh(){}},{target:agent.id,role:'venue-manager',version:1,venues:['cape-town'],revision:0});
const read=(show:number)=>readFloor(owner,show);
const stock=(plan:Plan,code='402')=>plan.units.find(t=>t.code===code)!;
const fixture=(show:number,venue='cape-town')=>{
  store.prepare("INSERT INTO shows VALUES(?,?,'2099-01-01','19:30','active',0,'{}','{}','{}')").run(show,venue);
  const add=store.prepare("INSERT INTO tables(show_id,zone,code,capacity,configured,physical,override,status) VALUES(?,?,?,?,1,1,0,'available')");
  for(const t of physicalTableDefinitions)add.run(show,t.zoneId,t.code,t.defaultCapacity);
  return read(show);
};
const common=(plan:Plan)=>({key:randomUUID(),revision:plan.revision,show:plan.show});
const control=(plan:Plan,code='402')=>({...common(plan),id:stock(plan,code).id,snapshot:stock(plan,code).configuration!.snapshot,confirm:true as const});
const change=(plan:Plan,capacity:number,state:InventorySetting['state']='available',publish=false)=>({
  action:'configure' as const,...control(plan),capacity,state,publish});
const adopt=(plan:Plan)=>({action:'adopt' as const,...control(plan),version:stock(plan).configuration!.template!.version});

test('per-show inventory is owner-only, versioned and reversible, with no renumbering, silent propagation or public seat changes',()=>{
  const original=fixture(1),other=fixture(2),foreign=fixture(3,'johannesburg');
  const id=stock(original).id;
  const availability=[1,2,3].map(i=>performanceById(i));
  const save=change(original,4,'available',true);
  assert.equal(stock(readFloor(agent,1)).configuration,undefined);
  assert.throws(()=>manageFloor(agent,save),{status:403});
  assert.throws(()=>manageFloor({...agent,role:'owner'},save),{status:403});
  for(const capacity of [0,1,7,6.5,-1])assert.throws(()=>manageFloor(owner,{...save,capacity}),{status:400});
  assert.throws(()=>manageFloor(owner,{...save,confirm:false as never}),{status:400});
  let pass=0;
  assert.throws(()=>manageFloor(owner,save,()=>{if(++pass===2)throw Error('expired')}),/expired/);
  assert.deepEqual(read(1),original);
  assert.equal(store.prepare('SELECT count(*) n FROM floor_configurations').get()?.n,0);
  const published=manageFloor(owner,save);
  assert.equal(stock(published).capacity,4);
  assert.deepEqual(manageFloor(owner,save),published);
  const pending=read(2);
  assert.equal(stock(pending).capacity,stock(other).capacity);
  assert.equal(stock(pending).configuration?.template?.version,stock(published).configuration?.version);
  assert.deepEqual(read(3),foreign);
  assert.throws(()=>manageFloor(owner,change(other,3)),{status:409});
  const blocked=manageFloor(owner,change(pending,0,'disabled'));
  assert.equal(stock(blocked).capacity,0);
  assert.equal(stock(blocked).max,0);
  const adopted=manageFloor(owner,adopt(blocked));
  assert.equal(stock(adopted).id,stock(other).id);
  assert.equal(stock(adopted).capacity,4);
  assert.equal(stock(adopted).status,'disabled');
  const revision=adopt(adopted);
  const latest=manageFloor(owner,change(published,3,'available',true));
  assert.throws(()=>manageFloor(owner,revision),{status:409});
  const hidden=manageFloor(owner,change(latest,0,'hidden'));
  assert.equal(stock(hidden).hidden,true);
  const recovered=manageFloor(owner,change(hidden,6));
  assert.equal(stock(recovered).id,id);
  assert.equal(stock(recovered).status,'available');
  assert.equal(stock(recovered).capacity,6);
  assert.throws(()=>store.exec("UPDATE floor_configurations SET state='hidden'"),/cannot be changed/);
  assert.throws(()=>store.exec("DELETE FROM floor_configurations"),/cannot be deleted/);
  assert.deepEqual([1,2,3].map(i=>performanceById(i)),availability);
  const local=manageFloor(owner,change(foreign,0,'hidden',true));
  assert.equal(stock(local).hidden,true);
  assert.equal(stock(read(1)).configuration?.template?.version,stock(latest).configuration?.version);
  assert.deepEqual(performanceById(3),availability[2]);
});

test('unknown, duplicated, merged or occupied stock cannot be silently altered, nor can a late booking lose seats',()=>{
  const plan=fixture(4);
  store.exec("INSERT INTO customers VALUES(1,'Test',NULL)");
  const booking=Number(store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance)
    VALUES('ZNG-TEST01',4,1,'online',120,'confirmed','fully_paid','golden-circle',10000,10000,0)`).run().lastInsertRowid);
  assert.throws(()=>manageFloor(owner,change(plan,0,'hidden')),{status:409});
  store.prepare("UPDATE tables SET booking_id=?,status='booked' WHERE id=?").run(booking,stock(plan).id);
  assert.equal(stock(read(4)).configuration,undefined);
  assert.throws(()=>manageFloor(owner,change(plan,4)),{status:409});
  const next=fixture(5);
  const merged=manageFloor(owner,{...common(next),action:'merge',members:[stock(next).id,stock(next,'401').id]});
  assert.equal(stock(merged).configuration,undefined);
  const duplicate=fixture(6);
  store.exec("INSERT INTO tables(show_id,zone,code,capacity,status,physical,configured,override) VALUES(6,'golden-circle','402',6,'available',1,1,0)");
  assert.throws(()=>manageFloor(owner,change(duplicate,3)),{status:409});
  assert.equal(read(6).units.some(t=>t.code==='402'&&t.configuration),false);
});

test('shape, dimensions and rotated chairs persist across layout adoption and undo without changing table identities or booking limits',()=>{
  const from=fixture(7),to=fixture(8);
  const t=stock(from),shape:Shape={kind:'rectangular',width:46,height:27};
  const send=(plan:Plan,geometry:Shape|null)=>saveFloor(owner,{...common(plan),edits:[{...editOf(stock(plan)),shape:geometry}]});
  assert.throws(()=>send(from,{kind:'round',width:40,height:30}),{status:400});
  assert.throws(()=>send(from,{kind:'round',width:90,height:90}),{status:400});
  const saved=send(from,shape);
  assert.deepEqual(stock(read(7)).shape,shape);
  assert.equal(stock(saved).max,t.max);
  assert.deepEqual(chairLocations(stock(saved)).map(s=>s.slot),[1,2,3,4,5,6]);
  const turn={...stock(saved),r:90};
  const chair=chairLocations(turn)[4];
  assert.equal(closestChair([turn],turn.x-chair.y+1,turn.y+chair.x)?.slot,5);
  assert.equal(closestChair([turn],turn.x,turn.y),undefined);
  assert.equal(closestChair([],turn.x-chair.y,turn.y+chair.x),undefined);
  assert.throws(()=>send(from,null),{status:409});
  const layout=saveLayout(owner,{...common(saved),name:'Dining',action:'create'});
  const preview=previewLayout(owner,8,layout);
  const target=stock(to);
  const result=saveFloor(owner,{...common(to),layout,edits:[{...editOf(target),...preview.places.find(p=>p.id===target.id)!}]});
  assert.equal(stock(result).id,target.id);
  assert.deepEqual(stock(result).shape,shape);
  const reference=previewLayout(owner,8,{id:'reference',revision:1});
  assert.equal(reference.places.find(p=>p.id===target.id)?.shape,null);
  assert.equal(stock(send(result,null)).shape,undefined);
  const left={...t,shape:{...shape,width:84,height:24},x:445,y:235,r:0};
  const right={...t,id:t.id+1,x:510,y:235,code:'Other'};
  assert.match(placementError(left,[left,right]),/Other/);
  assert.equal(placementError({...left,r:90},[left,right]),'');
  assert.match(placementError({...left,y:211,r:90},[left]),/zone/);
});

test('the second approved editor requires a current profile binding, table scope and active grant even on replay',async()=>{
  const {bookingOperationalStaffIds}=await import('@/lib/bookingOperationalAuthority');
  fixture(9);
  store.prepare('INSERT INTO staff_profile_bindings VALUES(?,?,1,1,1)').run(agent.id,bookingOperationalStaffIds[1]);
  assert.equal(stock(readFloor(agent,9)).configuration,undefined);
  store.prepare('UPDATE staff_profile_bindings SET profile=?').run(bookingOperationalStaffIds[0]);
  const input=change(readFloor(agent,9),4);
  assert.equal(stock(manageFloor(agent,input)).capacity,4);
  store.exec('UPDATE staff_profile_bindings SET grant_revision=2');
  assert.throws(()=>manageFloor(agent,input),{status:403});
  assert.equal(stock(readFloor(agent,9)).configuration,undefined);
});

test('historic GC400 stays off the configured plan and is never relabelled MR400 or GC406',()=>{
  fixture(10);
  store.exec("UPDATE tables SET zone='golden-circle' WHERE code='400' AND show_id=10");
  const plan=read(10);
  assert.ok(!plan.units.some(t=>t.code==='400'));
  assert.ok(plan.inventory.some(t=>t.code==='400'&&t.zone==='golden-circle'));
  assert.equal(stock(plan,'406').zone,'golden-circle');
});

test('complete GC400–405 uses the six lower positions without inheriting MR400 or adjacent capacity',()=>{
  const plan=fixture(11);
  const mr=stock(plan,'400'),gc=stock(plan,'401');
  store.exec("DELETE FROM tables WHERE show_id=11 AND code='406'; UPDATE tables SET zone='golden-circle' WHERE code='400' AND show_id=11");
  const current=read(11),first=stock(current,'400');
  assert.equal(first.id,mr.id);
  assert.equal(first.max,0);
  assert.equal(first.configuration,undefined);
  assert.equal(first.zone,'golden-circle');
  assert.deepEqual([first.x,first.y],[gc.x,gc.y]);
  const reference=previewLayout(owner,11,{id:'reference',revision:1});
  for(let code=400;code<=405;code++){
    const mapped=reference.places.find(p=>p.id===stock(current,String(code)).id)!;
    const original=stock(plan,String(code+1));
    assert.deepEqual([mapped.x,mapped.y,mapped.r],[original.x,original.y,original.r]);
  }
});
