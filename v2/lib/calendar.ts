import {activeClaim} from './checkout-holds';
import {createHash} from 'node:crypto';
import {buildShowCalendarOccupancySummaries} from '@/lib/showCalendarOccupancy';
import {buildShowCalendarFinancialSummaries} from '@/lib/showCalendarFinancials';
import {managementForecastActiveBookingStatuses} from '@/lib/managementAnalytics';
import {getConfiguredZoneMaxSeats,getEnabledSeatingZones} from '@/lib/zingaraDemo';
import {isAuthoritativeCorporateBooking} from '@/lib/bookingClassification';
import {expectInput,type Access} from './access';
import {performanceById,settings,today} from './availability';
import {zones,venues,type Actor,type Show,type Venue,type Zone} from './common';
import {audit,atomic,db} from './db';
import {assertShow,canStaff,staffVenues} from './staff';
import {assertShowEditor} from './calendar-locks';
import {configuration,fullPaymentOnly} from './calendar-configuration';
import {publicControlsSql,calendarRevisionSql} from './calendar-public';

export function calendarVenues(actor:Actor){
  return [...new Set([...staffVenues(actor,'bookings:manage'),...staffVenues(actor,'analytics:read')])] as Venue[];
}
const active=JSON.stringify([...managementForecastActiveBookingStatuses]);
const keys={'golden-circle':'gc','middle-ring':'mr','royal-booths':'pb','royal-balcony':'rb'} as const;
const showFields=`shows.id,venue,date,time,status,buyout,${calendarRevisionSql} revision,${publicControlsSql} controls`;
type Row=Show & {revision:number;controls:string};
function canChange(actor:Actor,show:Show){
  return canStaff(actor,'settings:manage',show.venue) && !show.buyout && show.status!=='archived' &&
    show.status!=='venue_closure' && Date.parse(show.date+'T'+show.time+':00+02:00')>Date.now();
}

function demand(ids:string[],claim:ReturnType<typeof activeClaim>){
  return db().prepare(`SELECT id,show_id,guests,zone,entitlements,total,paid,balance,status,payment,source,
    coalesce(json_extract(details,'$.bookingOrigin'),json_extract(details,'$.origin')) AS origin,
    coalesce(json_extract(details,'$.corporateRequestId'),json_extract(details,'$.corporate')) AS corporate
    FROM bookings b WHERE show_id IN (SELECT value FROM json_each(?)) AND archived=0
    AND status IN (SELECT value FROM json_each(?)) ${claim.sql}`).all(JSON.stringify(ids),active,...claim.args).map(r=>({
      id:String(r.id),showId:String(r.show_id),bookingStatus:String(r.status),archivedAt:null,
      guestCount:Number(r.guests),section:r.zone===null?null:String(r.zone),
      zoneEntitlements:JSON.parse(String(r.entitlements)) as {pax:number;zoneId:string}[],
      amountPaid:Number(r.paid),balanceOutstanding:Number(r.balance),total:Number(r.total),comp:r.payment==='comp_vip',
      corporate:isAuthoritativeCorporateBooking({bookingSource:String(r.source),bookingOrigin:String(r.origin),
        corporateRequestId:r.corporate?String(r.corporate):null})
    }));
}

function financials(ids:string[],bookings:ReturnType<typeof demand>){
  // A deposit_paid status alone does not distinguish instalments. Native
  // booking.created evidence identifies the initial checkout receipt.
  const receipts=db().prepare(`SELECT r.amount,r.booking_id,r.status,b.show_id,
    CASE WHEN b.imported=0 AND EXISTS(SELECT 1 FROM events e WHERE e.action='booking.created'
      AND e.target=b.ref AND json_extract(e.data,'$.receipt')=r.id) THEN 1 ELSE 0 END AS original
    FROM bookings b JOIN receipts r ON r.booking_id=b.id
    WHERE b.show_id IN (SELECT value FROM json_each(?)) AND b.archived=0
    AND b.status IN (SELECT value FROM json_each(?)) AND r.status='deposit_paid'`).all(JSON.stringify(ids),active);
  const incomplete=new Set(receipts.filter(r=>!r.original).map(r=>String(r.show_id)));
  const payments=receipts.filter(r=>r.original).map(r=>({bookingId:String(r.booking_id),amount:Number(r.amount),
    paymentStatus:String(r.status),paymentType:'deposit'}));
  return buildShowCalendarFinancialSummaries(ids,bookings,payments,[]).map(f=>({
    paid:f.paid,due:f.unpaid,deposits:f.depositCount,depositTotal:f.depositTotal,partial:incomplete.has(f.showId)
  }));
}

