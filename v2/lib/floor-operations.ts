import {createHash} from 'node:crypto';
import {normalizeTemporaryTableCustomPrice} from '@/lib/temporaryTablePricing';
import {comparePhysicalTableCodes,physicalTableDefinitions} from '@/lib/physicalTables';
import {atomic,audit,db} from './db';
import type {Actor,Zone} from './common';
import {editOf,mergeSource,type FloorAction,type FloorOperation,type Plan,type Unit} from './floor-model';
import {commitFloorInTransaction,FloorError,installFloor,readFloorInTransaction,requireFloorAccess} from './floor-store';
import {planReview} from './floor-planning';

function checkCode(show:number,code:string,id?:number){
  if(physicalTableDefinitions.some(t=>t.code===code) || db().prepare(
    'SELECT 1 FROM tables WHERE show_id=? AND trim(code)=? COLLATE NOCASE AND id<>?').get(show,code,id??-1))
    throw new FloorError('That table number already exists or is reserved for a physical table.',409);
}

function createUnit(show:number,zone:Zone,code:string,capacity:number,members:number[]){
  checkCode(show,code);
  const id=Number(db().prepare(`INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override,scope)
    VALUES(?,?,?,?,'available',0,1,1,'operational')`).run(show,code,zone,capacity).lastInsertRowid);
  db().prepare('INSERT INTO floor_operational_units(table_id,kind,members) VALUES(?,?,?)')
    .run(id,members.length?'merged':'temporary',JSON.stringify(members));
  return id;
}

function temporary(plan:Plan,data:Extract<FloorAction,{action:'temporary'}>){
  const {show}=plan;
  const area=plan.areas.find(a=>a.zone===data.zone);
  const code=typeof data.code==='string'?data.code.trim():'';
  if(!area || !/^[A-Z0-9](?:[A-Z0-9 -]{0,38}[A-Z0-9])?$/i.test(code) || code.startsWith('Unmapped ') ||
     !Number.isSafeInteger(data.capacity) || data.capacity<0 || data.capacity>2147483647 ||
     typeof data.disabled!=='boolean' || typeof data.note!=='string' || data.note.length>500)
    throw new FloorError('Check the zone, table name, seats and notes.');
  const previous=plan.units.find(t=>t.id===data.id);
  if(data.id!==undefined && (!previous || previous.kind!=='temporary' || previous.zone!==data.zone ||
      previous.assignment || previous.locked || !['available','disabled'].includes(previous.status)))
    throw new FloorError('Choose an unclaimed temporary table in the same zone.',409);
  if(!previous && !data.capacity)throw new FloorError('Enter a positive capacity for the new table.');
  if(data.price!==null && (typeof data.price!=='number' || !Number.isFinite(data.price) || data.price<=0))
    throw new FloorError('Enter a positive Rand price or leave it blank.');
  const amount=normalizeTemporaryTableCustomPrice(data.price);
  const price=amount===null?null:Math.round(amount*100);
  if(price!==null && (!Number.isSafeInteger(price) || price<1))throw new FloorError('Enter a price of at least one cent.');
  const disabled=data.disabled || !data.capacity;
  const lost=(previous?.status==='available'?previous.capacity:0)-(disabled?0:data.capacity);
  if(lost>0 && area.base+area.temporary-lost<area.active)
    throw new FloorError('This would leave too few seats for current commitments.',409);
  const id=previous?.id??createUnit(show,data.zone,code,data.capacity,[]);
  if(previous)checkCode(show,code,id);
  const changed=db().prepare(`UPDATE tables SET code=?,capacity=?,configured=?,status=?,custom_price=?
    WHERE id=? AND show_id=? AND booking_id IS NULL AND parent_id IS NULL AND status IN ('available','disabled')
    AND physical=0 AND override=1 AND scope='operational'`)
    .run(code,data.capacity||null,data.capacity?1:0,disabled?'disabled':'available',price,id,show);
  if(!changed.changes)throw new FloorError('This table has changed. Refresh and review.',409);
  db().prepare(`INSERT INTO floor_positions(table_id,x,y,r,note) VALUES(?,0,0,0,?)
    ON CONFLICT(table_id) DO UPDATE SET note=excluded.note`).run(id,data.note.trim());
  return [id];
}

