import {expectInput,RequestError} from './access';
import {assertBookingEditor,type requiredHolder} from './booking-locks';
import {contract,digest,exists,verifyCorporateBooking} from './corporate-proof';
import {db,audit} from './db';
import {staffShow} from './staff';
import type {Actor} from './common';
import {contractSetProblem,type ContractPlan,type Unit,type Party,type Plan,type FloorOperation} from './floor-model';

const stale='Review this agreement and the latest zone tables before saving.';
const same=(a:number[],b:number[])=>a.length===b.length&&a.every((id,i)=>id===b[i]);
type ZoneCommand=Extract<FloorOperation,{action:'zone-tables'|'release-zone'}>;

// A displayed reservation and an editable reservation must agree about
// which contract owns the tables, even after check-in closes editing.
export function contractClaims(show:number,id:number,buyout:boolean){
  const store=db();
  const {b,state,origin}=contract(id);
  const proof=verifyCorporateBooking(id);
  expectInput(proof.buyout===buyout&&b.show_id===show,stale,409);
  const owned=exists('floor_contract_claims')?store.prepare(`SELECT table_id,show_id,zone,pax,agreement,code FROM floor_contract_claims
    WHERE booking_id=? ORDER BY table_id`).all(id):[];
  const claims=store.prepare('SELECT id,show_id,zone,code,parent_id,status FROM tables WHERE booking_id=? ORDER BY id').all(id);
  expectInput(owned.length===claims.length&&claims.every((t,i)=>t.show_id===show&&owned[i].table_id===t.id&&
    t.parent_id===null&&t.status==='booked'&&owned[i].code===t.code&&owned[i].show_id===show&&
    owned[i].agreement===origin.contract&&owned[i].zone===t.zone&&
    state.seating.some(s=>s.zoneId===t.zone&&s.pax===owned[i].pax))&&
    !(exists('floor_seats')&&store.prepare('SELECT 1 FROM floor_seats WHERE booking_id=?').get(id))&&
    !(exists('floor_positions')&&store.prepare('SELECT 1 FROM floor_positions WHERE assignment=?').get(id)),stale,409);
  return {b,state,owned,ticketCount:proof.ticketCount};
}

// An allocation is a guest total in one zone. A table set does not name
// individual ticket holders, manufacture a split or amend that agreement.
export function contractPlan(show:number,p:Party,units:Unit[],allowed:Set<string>,buyout:boolean):ContractPlan|undefined{
  const store=db();
  try{
    const {b,state,owned}=contractClaims(show,p.id,buyout);
    if(!['pending_payment','confirmed'].includes(b.status)||
      store.prepare("SELECT 1 FROM tickets WHERE booking_id=? AND status='checked_in'").get(p.id))return;
    const allocated=state.seating.reduce((n,a)=>n+a.pax,0);
    if(allocated>p.guests||!buyout&&allocated!==p.guests||
      new Set(state.seating.map(s=>s.zoneId)).size!==state.seating.length||
      state.seating.some(s=>!Number.isSafeInteger(s.pax)||s.pax<1||!allowed.has(s.zoneId)))return;
    const zones=state.seating.map(s=>({zone:s.zoneId,guests:s.pax,
      tables:owned.filter(t=>t.zone===s.zoneId).map(t=>Number(t.table_id))}));
    if(zones.some(z=>z.tables.length&&contractSetProblem(units,p,z,z.tables)))return;
    return {zones,buyout,remaining:p.guests-allocated,version:digest([b.proof,b.status,b.paid,b.balance,owned])};
  }catch(error){
    // A legacy or unsupported agreement stays in view but is never editable.
    if(error instanceof RequestError)return;
    throw error;
  }
}

export function changeContractTables(staff:Actor,plan:Plan,data:ZoneCommand,replay:boolean,holder?:ReturnType<typeof requiredHolder>){
  const {show,revision,party,zone,sources,tables,version,action}=data;
  const store=db();
  expectInput(store.isTransaction&&plan.canSeat&&staffShow(staff,'tables:manage',show)&&staffShow(staff,'bookings:manage',show),
    'Booking and table management access is required.',403);
  expectInput(Object.keys(data).every(k=>['show','revision','key','party','zone','sources','tables','version','action'].includes(k))
    &&Array.isArray(sources)&&Array.isArray(tables)&&typeof version==='string',stale);
  const p=plan.parties.find(p=>p.id===party),allocation=p?.contract?.zones.find(z=>z.zone===zone);
  expectInput(p&&allocation&&p.contract,stale,409);
  const guard=()=>assertBookingEditor(staff,p.ref,p.id,holder);
  guard();
  const release=action==='release-zone';
  expectInput(release?sources.length>0&&!tables.length:tables.length>0,stale);
  const targets=[...tables].sort((a,b)=>a-b);
  if(replay){expectInput(same(allocation.tables,targets),stale,409);return [];}
  expectInput(version===p.contract.version&&same(allocation.tables,sources)&&!same(sources,targets),stale,409);
  if(!release){
    const problem=contractSetProblem(plan.units,p,allocation,tables);
    expectInput(!problem,problem,409);
  }
  const {origin,b}=contract(p.id);
  const remove=store.prepare(`UPDATE tables SET booking_id=NULL,status='available'
    WHERE id=? AND show_id=? AND booking_id=? AND zone=? AND status='booked' AND parent_id IS NULL`);
  const drop=store.prepare('DELETE FROM floor_contract_claims WHERE table_id=? AND booking_id=? AND agreement=? AND zone=?');
  for(const id of sources){
    expectInput(drop.run(id,p.id,origin.contract,zone).changes===1&&remove.run(id,show,p.id,zone).changes===1,stale,409);
  }
  const reserve=store.prepare(`UPDATE tables SET booking_id=?,status='booked' WHERE id=? AND zone=? AND show_id=?
    AND status='available' AND configured=1 AND booking_id IS NULL AND parent_id IS NULL
    AND NOT EXISTS(SELECT 1 FROM floor_seats WHERE table_id=tables.id)
    AND NOT EXISTS(SELECT 1 FROM floor_contract_claims WHERE table_id=tables.id)
    AND NOT EXISTS(SELECT 1 FROM floor_positions WHERE table_id=tables.id AND assignment IS NOT NULL)`);
  const claim=store.prepare(`INSERT INTO floor_contract_claims(table_id,booking_id,show_id,agreement,zone,pax,code,revision)
    VALUES(?,?,?,?,?,?,?,?)`);
  const code=(id:number)=>plan.units.find(t=>t.id===id)!.code;
  for(const id of targets){
    expectInput(reserve.run(p.id,id,zone,show).changes===1,stale,409);
    claim.run(id,p.id,show,origin.contract,zone,allocation.guests,code(id),revision+1);
  }
  audit(staff.id,'floor.saved',String(show),{revision:revision+1,contractRevision:b.revision,zone,
    bookings:[{id:p.id,table:targets[0]??sources[0],from:sources[0],released:release,guests:allocation.guests,
      code:(release?sources:targets).map(code).join(', '),fromCode:sources.map(code).join(', '),sources,targets}]});
  guard();
  return [...new Set([...sources,...targets])];
}

export function verifyContractChange(plan:Plan,data:ZoneCommand){
  const allocation=plan.parties.find(p=>p.id===data.party)?.contract?.zones.find(z=>z.zone===data.zone);
  expectInput(allocation&&same(allocation.tables,[...data.tables].sort((a,b)=>a-b)),stale,409);
}
