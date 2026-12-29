import {createHash} from 'node:crypto';
import {buildInitialFloorPlan} from '@/lib/floorAllocator';
import {buildZoneFloorCapacityPlan} from '@/lib/corporateFloorPlanning';
import {getPhysicalTableSortOrder,physicalTableDefinitions} from '@/lib/physicalTables';
import {db} from './db';
import type {Actor,Zone} from './common';
import type {Plan} from './floor-model';
import {FloorError,installFloor,readFloorInTransaction,requireFloorAccess} from './floor-store';

export function floorReview(staff:Actor,show:number) {
  requireFloorAccess(staff,show);
  installFloor();
  const store=db();
  store.exec('BEGIN');
  try {
    const result=planReview(readFloorInTransaction(staff,show));
    store.exec('COMMIT');
    return result;
  } catch(error) {
    if(store.isTransaction)store.exec('ROLLBACK');
    throw error;
  }
}

// Re-read inside the write transaction too. Booking and entitlement edits need
// not advance a drawing revision and still invalidate a reviewed proposal.
export function planReview(plan:Plan){
  if(!plan.canSeat)throw new FloorError('Booking and table management access is required.',403);
  const {show,units,areas,revision}=plan;
  const demand=db().prepare(`SELECT id,ref,status,guests,zone,entitlements,source,imported,
      coalesce(json_extract(details,'$.bookingOrigin'),json_extract(details,'$.origin')) origin
    FROM bookings WHERE show_id=? AND archived=0 AND status IN ('confirmed','checked_in','pending_payment','new')
    ORDER BY id`).all(show);
  const stock=db().prepare('SELECT * FROM tables WHERE show_id=? ORDER BY id').all(show);
  const performance=db().prepare('SELECT * FROM shows WHERE id=?').get(show);
  const parties=new Map(plan.parties.map(p=>[p.ref,p]));
  const versions=plan.parties.map(p=>[p.id,p.eligible,p.seating?.version,p.contract?.version,p.tableSet?.version]);
  const snapshot=createHash('sha256').update(JSON.stringify([performance,revision,areas,demand,stock,versions,units.map(t=>[t.id,t.min,t.max])])).digest('hex');
  const zones=areas.map(area=>{
    const {zone,base,temporary,active,reserved,unconfigured}=area;
    const current=units.filter(t=>t.zone===zone);
    const allowed=new Set(physicalTableDefinitions.filter(d=>d.zoneId===zone).map(d=>Number(d.defaultCapacity)).filter(Boolean));
    const counts=new Map<number,number>();
    for(const t of current){
      if(!t.kind && t.max)allowed.add(t.capacity);
      if(t.kind==='temporary' && t.capacity>0){
        const n=(counts.get(t.capacity)??0)+1;
        counts.set(t.capacity,n);
        if(n>=2)allowed.add(t.capacity);
      }
    }
    const held=new Set(stock.filter(t=>t.zone===zone && t.booking_id!==null).map(t=>t.booking_id));
    const partial=plan.parties.filter(p=>p.zone===zone&&!!p.seating?.seats.length&&p.seating.seats.length<p.guests)
      .map(p=>({ref:p.ref,remaining:p.guests-p.seating!.seats.length}));
    const queuedBookings=demand.flatMap(row=>{
      if(held.has(row.id))return [];
      const parts=JSON.parse(String(row.entitlements)) as {zoneId:string;pax:number}[];
      const pax=parts.length?parts.filter(p=>p.zoneId===zone).reduce((n,p)=>n+p.pax,0):row.zone===zone?Number(row.guests):0;
      return pax>0?[{id:String(row.id),reference:String(row.ref),pax,
        isCorporate:row.origin==='corporate'||row.source==='corporate-direct'}]:[];
    });
    const result=buildZoneFloorCapacityPlan({zoneId:zone,zoneCapacity:base+temporary,activeEntitlementPax:active,
      allowedTemporaryCapacities:[...allowed].sort((a,b)=>a-b),claimedReservedCapacity:reserved,
      capacityRequiredPhysicalTables:unconfigured,queuedBookings,availableTables:current.filter(t=>
        t.status==='available' && !t.parent && !t.locked && !t.assignment && t.max>0).map(t=>({
          id:String(t.id),tableCode:t.code,kind:t.kind??'physical',capacity:t.max,minimumOccupancy:t.min,
          sortOrder:getPhysicalTableSortOrder(t.zone,t.code)
        }))
    });
    return {zone,active,capacity:result.zoneCapacity,waiting:result.queuedBookings,guests:result.queuedPax,partial,
      shortfall:result.operationalShortfall,insufficient:result.zoneCapacityInsufficient,
      reserved:result.claimedReservedCapacity,available:result.currentAssignableSeats,
      unconfigured:result.capacityRequiredPhysicalTables,extra:result.newCapacity,unused:result.unusedSeats,
      suggested:result.suggestedTables,
      proposals:result.bookingPlans.map(b=>{
        const p=parties.get(b.bookingReference);
        const zonePlan=p?.contract?.zones.find(z=>z.zone===zone&&z.guests===b.pax);
        // All active demand informs a shortage. Only an eligible whole party
        // or an unclaimed, proved agreement zone may be assigned here.
        const assignable=plan.editable&&p&&(p.eligible&&p.zone===zone&&p.guests===b.pax&&p.tableSet?.sources.length===0||
          zonePlan?.tables.length===0);
        return {ref:b.bookingReference,pax:b.pax,existing:b.existingTableCodes,
          party:assignable?p.id:null,choices:assignable?b.availableTables.map(t=>Number(t.id)):[],
          recommended:assignable&&b.existingTableIds.length?Number(b.existingTableIds[0]):null,
          extra:b.newCapacities,reason:b.unresolvedReason};
      })};
  });
  const waiting=new Set(zones.flatMap(z=>[...z.proposals,...z.partial].map(p=>p.ref))).size;
  const guests=zones.reduce((n,z)=>n+z.guests+z.partial.reduce((r,p)=>r+p.remaining,0),0);
  return {show,revision,snapshot,zones,waiting,guests,...planAssignments(plan,snapshot)};
}