function merge(plan:Plan,data:Extract<FloorAction,{action:'merge'|'unmerge'}>){
  const {show,units}=plan;
  const parent=units.find(t=>t.id===data.parent);
  if(data.parent!==undefined && (!parent || parent.kind!=='merged' || !parent.members?.length ||
      parent.locked || parent.assignment || parent.status!=='available'))
    throw new FloorError('Choose a valid unclaimed merged table.',409);
  const store=db();
  if(data.action==='unmerge'){
    if(!parent?.members)throw new FloorError('Choose an existing merged unit.');
    const restored=store.prepare(`UPDATE tables SET parent_id=NULL,status='available'
      WHERE parent_id=? AND show_id=? AND physical=1 AND booking_id IS NULL AND status='disabled'`).run(parent.id,show);
    if(restored.changes!==parent.members.length)throw new FloorError('Review the merged members.',409);
    // Retain the ID and note for immutable activity references. Retire the alias
    // so that a later merge can use the same member codes without reusing IDs.
    store.prepare("UPDATE tables SET code=?,status='disabled',scope='retired',override=0 WHERE id=?")
      .run('Retired #'+parent.id,parent.id);
    store.prepare('UPDATE floor_operational_units SET retired=1 WHERE table_id=?').run(parent.id);
    return [parent.id,...parent.members];
  }
  const {members}=data;
  if(!Array.isArray(members)||members.length<(parent?1:2)||members.length>units.length||
     new Set(members).size!==members.length||!members.every(Number.isSafeInteger))
    throw new FloorError('Select distinct physical tables.');
  const added=units.filter(t=>members.includes(t.id));
  const zone=parent?.zone??added[0]?.zone;
  if(added.length!==members.length || !plan.areas.some(a=>a.zone===zone) ||
     added.some(t=>t.zone!==zone || !mergeSource(t)))
    throw new FloorError('Only available physical tables in one zone may be merged.',409);
  const all=[...added,...units.filter(t=>parent?.members?.includes(t.id))].sort((a,b)=>comparePhysicalTableCodes(a.code,b.code));
  const ids=all.map(t=>t.id);
  const code=all.map(t=>t.code).join('+');
  const capacity=all.reduce((n,t)=>n+t.capacity,0);
  const id=parent?.id??createUnit(show,zone,code,capacity,ids);
  if(parent){
    checkCode(show,code,id);
    store.prepare('UPDATE tables SET code=?,capacity=? WHERE id=?').run(code,capacity,id);
    store.prepare('UPDATE floor_operational_units SET members=? WHERE table_id=?').run(JSON.stringify(ids),id);
  }
  for(const t of added){
    const changed=store.prepare(`UPDATE tables SET parent_id=?,status='disabled' WHERE id=? AND show_id=? AND physical=1
      AND parent_id IS NULL AND booking_id IS NULL AND status='available'`).run(id,t.id,show);
    if(!changed.changes)throw new FloorError('One of these tables has changed.',409);
  }
  return [id,...ids];
}

function capacity(plan:Plan,data:Extract<FloorAction,{action:'capacity'}>){
  const review=planReview(plan);
  const selected=review.zones.find(a=>a.zone===data.zone);
  const proposed=selected?.proposals.flatMap(b=>b.extra)??[];
  if(!selected || review.snapshot!==data.snapshot || !data.confirm || selected.insufficient || !proposed.length ||
     JSON.stringify(proposed)!==JSON.stringify(data.capacities))throw new FloorError('Review the latest capacity proposal first.',409);
  const rows=db().prepare('SELECT code,zone FROM tables WHERE show_id=?').all(plan.show);
  const reserved=new Set([...physicalTableDefinitions.map(t=>t.code),...rows.map(r=>String(r.code).trim())]);
  let next=0;
  for(const row of rows)if(row.zone===data.zone && /^\d+$/.test(String(row.code)))next=Math.max(next,Number(row.code));
  return proposed.map(seats=>{
    do {
      if(!Number.isSafeInteger(++next))throw new FloorError('Check the zone table numbers.',409);
    } while(reserved.has(String(next)));
    return createUnit(plan.show,data.zone,String(next),seats,[]);
  });
}

function summary(units:Unit[],ids:number[]){
  return units.filter(t=>ids.includes(t.id)).map(t=>({id:t.id,code:t.code,zone:t.zone,status:t.status,
    seats:t.capacity,parent:t.parent,members:t.members,price:t.price,hasNote:!!t.note}));
}

export function manageFloor(staff:Actor,data:FloorOperation,check?:()=>void):Plan{
  const {show,revision,key,action}=data;
  if(!Number.isSafeInteger(show) || !Number.isSafeInteger(revision) || typeof key!=='string' || !/^[a-f0-9-]{36}$/i.test(key))
    throw new FloorError('Check the selected performance and revision.');
  requireFloorAccess(staff,show);
  installFloor();
  return atomic(()=>{
    const store=db();
    const plan=readFloorInTransaction(staff,show);
    if(!plan.editable)throw new FloorError('Review the performance before changing operational tables.',409);
    if((action==='allocate'||action==='capacity')&&!plan.canSeat)throw new FloorError('Booking and table management access is required.',403);
    const digest=createHash('sha256').update(JSON.stringify([staff.id,data])).digest('hex');
    const replay=store.prepare('SELECT digest,revision FROM floor_changes WHERE key=?').get(key);
    if(replay?.digest===digest && replay.revision===plan.revision)return plan;
    if(replay||plan.revision!==revision)throw new FloorError('The floor changed. Refresh and review before saving.',409);
    let ids:number[];
    switch(action){
      case 'temporary':ids=temporary(plan,data);break;
      case 'merge':
      case 'unmerge':ids=merge(plan,data);break;
      case 'capacity':ids=capacity(plan,data);break;
      case 'allocate':{
        const review=planReview(plan);
        if(review.snapshot!==data.snapshot || !review.assignments.length)
          throw new FloorError('Review the latest seating proposals first.',409);
        const edits=review.assignments.map(a=>({...editOf(plan.units.find(t=>t.id===a.table)!),assignment:a.party}));
        return commitFloorInTransaction(staff,{show,revision,key,edits},{digest,snapshot:review.snapshot});
      }
      default:throw new FloorError('Choose a supported floor operation.');
    }
    store.prepare('INSERT INTO floor_changes(key,show_id,revision,actor,digest) VALUES(?,?,?,?,?)')
      .run(key,show,revision+1,staff.id,digest);
    const latest=readFloorInTransaction(staff,show);
    const affected=ids.filter(id=>action!=='unmerge'||id!==data.parent);
    if(affected.some(id=>!latest.units.some(t=>t.id===id)))
      throw new FloorError('The resulting operational inventory is incomplete.',409);
    audit(staff.id,'floor.'+action,String(show),{revision:revision+1,before:summary(plan.units,ids),
      after:summary(latest.units,ids),reviewedPlan:action==='capacity'?data.snapshot:undefined});
    return latest;
  },check);
}
