import {calculateGuestAllocationFinancials,deriveZoneEntitlements,getGuestAllocationTotals,
  parseBookingGuestAllocations,validateBookingGuestAllocations,type BookingGuestAllocationDraft} from '@/lib/bookingGuestAllocations';
import {calculateConfiguredDeposit,seatingZones} from '@/lib/zingaraDemo';
import {calculatePublicBookingPricing,serviceFeeGuestThreshold,serviceFeeRate} from '@/lib/pricing';
import {getShowSpecificZonePrice} from '@/lib/showSpecificPricing';
import {settings} from './availability';
import {effectivePricingSql} from './calendar-public';
import {db} from './db';
import {expectInput} from './access';
import type {StaffPrice} from './staff-pricing';
import type {corporateShow} from './corporate-desk';

type Show=ReturnType<typeof corporateShow>;
const invalid='Check the Paid and COMP quantities and categories.';
export function staffDistribution(show:Show,input:unknown,guests:number,addons:number,kind:'corporate'|'standard'='corporate',discountAmount=0,staffPrice?:StaffPrice){
  expectInput(Array.isArray(input)&&input.length>0&&input.length<=show.sections.length,invalid);
  const drafts:BookingGuestAllocationDraft[]=input.map(row=>{
    expectInput(row&&typeof row==='object'&&!Array.isArray(row)&&
      Object.keys(row).every(k=>['zoneId','paidPax','complimentaryPax','complimentaryCategory'].includes(k))&&
      typeof row.zoneId==='string'&&Number.isSafeInteger(row.paidPax)&&Number.isSafeInteger(row.complimentaryPax)&&
      row.paidPax>=0&&row.complimentaryPax>=0&&row.paidPax<=guests&&row.complimentaryPax<=guests&&
      (!row.complimentaryPax||typeof row.complimentaryCategory==='string'),invalid);
    return {zoneId:row.zoneId,paidPax:String(row.paidPax),complimentaryPax:String(row.complimentaryPax),
      complimentaryCategory:row.complimentaryCategory??'standard'};
  });
  const error=validateBookingGuestAllocations(drafts,guests);
  expectInput(!error,error||invalid);
  const allocations=parseBookingGuestAllocations(drafts,guests);
  expectInput(allocations&&getGuestAllocationTotals(allocations).paidPax>0,'Use Complimentary for an entirely COMP party.');
  const config=settings();
  const source=db().prepare(`SELECT ${effectivePricingSql()} pricing FROM shows WHERE id=?`).get(show.id);
  expectInput(source,invalid,409);
  const customPricing=JSON.parse(String(source.pricing));
  const rates=allocations.map(a=>{
    const section=show.sections.find(z=>z.zone===a.zoneId);
    const partySize=a.paidPax+a.complimentaryPax;
    expectInput(section&&section.remaining>=partySize,'The seating allocation exceeds available capacity.',409);
    const authoritativePricePerPerson=staffPrice?staffPrice.price/100:getShowSpecificZonePrice({customPricing},a.zoneId)??undefined;
    const {pricePerPerson}=calculatePublicBookingPricing({zoneId:a.zoneId,addons:[],authoritativePricePerPerson,
      includeGratuity:false,paymentOption:'full',remainingSeats:section.remaining,settings:config,partySize});
    expectInput(Number.isFinite(pricePerPerson)&&pricePerPerson>0,'Review the current show pricing.',409);
    return {zoneId:a.zoneId,pricePerPerson};
  });
  const pricing=calculateGuestAllocationFinancials({allocations,addonsTotal:addons/100,discountAmount,includeGratuity:kind==='corporate',
    serviceFeeGuestThreshold,serviceFeeRate,totalPax:guests,zonePrice:id=>rates.find(r=>r.zoneId===id)!.pricePerPerson,
    depositForZone:(id,total,count)=>calculateConfiguredDeposit(config,seatingZones.find(z=>z.id===id)!,total,count)});
  return {allocations,rates,pricing,...staffPrice?{staffPrice}:{},seating:deriveZoneEntitlements(allocations)};
}

// Only a proved staff allocation can redeem a full discount. Count the
// actual paying seats in each section, never the rounded average or COMP.
export function zeroCorporateAllocation(distribution:ReturnType<typeof staffDistribution>,guests:number,ticket:number,addons:number,lines:number){
  const {allocations,rates,pricing,staffPrice}=distribution;
  const {paidPax,complimentaryPax,allocatedPax}=getGuestAllocationTotals(allocations);
  if(!paidPax||allocatedPax!==guests||staffPrice&&!staffPrice.table||
    !(allocations.length>1||complimentaryPax||lines||staffPrice?.table))return false;
  const seats=allocations.reduce((sum,a,i)=>{
    const rate=rates[i];
    if(rate?.zoneId!==a.zoneId||!Number.isFinite(rate.pricePerPerson)||rate.pricePerPerson<=0)return NaN;
    return sum+Math.round(rate.pricePerPerson*100)*a.paidPax;
  },0);
  return Number.isSafeInteger(seats)&&seats>0&&seats===ticket&&rates.length===allocations.length&&
    pricing.total===0&&pricing.serviceFeeAmount===0&&pricing.bookingFeeAmount===0&&pricing.depositAmount===0&&
    Math.round(pricing.addonsTotal*100)===addons&&Math.round(pricing.discountAmount*100)===ticket+addons;
}