export function planAssignments({show,units,areas,parties}:Plan,snapshot:string){
  const zoneCeilings=Object.fromEntries(areas.map(a=>[a.zone,a.base])) as Record<Zone,number>;
  const zoneTableCeilings=Object.fromEntries(areas.map(a=>[a.zone,a.maxTables])) as Record<Zone,number>;
  const showId=String(show);
  // Only unclaimed, confirmed whole parties reach the allocator. Do not
  // reconcile, repair, or replace a pre-existing manual or imported claim.
  const allocation=buildInitialFloorPlan({showId,snapshotToken:snapshot,zoneCeilings,zoneTableCeilings,
    bookings:parties.filter(p=>p.eligible).map(p=>({id:String(p.id),reference:p.ref,zone:p.zone as Zone,pax:p.guests,
      showId,tableId:null,updatedAt:snapshot})),
    tables:units.filter(t=>t.max>0 && Object.hasOwn(zoneCeilings,t.zone)).map(t=>({
      id:String(t.id),tableCode:t.code,zone:t.zone,showId,status:t.parent?'disabled':t.status,
      availabilityScope:t.kind?'operational':'public',isPhysical:!t.kind,isOverride:!!t.kind,
      bookingId:t.locked||t.assignment?String(t.locked??t.assignment):null,minimumCapacity:t.min,
      maximumCapacity:t.max,capacity:t.capacity,capacityConfigured:true,mergeable:false,
      mergedFrom:t.members?.map(String)??[],mergedParentId:t.parent?String(t.parent):null,
      sortOrder:getPhysicalTableSortOrder(t.zone,t.code),updatedAt:snapshot
    }))
  });
  if(allocation.merges.length || allocation.capacityProposals.length)throw new FloorError('Review configuration changes separately.',409);
  const assignments=allocation.allocations.map(a=>({party:Number(a.bookingId),table:Number(a.targetTableId),
    code:a.targetLabel,ref:a.bookingReference,pax:a.pax,zone:a.zone}));
  return {assignments,unresolved:allocation.unresolved};
}
export type FloorReview=ReturnType<typeof planReview>;
