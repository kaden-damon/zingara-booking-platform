import {createHash} from 'node:crypto';
import {getConfiguredZoneMaxSeats,getEnabledSeatingZones} from '@/lib/zingaraDemo';
import {getInternalShowBookingDecision} from '@/lib/internalShowBookingPolicy';
import {getSeatingBookingLimit} from '@/lib/seatingBookingLimits';
import {resolveZoneCapacityState} from '@/lib/capacityModel';
import {getComplimentaryInternalValue,normalizeComplimentaryBookingCategory} from '@/lib/internalComplimentaryBooking';
import {corporatePartySizeThreshold,getConfiguredVenueGuestCapacity} from '@/lib/bookingClassification';
import {getComplimentaryGuestCounts} from '@/lib/bookingGuestAllocations';
import {normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {validateCorporateZoneEntitlements} from '@/lib/corporateZoneEntitlements';
import {TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {db} from './db';
import {expectInput,todaySA} from './access';
import {requiresFullPayment,settings} from './availability';
import {activeClaim} from './checkout-holds';
import {canOverrideTwoSeaterLimit} from '@/lib/twoSeaterOverrideServer';
import {staffVenues,assertStaff,canStaff,operationalProfile,staffAuthority} from './staff';
import {calendarRevisionSql,effectivePricingSql} from './calendar-public';
import {zones,type Actor,type Show,type Zone} from './common';
import {compAllocationHistory,verifyComplimentary} from './comp-proof';

export const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stale='The show changed. Review current availability.';
export function compShow(user:Actor,id:number,exclude=0){
  const row=db().prepare(`SELECT id,venue,date,time,status,buyout,${calendarRevisionSql} revision,
    ${effectivePricingSql()} pricing FROM shows WHERE id=?`).get(id) as unknown as Show&{pricing:string}|undefined;
  expectInput(row,stale,404);
  const {pricing,...show}=row;
  assertStaff(user,'bookings:manage',show.venue);
  const fullOnly=requiresFullPayment(show.date,normalizeShowCustomPricing(JSON.parse(pricing)));
  const policy=getInternalShowBookingDecision({status:show.status,hasActiveBuyout:!!show.buyout});
  const directSave=!!operationalProfile(user,show.venue);
  const pairOverride=canOverrideTwoSeaterLimit(staffAuthority(user)?.role??null);
  const restricted=policy.requiresManagementApproval;
  const eligible=policy.allowed&&!show.buyout&&(!restricted||directSave||canStaff(user,'bookings:reconcile',show.venue))&&
    Date.parse(show.date+'T'+show.time+'+02:00')>Date.now();
  const config=settings();
  const current=activeClaim(Date.now());
  const active=db().prepare(`SELECT guests,status,zone,entitlements FROM bookings b WHERE show_id=? AND id<>?
    AND archived=0 AND status IN ('new','confirmed','pending_payment','checked_in')${current.sql}`).all(id,exclude,...current.args)
    .map(b=>({partySize:Number(b.guests),status:String(b.status),zoneId:String(b.zone) as Zone,
      zoneEntitlements:JSON.parse(String(b.entitlements))}));
  const unknown=active.some(b=>!Number.isSafeInteger(b.partySize)||b.partySize<1||!Array.isArray(b.zoneEntitlements)||
    (b.zoneEntitlements.length?b.zoneEntitlements.some(a=>!Number.isSafeInteger(a?.pax)||!Object.hasOwn(zones,a?.zoneId))||
      !!validateCorporateZoneEntitlements(b.zoneEntitlements,b.partySize):!Object.hasOwn(zones,b.zoneId)));
  const remaining=Math.max(0,getConfiguredVenueGuestCapacity(config)-active.reduce((n,b)=>n+b.partySize,0));
  const twoLimit=active.filter(b=>b.partySize===2).length>=TWO_SEATER_BOOKING_LIMIT;
  const sections=getEnabledSeatingZones(config).filter(z=>Object.hasOwn(zones,z.id)).map(z=>{
    const zone=z.id as Zone;
    const {minGuests,maxGuests}=getSeatingBookingLimit(config,show.venue,zone);
    const stock=eligible&&!unknown?resolveZoneCapacityState({bookings:active,showId:String(id),
      zoneId:zone,tables:[],baseCapacity:getConfiguredZoneMaxSeats(config,z)}).baseSellableRemaining:0;
    return {zone,min:minGuests,max:Math.min(maxGuests,corporatePartySizeThreshold-1),remaining:stock};
  });
  return {...show,version:digest(show),eligible:eligible&&!unknown,fullOnly,twoLimit,remaining,sections,
    restricted,directSave,pairOverride};
}

export function compDesk(user:Actor,show?:number){
  assertStaff(user,'bookings:manage');
  const scope=staffVenues(user,'bookings:manage');
  const choices=db().prepare(`SELECT id,venue,date,time,status,buyout FROM shows s
    WHERE venue IN (SELECT value FROM json_each(?)) AND
      (date>=? OR EXISTS (SELECT 1 FROM bookings b WHERE b.show_id=s.id AND b.imported=0
         AND b.source='admin' AND b.payment='comp_vip'))
    ORDER BY date<?,date,time,id`).all(JSON.stringify(scope),todaySA(),todaySA()).map(row=>({...row})) as unknown as Show[];
  const id=show??choices.find(s=>{
    const rule=getInternalShowBookingDecision({status:s.status,hasActiveBuyout:!!s.buyout});
    return !s.buyout&&rule.allowed&&!rule.requiresManagementApproval&&Date.parse(s.date+'T'+s.time+'+02:00')>Date.now();
  })?.id??choices[0]?.id;
  if(id===undefined)return {choices};
  const selected=compShow(user,id);
  const rows=db().prepare(`SELECT b.id,b.ref,b.status,b.guests,b.zone,c.name,
      json_extract(b.details,'$.complimentaryCategory') category,
      EXISTS(SELECT 1 FROM tables t WHERE t.booking_id=b.id) assigned,
      EXISTS(SELECT 1 FROM tickets t WHERE t.booking_id=b.id AND t.status='checked_in') entered
    FROM bookings b JOIN customers c ON c.id=b.customer_id WHERE b.show_id=? AND b.imported=0
      AND b.source='admin' AND b.payment='comp_vip' AND b.archived=0 AND
      EXISTS(SELECT 1 FROM events WHERE action='comp.created' AND target=b.ref)
    ORDER BY b.id DESC`).all(id);
  const totals={standard:0,media:0,tradex:0};
  const bookings=rows.map(b=>{
    const active=b.status==='confirmed'||b.status==='checked_in';
    const proof=active?verifyComplimentary(Number(b.id)):null;
    const allocations=proof?proof.allocations:compAllocationHistory(Number(b.id));
    const category=proof?.category??normalizeComplimentaryBookingCategory(b.category);
    expectInput(category==='standard'||category==='media'||category==='tradex','Review the complimentary booking category.',409);
    if(active&&allocations){
      const counts=getComplimentaryGuestCounts(allocations);
      totals.standard+=counts.standard;
      totals.media+=counts.media;
      totals.tradex+=counts.tradex;
    }else if(active)totals[category]+=Number(b.guests);
    return {ref:String(b.ref),status:String(b.status),name:String(b.name),zone:b.zone as Zone,allocations,
      guests:Number(b.guests),category:category as keyof typeof totals,revision:proof?.revision,assigned:!!b.assigned,
      editable:selected.eligible&&b.status==='confirmed'&&!b.entered};
  });
  const guests=totals.standard+totals.media+totals.tradex;
  return {choices,selected,bookings,totals,guests,cashUp:getComplimentaryInternalValue(guests)*100};
}
export type CompDesk=ReturnType<typeof compDesk>;
