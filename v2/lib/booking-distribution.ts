import {deriveZoneEntitlements,formatGuestAllocationSummary,getComplimentaryGuestCounts,
  getGuestAllocationTotals} from '@/lib/bookingGuestAllocations';
import {expectInput} from './access';
import {changed,contract,digest,type Terms} from './corporate-proof';

// Select candidates cheaply, then bind the breakdown to the immutable staff
// agreement. A mutable booking note cannot issue a COMP or revise a price.
export const allocationCandidate=`(b.imported=0 AND b.source='corporate-direct' AND
  (json_extract(b.details,'$.bookingOrigin')='admin_staff' OR json_type(b.details,'$.guestAllocations')='array'))`;

export function distributionSummary(state:Terms){
  const {distribution}=state;
  if(!distribution)return null;
  const {allocations}=distribution;
  const totals=getGuestAllocationTotals(allocations);
  const counts=getComplimentaryGuestCounts(allocations);
  const parts=deriveZoneEntitlements(allocations).map(({zoneId,pax})=>({zoneId,pax}));
  expectInput(!state.buyout&&totals.allocatedPax===state.guests&&totals.paidPax>0&&
    counts.standard+counts.media+counts.tradex===totals.complimentaryPax&&digest(parts)===digest(state.seating),changed,409);
  return {...totals,counts,summary:formatGuestAllocationSummary(allocations),
    byZone:allocations.map(a=>({zone:a.zoneId,summary:formatGuestAllocationSummary([a])}))};
}

export function bookingDistribution(id:number){
  const summary=distributionSummary(contract(id).state);
  expectInput(summary,changed,409);
  return summary;
}
