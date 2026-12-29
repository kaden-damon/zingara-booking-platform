import {expectInput,RequestError} from './access';
import {assertBookingEditor,type requiredHolder} from './booking-locks';
import {contract,digest,exists,verifyCorporateBooking} from './corporate-proof';
import {db,audit} from './db';
import {minimumApproval} from './floor-set';
import {staffShow} from './staff';
import type {Actor,Zone} from './common';
import {verifyComplimentary} from './comp-proof';
import {verifyStaffSale} from './staff-sale-proof';
import {contractSetProblem,type ContractPlan,type ContractZone,type Unit,type Party,type Plan,type FloorOperation} from './floor-model';

const stale='Review this agreement and the latest zone tables before saving.';
const same=(a:number[],b:number[])=>a.length===b.length&&a.every((id,i)=>id===b[i]);
type ZoneCommand=Extract<FloorOperation,{action:'zone-tables'|'release-zone'}>;

// A displayed reservation and an editable reservation must agree about
// which contract owns the tables, even after check-in closes editing.
function ownedClaims(show:number,id:number,agreement:string,seating:{zoneId:Zone;pax:number}[]){
  const store=db();
  const owned=exists('floor_contract_claims')?store.prepare(`SELECT table_id,show_id,zone,pax,agreement,code,revision FROM floor_contract_claims
    WHERE booking_id=? ORDER BY table_id`).all(id):[];
  const claims=store.prepare('SELECT id,show_id,zone,code,parent_id,status FROM tables WHERE booking_id=? ORDER BY id').all(id);
  expectInput(owned.length===claims.length&&claims.every((t,i)=>t.show_id===show&&owned[i].table_id===t.id&&
    t.parent_id===null&&t.status==='booked'&&owned[i].code===t.code&&owned[i].show_id===show&&
    owned[i].agreement===agreement&&owned[i].zone===t.zone&&
    seating.some(s=>s.zoneId===t.zone&&s.pax===owned[i].pax))&&
    !(exists('floor_seats')&&store.prepare('SELECT 1 FROM floor_seats WHERE booking_id=?').get(id))&&
    !(exists('floor_table_claims')&&store.prepare('SELECT 1 FROM floor_table_claims WHERE booking_id=?').get(id))&&
    !(exists('floor_positions')&&store.prepare('SELECT 1 FROM floor_positions WHERE assignment=?').get(id)),stale,409);
  return owned;
}

export function contractClaims(show:number,id:number,buyout:boolean){
  const {b,state,origin}=contract(id);
  const proof=verifyCorporateBooking(id);
  expectInput(proof.buyout===buyout&&b.show_id===show,stale,409);
  const owned=ownedClaims(show,id,origin.contract,state.seating);
  return {b,state,owned,ticketCount:proof.ticketCount};
}

// The immutable sale binds guest allocations, issued tickets and receipts.
// Never fabricate a Corporate agreement or infer a zone from the first guest.
export function staffSaleClaims(show:number,id:number){
  expectInput(exists('guest_orders'),stale,409);
  const splitComp=db().prepare("SELECT 1 FROM bookings WHERE id=? AND source='admin' AND payment='comp_vip' AND entitlements<>'[]'").get(id);
  const proof=splitComp?verifyComplimentary(id):verifyStaffSale(id);
  expectInput(proof.show===show&&proof.ticketCount===proof.guests&&proof.seating.length>0,stale,409);
  const owned=ownedClaims(show,id,'staff-sale:'+proof.version,proof.seating);
  verifyClaimHistory(show,id,owned,proof.seating,true);
  return {proof,owned};
}

export function directCancellationClaims(show:number,id:number){
  const claims=contractClaims(show,id,false);
  expectInput(!claims.b.buyout&&!JSON.parse(claims.b.origin).corporatePaymentExpiredAt&&
    !(exists('legacy_booking_payment_evidence')&&db().prepare('SELECT 1 FROM legacy_booking_payment_evidence WHERE booking_id=?').get(id)),stale,409);
  verifyClaimHistory(show,id,claims.owned,claims.state.seating,false);
  return claims;
}