function showTotals(rows:ReturnType<typeof demand>){
  return {bookings:rows.length,guests:rows.reduce((n,r)=>n+r.guestCount,0),value:rows.reduce((n,r)=>n+r.total,0),
    corporate:rows.filter(r=>r.corporate).length,complimentary:rows.filter(r=>r.comp).length};
}

// Select one upcoming show before reading its claims. A damaged later show or
// a missing receipt panel must not conceal other venue operations.
export function nextPerformance(actor:Actor,venue:Venue,now=new Date()){
  expectInput(calendarVenues(actor).includes(venue),'Calendar access is restricted.',403);
  const day=today(now);
  const time=now.toLocaleTimeString('en-GB',{timeZone:'Africa/Johannesburg',hourCycle:'h23'});
  const store=db();
  store.exec('BEGIN');
  try{
    const row=store.prepare(`SELECT id FROM shows WHERE venue=? AND date>=? AND (date>? OR time>?)
      AND status IN ('active','sold_out','sold-out','special_event') ORDER BY date,time,id LIMIT 1`).get(venue,day,day,time);
    if(!row)return null;
    const show=performanceById(Number(row.id),now);
    expectInput(show&&show.venue===venue,'Show unavailable.',404);
    const ids=[String(show.id)];
    const rows=demand(ids,activeClaim(now.getTime()));
    const provisional=store.prepare("SELECT count(*) n,coalesce(sum(guests),0) guests FROM bookings WHERE show_id=? AND archived=0 AND status='new'").get(show.id)!;
    let financial=null;
    try{financial=financials(ids,rows)[0];}catch{ /* Keep the performance visible without receipt data. */ }
    return {show,summary:showTotals(rows),financial,provisional:{bookings:Number(provisional.n),guests:Number(provisional.guests)}};
  }finally{if(store.isTransaction)store.exec('ROLLBACK')}
}

export function calendar(actor:Actor,input:{month?:string;venue?:string;show?:string;status?:string}={}){
  const allowed=calendarVenues(actor);
  const {venue='all',status='all'}=input;
  expectInput(allowed.length && (venue==='all'||allowed.includes(venue as Venue)),'Calendar access is restricted.',403);
  const selection=venue==='all'?allowed:[venue];
  const show=input.show===undefined?null:Number(input.show);
  expectInput(show===null||Number.isSafeInteger(show),'Select a show.');
  const store=db();
  store.exec('BEGIN');
  try{
    const target=show===null?null:store.prepare('SELECT date,venue FROM shows WHERE id=?').get(show);
    expectInput(show===null||target&&selection.includes(String(target.venue)),'Show unavailable.',404);
    const month=input.month??String(target?.date??today()).slice(0,7);
    expectInput(/^\d{4}-(0[1-9]|1[0-2])$/.test(month),'Choose a valid calendar month.');
    const rows=store.prepare(`SELECT ${showFields} FROM shows WHERE venue IN (SELECT value FROM json_each(?))
      AND date BETWEEN ? AND ? ORDER BY date,time,venue,id`).all(JSON.stringify(selection),month+'-01',month+'-31') as unknown as Row[];
    const statuses=[...new Set(rows.map(s=>s.status))].sort();
    const filtered=rows.filter(s=>status==='all'||status===s.status);
    const chosen=show===null?filtered.find(s=>Date.parse(s.date+'T'+s.time+':00+02:00')>=Date.now())??filtered[0]:
      filtered.find(s=>s.id===show);
    expectInput(show===null || chosen,'The show does not match this calendar.',404);
    const ids=filtered.map(s=>String(s.id));
    const observed=new Date(),claim=activeClaim(observed.getTime());
    const global=store.prepare(`SELECT count(*) n,coalesce(sum(guests),0) guests,coalesce(sum(total),0) total,
      coalesce(sum(paid),0) paid,coalesce(sum(balance),0) due FROM bookings b WHERE archived=0
      AND show_id IN (SELECT id FROM shows WHERE venue IN (SELECT value FROM json_each(?)))
      AND status IN (SELECT value FROM json_each(?)) ${claim.sql}`).get(JSON.stringify(allowed),active,...claim.args)!;
    const data=demand(ids,claim);
    const occupancy=buildShowCalendarOccupancySummaries(ids,data);
    let summaries:ReturnType<typeof financials>|undefined;
    try{summaries=financials(ids,data);}catch{ /* Occupancy remains available without receipt data. */ }
    const bookings=new Map<string,typeof data>();
    for(const b of data){
      if(!bookings.has(b.showId))bookings.set(b.showId,[]);
      bookings.get(b.showId)!.push(b);
    }
    const config=settings();
    const areas=getEnabledSeatingZones(config).filter(z=>Object.hasOwn(zones,z.id));
    const performances=filtered.map(({controls,...s},i)=>{
      const active=bookings.get(String(s.id))??[];
      const remaining=occupancy[i].zoneGuests;
      const sales=JSON.parse(controls);
      const sections=areas.map(z=>{
        const zone=z.id as Zone;
        return {zone,capacity:getConfiguredZoneMaxSeats(config,z),guests:remaining[keys[zone]],open:sales[zone]!==false};
      });
      return {...s,...showTotals(active),changeable:canChange(actor,s),
        financial:summaries?.[i]??null,sections};
    });
    const selected=performances.find(s=>s.id===chosen?.id);
    const live=selected?performanceById(selected.id,observed):undefined;
    const manageable=!!selected?.changeable;
    const canSchedule=!!selected&&(manageable||selected.status==='venue_closure'&&!selected.buyout&&
      canStaff(actor,'settings:manage',selected.venue)&&Date.parse(selected.date+'T'+selected.time+'+02:00')>Date.now());
    const result={month,venue,status,allowed,statuses,performances,selected,bookable:live?.bookable??false,
      future:!!selected&&Date.parse(selected.date+'T'+selected.time+'+02:00')>observed.getTime(),
      fullOnly:live?.fullOnly??(!!selected&&fullPaymentOnly(selected.id)),
      createVenues:allowed.filter(v=>canStaff(actor,'settings:manage',v)),
      configuration:selected && canSchedule ? configuration(selected.id) : null,
      offers:live?.offers??[],global:{bookings:Number(global.n),guests:Number(global.guests),value:Number(global.total),
        paid:Number(global.paid),due:Number(global.due)},canChange:manageable};
    store.exec('COMMIT');
    return result;
  }catch(error){
    if(store.isTransaction)store.exec('ROLLBACK');
    throw error;
  }
}

