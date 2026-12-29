import {expectInput} from './access';
import {assertBookingEditor,type requiredHolder} from './booking-locks';
import type {Actor} from './common';
import {audit,db} from './db';
import {tableSetProblem,type FloorOperation,type Party,type Plan} from './floor-model';
import {operationalProfile,staffShow} from './staff';
import {hasBookingOperationalAuthority} from '@/lib/bookingOperationalAuthority';

const stale='Review the complete table assignment in Floor Studio.';
const same=(a:number[],b:number[])=>a.length===b.length&&a.every((id,index)=>id===b[index]);
export type SetCommand=Extract<FloorOperation,{action:'table-set'|'release-set'}>;
type Evidence={sources:number[];revision:number;valid:boolean};

// Multiple booking_id links alone never establish that a party was deliberately
// assigned a set. Require the saved revision, matching audit and every live unit.
export function readSetEvidence(show:number,booking?:number){
  const store=db(),sets=new Map<number,Evidence>();
  const rows=store.prepare(`SELECT c.*,t.show_id performance,t.booking_id owner,t.zone area,t.code current_code,
      t.status,t.parent_id,t.configured,t.capacity,p.assignment,b.zone agreement,b.show_id booking_show,
      EXISTS(SELECT 1 FROM floor_seats WHERE table_id=t.id OR booking_id=b.id) seats,
      EXISTS(SELECT 1 FROM floor_contract_claims WHERE table_id=t.id OR booking_id=b.id) contract
    FROM floor_table_claims c JOIN bookings b ON b.id=c.booking_id JOIN tables t ON t.id=c.table_id
    LEFT JOIN floor_positions p ON p.table_id=t.id
    WHERE ${booking===undefined?'c.show_id=? OR c.booking_id IN (SELECT id FROM bookings WHERE show_id=?)':'c.booking_id=?'}
    ORDER BY c.table_id`)
    .all(...(booking===undefined?[show,show]:[booking]));
  if(!rows.length)return sets;
  for(const r of rows){
    const id=Number(r.booking_id);
    const set=sets.get(id)??{sources:[] as number[],revision:Number(r.revision),valid:true};
    if(r.revision!==set.revision||r.owner!==id||r.performance!==show||r.show_id!==show||r.booking_show!==show||
      r.assignment!==null||r.parent_id!==null||!r.configured||Number(r.capacity)<1||r.status!=='booked'||
      r.area!==r.zone||r.agreement!==r.zone||r.code!==r.current_code||r.seats||r.contract)set.valid=false;
    set.sources.push(Number(r.table_id));
    sets.set(id,set);
  }
  // Use the latest decision for each party, including any release. Reading the
  // complete performance in two queries avoids one audit lookup per table set.
  const decisions=store.prepare(`SELECT f.revision,json_extract(e.data,'$.bookings[0].id') booking,
      json_extract(e.data,'$.bookings[0].targets') targets
    FROM events e LEFT JOIN floor_changes f ON f.actor=e.actor AND f.show_id=? AND f.revision=json_extract(e.data,'$.revision')
    WHERE e.action='floor.saved' AND e.target=? AND json_extract(e.data,'$.bookings[0].manualSet')=1
    ORDER BY e.id`).all(show,String(show));
  const latest=new Map(decisions.map(row=>[Number(row.booking),row]));
  for(const [id,set] of sets){
    const proof=latest.get(id);
    if(set.sources.length<2||proof?.revision!==set.revision||proof.targets!==JSON.stringify(set.sources))set.valid=false;
  }
  return sets;
}