function verifyClaimHistory(show:number,id:number,owned:ReturnType<typeof ownedClaims>,seating:{zoneId:Zone}[],standard:boolean){
  // A zone is replaced independently of the others. The last immutable
  // decision for each zone must still account for its entire table set.
  const decisions=exists('floor_changes')?db().prepare(`SELECT f.revision,json_extract(e.data,'$.zone') zone,
      json_extract(e.data,'$.bookings[0].targets') targets
    FROM events e LEFT JOIN floor_changes f ON f.actor=e.actor AND f.show_id=? AND f.revision=json_extract(e.data,'$.revision')
    WHERE e.action='floor.saved' AND e.target=? AND ${standard?"json_extract(e.data,'$.staffSale')=1":"json_extract(e.data,'$.contractRevision') IS NOT NULL"}
      AND json_extract(e.data,'$.bookings[0].id')=? ORDER BY e.id`).all(show,String(show),id):[];
  const latest=new Map(decisions.map(entry=>[entry.zone,entry]));
  for(const {zoneId} of seating){
    const decision=latest.get(zoneId),claims=owned.filter(t=>t.zone===zoneId);
    if(!decision&&!claims.length)continue;
    expectInput(decision?.revision&&claims.every(t=>t.revision===decision.revision)&&
      decision.targets===JSON.stringify(claims.map(t=>t.table_id)),stale,409);
  }
}

function zoneEvidence(show:number,id:number,buyout:boolean,standard:boolean){
  if(!standard)return contractClaims(show,id,buyout);
  expectInput(!buyout,stale,409);
  const {proof,owned}=staffSaleClaims(show,id);
  const status=db().prepare('SELECT status,paid,balance FROM bookings WHERE id=?').get(id);
  expectInput(status,stale,409);
  return {b:{status:String(status.status),paid:Number(status.paid),balance:Number(status.balance),proof:proof.version},state:proof,owned};
}

