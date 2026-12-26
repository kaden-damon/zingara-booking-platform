import {createHash} from 'node:crypto';
import {getConfiguredZoneMaxSeats,getEnabledSeatingZones} from '@/lib/zingaraDemo';
import {getInternalShowBookingDecision} from '@/lib/internalShowBookingPolicy';
import {getSeatingBookingLimit} from '@/lib/seatingBookingLimits';
import {resolveZoneCapacityState} from '@/lib/capacityModel';
import {getComplimentaryInternalValue,normalizeComplimentaryBookingCategory} from '@/lib/internalComplimentaryBooking';
import {corporatePartySizeThreshold} from '@/lib/bookingClassification';
import {TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {db} from './db';
import {expectInput,todaySA} from './access';
import {settings} from './availability';
import {staffVenues,assertStaff} from './staff';
import {calendarRevisionSql} from './calendar-public';
import {zones,type Actor,type Show,type Zone} from './common';
import {verifyComplimentary} from './comp-proof';

export const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stale='The performance changed. Review current availability.';
export function compShow(user:Actor,id:number,exclude=0){
  const show=db().prepare(`SELECT id,venue,date,time,status,buyout,${calendarRevisionSql} revision
    FROM shows WHERE id=?`).get(id) as unknown as Show|undefined;
  expectInput(show,stale,404);
  assertStaff(user,'bookings:manage',show.venue);
  const policy=getInternalShowBookingDecision({status:show.status,hasActiveBuyout:!!show.buyout});
  const eligible=policy.allowed&&!policy.requiresManagementApproval&&!show.buyout&&
    Date.parse(show.date+'T'+show.time+'+02:00')>Date.now();
  const config=settings();
  const active=db().prepare(`SELECT guests,status,zone,entitlements FROM bookings WHERE show_id=? AND id<>?
    AND archived=0 AND status IN ('new','confirmed','pending_payment','checked_in')`).all(id,exclude)
    .map(b=>({partySize:Number(b.guests),status:String(b.status),zoneId:String(b.zone) as Zone,
      zoneEntitlements:JSON.parse(String(b.entitlements))}));
  const unknown=active.some(b=>!Object.hasOwn(zones,b.zoneId)&&!b.zoneEntitlements?.length);
  const twoLimit=active.filter(b=>b.partySize===2).length>=TWO_SEATER_BOOKING_LIMIT;
  const sections=getEnabledSeatingZones(config).filter(z=>Object.hasOwn(zones,z.id)).map(z=>{
    const zone=z.id as Zone;
    const {minGuests,maxGuests}=getSeatingBookingLimit(config,show.venue,zone);
    const {baseSellableRemaining}=resolveZoneCapacityState({bookings:active,showId:String(id),
      zoneId:zone,tables:[],baseCapacity:getConfiguredZoneMaxSeats(config,z)});
    return {zone,min:minGuests,max:Math.min(maxGuests,corporatePartySizeThreshold-1),
      remaining:eligible&&!unknown?baseSellableRemaining:0};
  });
  return {...show,version:digest(show),eligible:eligible&&!unknown,twoLimit,sections};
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
    const category=proof?.category??normalizeComplimentaryBookingCategory(b.category);
    expectInput(category==='standard'||category==='media'||category==='tradex','Review the complimentary booking category.',409);
    if(active)totals[category]+=Number(b.guests);
    return {ref:String(b.ref),status:String(b.status),name:String(b.name),zone:b.zone as Zone,
      guests:Number(b.guests),category:category as keyof typeof totals,revision:proof?.revision,assigned:!!b.assigned,
      editable:selected.eligible&&b.status==='confirmed'&&!b.entered};
  });
  const guests=totals.standard+totals.media+totals.tradex;
  return {choices,selected,bookings,totals,guests,cashUp:getComplimentaryInternalValue(guests)*100};
}
export type CompDesk=ReturnType<typeof compDesk>;