// The historical decision survives changes to the officer's current grant.
// Discard it on a later move, release, different zone or changed table set.
export function readMinimumAgreements(show:number,parties:Party[],units:Plan['units']){
  const store=db();
  if(!store.prepare("SELECT 1 FROM events WHERE action='floor.saved' AND target=? AND json_type(data,'$.minimumApproval')='text' LIMIT 1").get(String(show)))return;
  const index=new Map(parties.map(p=>[p.id,p]));
  const held=new Map<string,number[]>();
  for(const t of units){
    const id=t.locked??t.assignment;
    if(!id)continue;
    const key=id+'/'+t.zone;
    const list=held.get(key)??[];
    list.push(t.id);
    held.set(key,list);
  }
  const decisions=store.prepare(`SELECT e.data,x.value choice FROM events e JOIN json_each(e.data,'$.bookings') x
    JOIN floor_changes f ON f.show_id=? AND f.revision=json_extract(e.data,'$.revision') AND f.actor=e.actor
    WHERE e.action='floor.saved' AND e.target=? ORDER BY e.id`).all(show,String(show));
  for(const row of decisions){
    const {zone,minimumApproval}=JSON.parse(String(row.data)),{id,guests,targets}=JSON.parse(String(row.choice));
    const party=index.get(id);
    if(!party)continue;
    if(!zone){delete party.minimumAgreements;continue;}
    if(party.minimumAgreements)delete party.minimumAgreements[zone];
    const current=held.get(id+'/'+zone);
    if(!current||!hasBookingOperationalAuthority({id:minimumApproval,active:true})||
      !Number.isSafeInteger(guests)||guests<1||!Array.isArray(targets)||!same(current.sort((a,b)=>a-b),targets))continue;
    (party.minimumAgreements??={})[zone]={guests,tables:targets};
  }
}

export function minimumApproval(staff:Actor,plan:Plan,targets:number[],guests:number,reviewed:boolean){
  if(reviewed||!plan.canApproveMinimum||!targets.length||
    plan.units.filter(t=>targets.includes(t.id)).reduce((n,t)=>n+t.min,0)<=guests)return;
  const venue=db().prepare('SELECT venue FROM shows WHERE id=?').get(plan.show);
  const profile=venue&&operationalProfile(staff,String(venue.venue));
  expectInput(profile,'The manual seating permission changed.',403);
  return profile;
}

// Only a trusted lifecycle operation may release its own party without a
// staff editor lease. Never expose this path as a client-supplied option.
export function applyTableSet(staff:Actor,plan:Plan,data:SetCommand,digest:string,replay:boolean,
  holder?:ReturnType<typeof requiredHolder>,ownParty?:number){
  const {show,key,party:id,revision,version,sources,tables,action}=data;
  const store=db(),p=plan.parties.find(p=>p.id===id),original=p?.tableSet;
  const release=action==='release-set';
  expectInput(store.isTransaction&&plan.canSeat&&plan.editable&&plan.show===show&&
    (ownParty===undefined?staffShow(staff,'tables:manage',show)&&staffShow(staff,'bookings:manage',show):
      release&&!replay&&ownParty===id&&plan.parties.length===1),'Booking and table management access is required.',403);
  expectInput(p&&original,stale,409);
  expectInput(Object.keys(data).every(k=>['show','key','revision','action','party','sources','version','tables','reviewedPlan'].includes(k))&&
    Array.isArray(tables)&&tables.every(Number.isSafeInteger)&&Array.isArray(sources)&&sources.every(Number.isSafeInteger)&&
    (release?sources.length>1&&!tables.length:tables.length>0),stale);
  const guard=()=>{if(ownParty===undefined)assertBookingEditor(staff,p.ref,id,holder);};
  guard();
  const targets=[...tables].sort((a,b)=>a-b);
  const approval=minimumApproval(staff,plan,targets,p.guests,'reviewedPlan' in data);
  if(replay){expectInput(same(original.sources,targets)&&(!p.minimumAgreements?.[p.zone]||approval),stale,409);return;}
  expectInput(plan.revision===revision&&original.version===version&&same(original.sources,sources)&&!same(sources,targets),stale,409);
  if(!release){
    const problem=tableSetProblem(plan.units,p,targets,!!approval);
    expectInput(!problem,problem,409);
  }
  exchangeTableClaims(staff,plan,p,targets,key,digest);
  const codes=(keys:number[])=>keys.map(key=>plan.units.find(t=>t.id===key)!.code).join(', ');
  audit(staff.id,'floor.saved',String(show),{revision:revision+1,zone:p.zone,reviewedPlan:data.reviewedPlan,minimumApproval:approval,
    bookings:[{id,manualSet:true,table:targets[0]??sources[0],from:sources[0],released:release,guests:p.guests,
      sources,targets,code:codes(release?sources:targets),fromCode:codes(sources)}]});
  guard();
}