// An allocation is a guest total in one zone. A table set does not name
// individual ticket holders, manufacture a split or amend that agreement.
export function contractPlan(show:number,p:Party,units:Unit[],allowed:Set<string>,buyout:boolean,standard=false):ContractPlan|undefined{
  const store=db();
  try{
    const {b,state,owned}=zoneEvidence(show,p.id,buyout,standard);
    if(!['pending_payment','confirmed'].includes(b.status)||
      store.prepare("SELECT 1 FROM tickets WHERE booking_id=? AND status='checked_in'").get(p.id))return;
    const allocated=state.seating.reduce((n,a)=>n+a.pax,0);
    if(allocated>p.guests||!buyout&&allocated!==p.guests||
      new Set(state.seating.map(s=>s.zoneId)).size!==state.seating.length||
      state.seating.some(s=>!Number.isSafeInteger(s.pax)||s.pax<1||!allowed.has(s.zoneId)))return;
    const zones=state.seating.map(s=>({zone:s.zoneId,guests:s.pax,
      tables:owned.filter(t=>t.zone===s.zoneId).map(t=>Number(t.table_id))}));
    if(zones.some(z=>z.tables.length&&contractSetProblem(units,p,z,z.tables)))return;
    return {zones,buyout,...(standard?{standard:true as const}:{}),remaining:p.guests-allocated,
      version:digest([b.proof,b.status,b.paid,b.balance,owned])};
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
  expectInput(Object.keys(data).every(k=>['show','revision','key','party','zone','sources','tables','version','action','reviewedPlan'].includes(k))
    &&Array.isArray(sources)&&Array.isArray(tables)&&typeof version==='string',stale);
  const p=plan.parties.find(p=>p.id===party),allocation=p?.contract?.zones.find(z=>z.zone===zone);
  expectInput(p&&allocation&&p.contract,stale,409);
  const guard=()=>assertBookingEditor(staff,p.ref,p.id,holder);
  guard();
  const release=action==='release-zone';
  expectInput(release?sources.length>0&&!tables.length:tables.length>0,stale);
  const targets=[...tables].sort((a,b)=>a-b);
  const approval=minimumApproval(staff,plan,targets,allocation.guests,'reviewedPlan' in data);
  if(replay){expectInput(same(allocation.tables,targets)&&(!p.minimumAgreements?.[zone]||approval),stale,409);return [];}
  expectInput(version===p.contract.version&&same(allocation.tables,sources)&&!same(sources,targets),stale,409);
  if(!release){
    const problem=contractSetProblem(plan.units,p,allocation,tables,!!approval);
    expectInput(!problem,problem,409);
  }
  const corporate=p.contract.standard?null:contract(p.id);
  const agreement=corporate?corporate.origin.contract:'staff-sale:'+staffSaleClaims(show,p.id).proof.version;
  const code=exchangeContractTables(plan,p,agreement,allocation,zone,targets,!!approval);
  audit(staff.id,'floor.saved',String(show),{revision:revision+1,contractRevision:corporate?.b.revision,
    staffSale:p.contract.standard,zone,reviewedPlan:data.reviewedPlan,minimumApproval:approval,
    bookings:[{id:p.id,table:targets[0]??sources[0],from:sources[0],released:release,guests:allocation.guests,
      code:(release?sources:targets).map(code).join(', '),fromCode:sources.map(code).join(', '),sources,targets}]});
  guard();
  return [...new Set([...sources,...targets])];
}

export function verifyContractChange(plan:Plan,data:ZoneCommand){
  const allocation=plan.parties.find(p=>p.id===data.party)?.contract?.zones.find(z=>z.zone===data.zone);
  expectInput(allocation&&same(allocation.tables,[...data.tables].sort((a,b)=>a-b)),stale,409);
}

// The caller proves the original agreement and the exact source allocation.
// Move only its claims. Other allocations of the same party remain in place.
export function exchangeContractTables(plan:Plan,p:Party,agreement:string,allocation:ContractZone,zone:Zone,targets:number[],approveMinimum=false){
  const {show,revision}=plan,store=db();
  expectInput(store.isTransaction&&(!targets.length||!contractSetProblem(plan.units,p,{...allocation,zone},targets,approveMinimum)),stale,409);
  const remove=store.prepare(`UPDATE tables SET booking_id=NULL,status='available'
    WHERE id=? AND show_id=? AND booking_id=? AND zone=? AND status='booked' AND parent_id IS NULL`);
  const drop=store.prepare('DELETE FROM floor_contract_claims WHERE table_id=? AND booking_id=? AND agreement=? AND zone=?');
  for(const id of allocation.tables){
    expectInput(drop.run(id,p.id,agreement,allocation.zone).changes===1&&remove.run(id,show,p.id,allocation.zone).changes===1,stale,409);
  }
  const reserve=store.prepare(`UPDATE tables SET booking_id=?,status='booked' WHERE id=? AND zone=? AND show_id=?
    AND status='available' AND configured=1 AND booking_id IS NULL AND parent_id IS NULL
    AND NOT EXISTS(SELECT 1 FROM floor_seats WHERE table_id=tables.id)
    AND NOT EXISTS(SELECT 1 FROM floor_table_claims WHERE table_id=tables.id)
    AND NOT EXISTS(SELECT 1 FROM floor_contract_claims WHERE table_id=tables.id)
    AND NOT EXISTS(SELECT 1 FROM floor_positions WHERE table_id=tables.id AND assignment IS NOT NULL)`);
  const claim=store.prepare(`INSERT INTO floor_contract_claims(table_id,booking_id,show_id,agreement,zone,pax,code,revision)
    VALUES(?,?,?,?,?,?,?,?)`);
  const code=(id:number)=>plan.units.find(t=>t.id===id)!.code;
  for(const id of targets){
    expectInput(reserve.run(p.id,id,zone,show).changes===1,stale,409);
    claim.run(id,p.id,show,agreement,zone,allocation.guests,code(id),revision+1);
  }
  return code;
}
