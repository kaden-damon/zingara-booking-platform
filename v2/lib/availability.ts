import {activeClaim} from './checkout-holds';
import {getPublicBookingCutoff} from '@/lib/bookingDeadlines';
import {getPublicBookingSalesStatus} from '@/lib/publicBookingSales';
import {isShowPubliclyBookable, isShowPubliclyVisible} from '@/lib/publicShowSales';
import {getSeatingBookingLimit} from '@/lib/seatingBookingLimits';
import {resolveShowZonePrice, normalizeShowCustomPricing, isFullPaymentOnlyPolicy} from '@/lib/showSpecificPricing';
import {resolveZoneCapacityState, type CapacityBooking} from '@/lib/capacityModel';
import {isQualifyingTwoSeaterBooking,TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {normalizeVenueSettings,getEnabledSeatingZones,getConfiguredZoneMaxSeats,getConfiguredZonePrice} from '@/lib/zingaraDemo';
import {effectivePricingSql,publicControlsSql} from './calendar-public';
import {db} from './db';
import {zones, type Show, type Venue, type Zone, type Performance} from './common';

const summary = 'id,venue,date,time,status,buyout';
type Row = Show & {pricing:string; controls:string};
type Claim = {show_id:number;guests:number;zone:Zone;status:string;entitlements:string};

// NYE requires settlement even when the performance has no custom price.
export function requiresFullPayment(date:string,pricing:ReturnType<typeof normalizeShowCustomPricing>){
  return date.endsWith('-12-31') || isFullPaymentOnlyPolicy(pricing);
}
export function settings(){
  const row=db().prepare('SELECT settings FROM environment').get();
  if(!row) throw new Error('Venue settings are missing');
  return normalizeVenueSettings(JSON.parse(String(row.settings)));
}
export function shows(){
  return db().prepare('SELECT '+summary+' FROM shows ORDER BY date,time,id').all().map(row=>({...row})) as unknown as Show[];
}
export function today(now=new Date()){
  return now.toLocaleDateString('sv-SE',{timeZone:'Africa/Johannesburg'});
}

// One current read of eligible shows, one indexed claims query, no per-show network calls.
// The same function runs inside the writer's transaction for the final seat check.
function load(filter:{venue?:Venue;id?:number},now:Date):Performance[]{
  const store=db();
  const config=settings();
  const day=today(now);
  const where=filter.id===undefined?'venue=?':'id=?';
  const value=filter.id??filter.venue!;
  const rows=store.prepare('SELECT '+summary+','+effectivePricingSql()+' AS pricing,'+publicControlsSql+' AS controls FROM shows WHERE '+where+' AND date>=? ORDER BY date,time,id').all(value,day) as unknown as Row[];
  const active=activeClaim(now.getTime());
  const claims=store.prepare("SELECT show_id,guests,zone,status,entitlements FROM bookings b WHERE show_id IN (SELECT id FROM shows WHERE "+where+" AND date>=?) AND archived=0 AND status IN ('new','confirmed','pending_payment','checked_in')"+active.sql).all(value,day,...active.args) as unknown as Claim[];
  const seats=new Map<number,CapacityBooking[]>();
  const pairs=new Map<number,number>();
  const unresolved=new Set<number>();
  for(const claim of claims){
    const {show_id:id,guests,status,zone,entitlements}=claim;
    const parts=JSON.parse(entitlements);
    if(!parts.length && !Object.hasOwn(zones,zone)) unresolved.add(id);
    const group=seats.get(id)??[];
    group.push({partySize:guests,status,zoneId:zone,zoneEntitlements:parts});
    seats.set(id,group);
    if(isQualifyingTwoSeaterBooking({guestCount:guests,status})) pairs.set(id,(pairs.get(id)??0)+1);
  }
  return rows.filter(row=>isShowPubliclyVisible(row.status)).map(({pricing,controls,...show})=>{
    const {venue,date,id}=show;
    const open=isShowPubliclyBookable(show.status) && !show.buyout && !unresolved.has(id) &&
      getPublicBookingSalesStatus(config,venue,now).state==='open' &&
      !getPublicBookingCutoff({date,location:venue,settings:config,now}).closed;
    const customPricing=normalizeShowCustomPricing(JSON.parse(pricing));
    const sales=JSON.parse(controls);
    const offers=getEnabledSeatingZones(config).filter(zone=>Object.hasOwn(zones,zone.id)).map(option=>{
      const zone=option.id as Zone;
      const {baseSellableRemaining:remaining}=resolveZoneCapacityState({
        baseCapacity:getConfiguredZoneMaxSeats(config,option), bookings:seats.get(id)??[], showId:String(id),tables:[],zoneId:zone,
      });
      const {minGuests:min,maxGuests:max}=getSeatingBookingLimit(config,venue,zone);
      const rate=resolveShowZonePrice({show:{customPricing},zoneId:zone,defaultPrice:getConfiguredZonePrice(config,option)});
      return {zone,name:zones[zone],min,max,price:Math.round(rate*100),remaining,open:open && sales[zone]!==false && remaining>=min};
    });
    return {...show,eligible:open,bookable:offers.some(o=>o.open),twoLimit:(pairs.get(id)??0)>=TWO_SEATER_BOOKING_LIMIT,
      fullOnly:requiresFullPayment(date,customPricing),offers};
  });
}
export function performances(venue:Venue,now=new Date()){return load({venue},now)}
export function performanceById(id:number,now=new Date()):Performance|undefined{return load({id},now)[0]}