// Shared write for a reviewed same-zone set or a server-priced zone move.
// Its caller owns the editor, confirmed decision, version and audit record.
export function exchangeTableClaims(staff:Actor,plan:Plan,p:Party,targets:number[],key:string,digest:string,destination=p.zone){
  const store=db(),{show,revision}=plan,id=p.id;
  expectInput(store.isTransaction&&p.tableSet,stale,409);
  const {sources}=p.tableSet;
  const crossZone=destination!==p.zone;
  if(crossZone)expectInput(targets.length&&staffShow(staff,'tables:manage',show)&&staffShow(staff,'bookings:manage',show)&&
    !tableSetProblem(plan.units,{...p,zone:destination},targets)&&
    store.prepare('SELECT 1 FROM bookings WHERE id=? AND show_id=? AND zone=?').get(id,show,destination),stale,409);
  const current=store.prepare('SELECT id FROM tables WHERE booking_id=? ORDER BY id').all(id).map(r=>Number(r.id));
  expectInput(same(current,sources)&&!store.prepare(`SELECT 1 FROM floor_seats WHERE booking_id=?
    UNION ALL SELECT 1 FROM floor_contract_claims WHERE booking_id=?`).get(id,id),stale,409);
  const drop=store.prepare('DELETE FROM floor_table_claims WHERE booking_id=? AND show_id=?').run(id,show);
  const unlink=store.prepare('UPDATE floor_positions SET assignment=NULL WHERE assignment=? AND table_id=?').run(id,p.source??null);
  const free=store.prepare(`UPDATE tables SET booking_id=NULL,status='available'
    WHERE booking_id=? AND show_id=? AND zone=? AND status='booked' AND parent_id IS NULL
    AND (?=0 OR custom_price IS NULL)`).run(id,show,p.zone,Number(crossZone));
  expectInput(drop.changes===(sources.length>1?sources.length:0)&&unlink.changes===(sources.length===1?1:0)&&
    free.changes===sources.length,stale,409);
  store.prepare('INSERT INTO floor_changes(key,show_id,revision,actor,digest) VALUES(?,?,?,?,?)')
    .run(key,show,revision+1,staff.id,digest);
  const reserve=store.prepare(`UPDATE tables SET booking_id=?,status='booked'
    WHERE id=? AND show_id=? AND zone=? AND configured=1 AND status='available' AND booking_id IS NULL AND parent_id IS NULL
    AND (?=0 OR custom_price IS NULL)
    AND NOT EXISTS(SELECT 1 FROM floor_positions WHERE table_id=tables.id AND assignment IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM floor_seats WHERE table_id=tables.id)
    AND NOT EXISTS(SELECT 1 FROM floor_table_claims WHERE table_id=tables.id)
    AND NOT EXISTS(SELECT 1 FROM floor_contract_claims WHERE table_id=tables.id)`);
  const claim=store.prepare('INSERT INTO floor_table_claims(table_id,booking_id,show_id,zone,code,revision) VALUES(?,?,?,?,?,?)');
  const unit=(key:number)=>plan.units.find(t=>t.id===key)!;
  for(const key of targets){
    const t=unit(key);
    expectInput(reserve.run(id,key,show,destination,Number(crossZone)).changes===1,stale,409);
    // Preserve the canonical single-unit representation when consolidating.
    if(targets.length===1)store.prepare(`INSERT INTO floor_positions(table_id,x,y,r,note,assignment) VALUES(?,?,?,?,?,?)
      ON CONFLICT(table_id) DO UPDATE SET assignment=excluded.assignment`).run(key,t.x,t.y,t.r,t.note,id);
    else claim.run(key,id,show,destination,t.code,revision+1);
  }
}
