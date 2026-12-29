import {createHash} from 'node:crypto';
import {normalizeTemporaryTableCustomPrice} from '@/lib/temporaryTablePricing';
import {comparePhysicalTableCodes,physicalTableDefinitions} from '@/lib/physicalTables';
import {atomic,audit,db} from './db';
import type {Actor,Zone} from './common';
import {editOf,mergeSource,placementError,type FloorAction,type FloorOperation,type Plan,type Unit} from './floor-model';
import {canConfigureFloor,commitFloorInTransaction,commitSeatsInTransaction,commitSetInTransaction,FloorError,floorVenue,installFloor,readFloorInTransaction,requireFloorAccess} from './floor-store';
import {assertBookingEditor,type requiredHolder} from './booking-locks';
import {changeContractTables,verifyContractChange} from './floor-contract';
import {moveZone} from './floor-zone';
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
  if(!selected || review.snapshot!==data.snapshot || data.confirm!==true || selected.insufficient || !proposed.length ||
     Object.keys(data).some(k=>!['action','key','show','revision','zone','capacities','snapshot','confirm'].includes(k))||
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

function configure(staff:Actor,plan:Plan,data:Extract<FloorOperation,{action:'configure'|'adopt'}>){
  const store=db(),unit=plan.units.find(t=>t.id===data.id),current=unit?.configuration;
  if(!unit||!current||current.snapshot!==data.snapshot||unit.kind||unit.parent||unit.locked||unit.assignment)
    throw new FloorError('Review the current table configuration before saving.',409);
  const allowed=['action','show','revision','key','id','snapshot','confirm',
    ...(data.action==='configure'?['state','capacity','publish']:['version'])];
  if(data.confirm!==true||Object.keys(data).some(k=>!allowed.includes(k))||
     data.action==='configure'&&typeof data.publish!=='boolean')
    throw new FloorError('Confirm the inventory change.');
  const venue=floorVenue(plan.show);
  const adoption=data.action==='adopt';
  const template=current.template;
  if(adoption&&(!template||template.version!==data.version))
    throw new FloorError('The venue configuration changed. Review it again.',409);
  const capacity=adoption?template!.capacity:data.capacity;
  // A later version can never make a show-specific hidden or disabled
  // table available. Only the direct control may restore it.
  const state=adoption?current.state==='hidden'||template!.state==='hidden'?'hidden':
    current.state==='disabled'?'disabled':template!.state:data.state;
  const publish=!adoption&&data.publish;
  if(!Number.isSafeInteger(capacity)||capacity!==0&&(capacity<current.minimum||capacity>current.maximum)||
    !['available','disabled','hidden'].includes(state)||capacity===0&&state==='available')
    throw new FloorError('Use the physical limits or block the table with zero seats.');
  if(capacity===unit.capacity&&current.state===state&&(!publish||template?.capacity===capacity&&template.state===state))
    throw new FloorError('This table already uses the selected configuration.',409);
  const demand=plan.areas.find(a=>a.zone===unit.zone)!;
  const represented=plan.units.filter(t=>t.zone===unit.zone&&!t.parent&&t.max>0&&['available','booked'].includes(t.status));
  const previous=represented.includes(unit)?unit.capacity:0;
  const loss=previous-(state==='available'?capacity:0);
  if(loss>0&&represented.reduce((n,t)=>n+t.capacity,0)-loss<demand.active)
    throw new FloorError('This would leave too few configured chairs for current commitments.',409);
  if(unit.shape&&capacity!==unit.capacity){
    const problem=placementError({...unit,capacity},plan.units);
    if(problem)throw new FloorError(problem,409);
  }
  const changed=store.prepare(`UPDATE tables AS target SET capacity=?,configured=?,status=?
      WHERE id=? AND show_id=? AND zone=? AND code=? AND physical=1 AND override=0
      AND booking_id IS NULL AND parent_id IS NULL AND status IN ('available','disabled')
      AND NOT EXISTS (SELECT 1 FROM tables WHERE parent_id=target.id)
      AND NOT EXISTS (SELECT 1 FROM floor_seats WHERE table_id=target.id)
      AND NOT EXISTS (SELECT 1 FROM floor_positions WHERE table_id=target.id AND assignment IS NOT NULL)`)
    .run(capacity||null,capacity?1:0,state==='available'?'available':'disabled',unit.id,plan.show,unit.zone,unit.code);
  if(changed.changes!==1)throw new FloorError('Check this table’s claims before changing inventory.',409);
  store.prepare(`INSERT INTO floor_configurations(show_id,revision,table_id,venue,zone,code,capacity,state,published,adopted,actor)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(plan.show,plan.revision+1,unit.id,venue,unit.zone,unit.code,capacity,state,
      Number(publish),adoption?template!.version:null,staff.id);
  return [unit.id];
}

function summary(units:Unit[],ids:number[]){
  return units.filter(t=>ids.includes(t.id)).map(t=>({id:t.id,code:t.code,zone:t.zone,status:t.status,
    seats:t.capacity,parent:t.parent,members:t.members,price:t.price,hasNote:!!t.note,
    configuration:t.configuration?.version,template:t.configuration?.template?.version,state:t.configuration?.state}));
}

function seatNote(staff:Actor,plan:Plan,data:Extract<FloorOperation,{action:'seat-note'}>,digest:string,
  replay:boolean,holder?:ReturnType<typeof requiredHolder>){
  const {show,revision,key,party:id,guest,table,slot,version}=data;
  if(!plan.canSeat)throw new FloorError('Booking and table management access is required.',403);
  if(typeof data.note!=='string'||data.note.length>1000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(data.note)||
    Object.keys(data).some(k=>!['action','party','show','revision','key','guest','table','slot','version','note'].includes(k)))
    throw new FloorError('Check the seat note and selected chair.');
  const p=plan.parties.find(row=>row.id===id),note=data.note.trim(),previous=p?.chairNotes?.[guest]??'';
  if(!p?.seating?.seats.some(s=>s.table===table&&s.guest===guest&&s.slot===slot))
    throw new FloorError('Review the saved chair assignment.',409);
  assertBookingEditor(staff,p.ref,id,holder);
  if(replay&&note===previous)return plan;
  if(replay||!p.seating||p.seating.version!==version||previous===note)
    throw new FloorError('Check this guest and the latest saved note.',409);
  const store=db();
  if(note)store.prepare(`INSERT INTO floor_seat_notes(booking_id,guest,note) VALUES(?,?,?)
    ON CONFLICT(booking_id,guest) DO UPDATE SET note=excluded.note`).run(id,guest,note);
  else store.prepare('DELETE FROM floor_seat_notes WHERE booking_id=? AND guest=?').run(id,guest);
  store.prepare('INSERT INTO floor_changes(key,show_id,revision,actor,digest) VALUES(?,?,?,?,?)')
    .run(key,show,revision+1,staff.id,digest);
  audit(staff.id,'floor.seat-note',String(show),{revision:revision+1,booking:id,guest,table,slot,
    previous:!!previous,current:!!note});
  const latest=readFloorInTransaction(staff,show);
  const saved=latest.parties.find(row=>row.id===id);
  if(!saved?.seating||(saved.chairNotes?.[guest]??'')!==note)throw new FloorError('Review this seat note again.',409);
  assertBookingEditor(staff,p.ref,p.id,holder);
  return latest;
}

export function manageFloor(staff:Actor,data:FloorOperation,check?:()=>void,holder?:ReturnType<typeof requiredHolder>):Plan{
  const {show,revision,key,action}=data;
  if(!Number.isSafeInteger(show) || !Number.isSafeInteger(revision) || typeof key!=='string' || !/^[a-f0-9-]{36}$/i.test(key))
    throw new FloorError('Check the selected show and revision.');
  requireFloorAccess(staff,show);
  installFloor();
  return atomic(()=>{
    if((action==='configure'||action==='adopt')&&!canConfigureFloor(staff,floorVenue(show)))
      throw new FloorError('Physical table configuration requires an authorised profile.',403);
    const store=db();
    const plan=readFloorInTransaction(staff,show);
    const zoneChange=action==='zone-tables'||action==='release-zone';
    if('reviewedPlan' in data&&(!holder||!plan.canSeat))throw new FloorError('Open this booking to review seating.',403);
    if(!plan.editable&&!zoneChange)throw new FloorError('Review the show before changing operational tables.',409);
    if((action==='allocate'||action==='capacity')&&!plan.canSeat)throw new FloorError('Booking and table management access is required.',403);
    const digest=createHash('sha256').update(JSON.stringify([staff.id,data])).digest('hex');
    const replay=store.prepare('SELECT digest,revision FROM floor_changes WHERE key=?').get(key);
    if(replay?.digest===digest && replay.revision===plan.revision){
      if(action==='table-set'||action==='release-set')return commitSetInTransaction(staff,plan,data,digest,true,holder);
      if(action==='move-zone')return moveZone(staff,plan,data,digest,true,holder);
      if(zoneChange)changeContractTables(staff,plan,data,true,holder);
      if(action==='seat-note')return seatNote(staff,plan,data,digest,true,holder);
      return action==='seats'?commitSeatsInTransaction(staff,plan,data,digest,true,holder):plan;
    }
    if(replay||plan.revision!==revision)throw new FloorError('The floor changed. Refresh and review before saving.',409);
    if('reviewedPlan' in data){
      // The shortage report is a list of choices, never a reservation. Re-run
      // it under the write lock before committing one reviewed guest group.
      const review=planReview(plan);
      const zone=action==='zone-tables'?data.zone:plan.parties.find(p=>p.id===data.party)?.zone;
      const offer=review.zones.find(z=>z.zone===zone)?.proposals.find(p=>p.party===data.party);
      if((action!=='zone-tables'&&action!=='table-set')||review.snapshot!==data.reviewedPlan||
        !Array.isArray(data.sources)||data.sources.length||!Array.isArray(data.tables)||data.tables.length!==1||
        !offer?.choices.includes(data.tables[0]))throw new FloorError('Review the latest available tables before assigning.',409);
    }
    let ids:number[];
    switch(action){
      case 'table-set':
      case 'release-set':return commitSetInTransaction(staff,plan,data,digest,false,holder);
      case 'move-zone':return moveZone(staff,plan,data,digest,false,holder);
      case 'zone-tables':
      case 'release-zone':ids=changeContractTables(staff,plan,data,false,holder);break;
      case 'configure':
      case 'adopt':ids=configure(staff,plan,data);break;
      case 'seats':return commitSeatsInTransaction(staff,plan,data,digest,false,holder);
      case 'seat-note':return seatNote(staff,plan,data,digest,false,holder);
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
    if(zoneChange){verifyContractChange(latest,data);return latest;}
    const affected=ids.filter(id=>action!=='unmerge'||id!==data.parent);
    if(affected.some(id=>!latest.units.some(t=>t.id===id)))
      throw new FloorError('The resulting operational inventory is incomplete.',409);
    audit(staff.id,'floor.'+action,String(show),{revision:revision+1,before:summary(plan.units,ids),
      after:summary(latest.units,ids),reviewedPlan:action==='capacity'?data.snapshot:undefined});
    return latest;
  },check);
}