export function changePublicZone(access:Access,input:Record<string,unknown>){
  const {show,zone,open,revision,request}=input;
  const reason=typeof input.reason==='string'?input.reason.trim():'';
  expectInput(typeof show==='number'&&Number.isSafeInteger(show)&&typeof revision==='number'&&Number.isSafeInteger(revision)&&
    typeof zone==='string'&&Object.hasOwn(zones,zone)&&typeof open==='boolean'&&
    typeof request==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(request)&&
    (input.reason===undefined||typeof input.reason==='string')&&reason.length<=500&&!reason.includes(String.fromCharCode(0))&&
    Object.keys(input).every(k=>['show','zone','open','revision','request','reason'].includes(k)),'Check the show and sales control.');
  const store=db();
  const fingerprint=createHash('sha256').update(JSON.stringify([access.user.id,show,zone,open,revision,reason])).digest('hex');
  return atomic(()=>{
    assertShow(access.user,'settings:manage',show);
    const row=store.prepare('SELECT '+showFields+' FROM shows WHERE id=?').get(show) as unknown as Row;
    expectInput(row&&Object.hasOwn(venues,row.venue)&&canChange(access.user,row),'This show cannot be changed.',409);
    expectInput(getEnabledSeatingZones(settings()).some(z=>z.id===zone),'This seating area is unavailable.',409);
    const previous=store.prepare(`SELECT id,json_extract(data,'$.fingerprint') fingerprint FROM events
      WHERE action IN ('show.zone-sales-closed','show.zone-sales-reopened') AND json_extract(data,'$.request')=?`).get(request);
    const stale='Sales controls changed. Refresh this show and review again.';
    if(previous){
      expectInput(previous.fingerprint===fingerprint&&previous.id===row.revision,stale,409);
      return {revision:row.revision,open,replay:true};
    }
    assertShowEditor(show);
    expectInput(revision===row.revision,stale,409);
    const current=JSON.parse(row.controls);
    const before=current[zone]!==false;
    if(before===open)return {revision,open,replay:false};
    current[zone]=open;
    audit(access.user.id,open?'show.zone-sales-reopened':'show.zone-sales-closed',String(show),
      {request,fingerprint,zone,before,open,current,reason,previous:revision});
    const result=store.prepare('SELECT '+calendarRevisionSql+' AS revision FROM shows WHERE id=?').get(show);
    return {revision:Number(result?.revision),open,replay:false};
  },access.checkFresh);
}
