import {
  bookingFailureReasonLabels,type BookingFailureJourney,type BookingFailureRecoveryReport,type BookingFailureTimelineEntry
} from '@/lib/bookingFailureRecovery';
import {expectInput,RequestError,todaySA,validDate} from './access';
import {bookingFailureJourney} from './booking-failures';
import {readPayments} from './calendar-financial';
import {venues,zones,type Actor,type Venue,type Zone} from './common';
import {db} from './db';
import {assertStaff,staffVenues} from './staff';

type Input=Record<string,string|string[]|undefined>;
type Entry=BookingFailureTimelineEntry & {hasQuote:boolean};
type Journey=Omit<BookingFailureJourney,'journeyId'|'timeline'> & {hasQuote:boolean;timeline:Entry[]};
type Report=Omit<BookingFailureRecoveryReport,'rows'> & {rows:Journey[]};
const day=86400000,pageSize=25,historyLimit=50;
const invalid='Choose valid report filters.';
const counts={abandoned:'abandoned_journeys',unresolved:'unresolved_journeys',recovered:'recovered_journeys'} as const;
const label=(zone:string|null)=>zone&&Object.hasOwn(zones,zone)?zones[zone as Zone]:null;
const iso=(time:number)=>new Date(time).toISOString();
function parse(actor:Actor,input:Input){
  assertStaff(actor,'analytics:read');
  const fields=['venue','from','to','performanceDate','zone','reason','page'];
  expectInput(Object.entries(input).every(([k,v])=>fields.includes(k)&&typeof v==='string'&&v.length<=48),invalid);
  const today=todaySA();
  const {venue='all',from=iso(Date.parse(today)-29*day).slice(0,10),to=today,performanceDate='',reason='all',page='0'}=input as Record<string,string>;
  const zone=Object.entries(zones).find(([,name])=>name===input.zone)?.[0]??input.zone??'all';
  expectInput(validDate(from)&&validDate(to)&&from<=to,'Choose a valid reporting date range.');
  expectInput(Date.parse(to)-Date.parse(from)<=92*day,'Booking failure reporting is limited to 93 days.');
  expectInput(!performanceDate||validDate(performanceDate),'Choose a valid performance date.');
  expectInput((venue==='all'||Object.hasOwn(venues,venue))&&(reason==='all'||Object.hasOwn(bookingFailureReasonLabels,reason))
    &&typeof zone==='string'&&(zone==='all'||Object.hasOwn(zones,zone))&&/^\d+$/.test(page)&&Number.isSafeInteger(Number(page)*pageSize),invalid);
  const permitted=staffVenues(actor,'analytics:read') as Venue[];
  if(venue!=='all')assertStaff(actor,'analytics:read',venue);
  const location=venue==='all'&&permitted.length===1?permitted[0]:venue;
  const filters={from,to,venue:location,zone,reason,performanceDate};
  return {filters,permitted,page:Number(page)};
}

type Failure={
  journey:string;venue:Venue;occurred:number;performance_date:string;show_id:number;zone:Zone|null;
  reason:string;status:number;guests:number|null;quoted:number|null;ref:string|null;
};
type Group=Failure & {
  attempts:number;first:number;requested:number;potential:number|null;bookingId:number|null;orderRef:string|null;
  actor:string|null;request:string|null;success:number;cancelled:number;paid:number;total:number;state:string;payment:string;
};

// A loose booking reference is never evidence. Re-bind a linked order to the
// original private journey, venue and creator, then reconcile every receipt
// against the same financial evidence as Ticket Sales, including R0 orders.
function linked(group:Group){
  return group.bookingId&&group.actor&&group.request&&group.orderRef&&/^ZNG-[A-Z0-9]{6}$/.test(group.orderRef)
    &&bookingFailureJourney({actor:group.actor,key:group.request},group.venue)===group.journey;
}
function verified(batch:Group[],accepted:Set<number>){
  if(!batch.length)return;
  try{
    readPayments(batch.map(row=>({id:String(row.bookingId),amountPaid:row.paid/100})));
    for(const row of batch)accepted.add(row.bookingId!);
  }catch(error){
    // Corrupt evidence cannot promote an unresolved attempt or prevent
    // independently proven journeys in the batch from being counted.
    if(!(error instanceof RequestError&&error.status===409))throw error;
    if(batch.length>1){
      const middle=Math.floor(batch.length/2);
      verified(batch.slice(0,middle),accepted);
      verified(batch.slice(middle),accepted);
    }
  }
}

function linkedOrder(tables:Set<string>){
  if(!['guest_orders','checkout_decisions','checkout_holds'].every(name=>tables.has(name)))
    return {fields:'NULL bookingId,0 success,0 cancelled',joins:''};
  const recoveries=tables.has('booking_recoveries');
  const recoveryId=recoveries?'r.booking_id':'NULL';
  const recovery=recoveries?'r.occurred>=g.first AND r.occurred<=:now':'0';
  return {
    fields:`b.id bookingId,b.ref orderRef,b.total,b.paid,b.status state,b.payment,o.actor,o.request,
      (b.status='cancelled' AND b.payment='cancelled' AND b.paid=0 AND d.outcome='cancelled'
        AND d.decided>=g.first AND d.decided<=:now AND d.gross=0
        AND NOT EXISTS(SELECT 1 FROM receipts p WHERE p.booking_id=b.id)) cancelled,
      (${recovery} AND b.archived=0 AND b.status IN ('confirmed','checked_in')
        AND b.total=b.paid+b.balance AND b.paid>=0 AND b.balance>=0
        AND ((b.payment='fully_paid' AND b.balance=0) OR (b.payment='deposit_paid' AND b.balance>0 AND b.paid>0))
        AND EXISTS(SELECT 1 FROM events e JOIN receipts p ON p.booking_id=b.id
          WHERE e.target=b.ref AND e.action='booking.created' AND e.actor=o.actor
            AND json_extract(e.data,'$.atVenue')=g.venue AND json_extract(e.data,'$.receipt')=p.id
            AND json_extract(e.data,'$.paid')=p.amount AND json_extract(e.data,'$.fee')=p.fee
            AND p.status IN ('deposit_paid','fully_paid'))) success`,
    joins:`${recoveries?'LEFT JOIN booking_recoveries r ON r.journey=g.journey':''}
      LEFT JOIN bookings b ON b.id=coalesce(${recoveryId},(SELECT id FROM bookings WHERE ref=g.linkedRef))
        AND g.referencesFound<=1 AND (g.linkedRef IS NULL OR b.ref=g.linkedRef)
        AND b.imported=0 AND b.source='online' AND json_extract(b.details,'$.bookingOrigin')='customer_public'
        AND EXISTS(SELECT 1 FROM shows s WHERE s.id=b.show_id AND s.venue=g.venue)
      LEFT JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref AND json_extract(o.summary,'$.kind')='booking'
      LEFT JOIN checkout_decisions d ON d.booking_id=b.id`
  };
}

// Phase 61 matches any one attempt against all selected filters, then
// includes every scoped retry in that date range. Values are maxima, never sums
// within a journey. Dedupe in SQL and stream bounded batches for reconciliation.
function snapshot(actor:Actor,input:Input){
  const {filters,permitted,page}=parse(actor,input);
  const {from,to,venue,zone,performanceDate,reason}=filters;
  const now=Date.now();
  const report:Report={from,to,asOf:iso(now),page,pageSize,summary:{
    failed_journeys:0,total_attempts:0,recovered_journeys:0,abandoned_journeys:0,unresolved_journeys:0,
    requested_guests:0,potential_value:0},rows:[]};
  const result={filters,permitted,report};
  const store=db();
  const tables=new Set(store.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(t=>String(t.name)));
  if(!tables.has('booking_failures'))return result;
  const evidence=linkedOrder(tables);
  const base=`SELECT f.* FROM booking_failures f WHERE f.venue IN (SELECT value FROM json_each(:allowed))
    AND f.occurred>=:start AND f.occurred<:end AND f.occurred<=:now
    AND f.reason IN (SELECT value FROM json_each(:reasons)) AND f.status BETWEEN 400 AND 599
    AND length(f.journey)=64 AND f.journey NOT GLOB '*[^a-f0-9]*'
    AND date(f.performance_date)=f.performance_date AND f.show_id>0`;
  const bounds={allowed:JSON.stringify(venue==='all'?permitted:[venue]),start:Date.parse(from+'T00:00:00+02:00'),
    end:Date.parse(to+'T00:00:00+02:00')+day,now,reasons:JSON.stringify(Object.keys(bookingFailureReasonLabels))};
  const grouped=store.prepare(`WITH base AS (${base}), grouped AS (
      SELECT journey,venue,min(occurred) first,count(*) attempts,max(guests) requested,max(quoted) potential,
        count(DISTINCT ref) referencesFound,max(ref) linkedRef
      FROM base GROUP BY journey,venue
      HAVING max((:performanceDate='' OR performance_date=:performanceDate)
        AND (:zone='all' OR zone=:zone) AND (:reason='all' OR reason=:reason))=1
    )
    SELECT f.*,g.first,g.attempts,g.requested,g.potential,${evidence.fields}
    FROM grouped g JOIN booking_failures f ON f.id=(
      SELECT id FROM booking_failures latest WHERE latest.journey=g.journey AND latest.venue=g.venue
        AND latest.occurred>=:start AND latest.occurred<:end AND latest.occurred<=:now
        AND latest.reason IN (SELECT value FROM json_each(:reasons)) AND latest.status BETWEEN 400 AND 599
        AND date(latest.performance_date)=latest.performance_date AND latest.show_id>0
      ORDER BY latest.occurred DESC,latest.id DESC LIMIT 1)
    ${evidence.joins} ORDER BY f.occurred DESC,f.id DESC`);
  const {summary}=report;
  const selected=new Map<string,Journey>();
  const journeys=new Set<string>();
  const key=(row:Failure)=>row.venue+':'+row.journey;
  let potentialCents=0;
  function accumulate(batch:Group[]){
    const proven=new Set<number>();
    verified(batch.filter(row=>row.success&&linked(row)),proven);
    for(const row of batch){
      const recovered=!!(row.success&&linked(row)&&proven.has(row.bookingId!));
      const outcome=recovered?'recovered':row.cancelled&&linked(row)?'abandoned':'unresolved';
      const offset=summary.failed_journeys++-page*pageSize;
      summary.total_attempts+=row.attempts;
      summary[counts[outcome]]++;
      summary.requested_guests+=row.requested??0;
      potentialCents+=row.potential??0;
      if(offset<0||offset>=pageSize)continue;
      const journey:Journey={venue:row.venue,firstFailedAt:iso(row.first),lastFailedAt:iso(row.occurred),
        latestFailureReason:row.reason,failedAttempts:row.attempts,performanceId:String(row.show_id),performanceDate:row.performance_date,
        seatingZone:label(row.zone),outcome,potentialValue:(row.potential??0)/100,hasQuote:row.potential!==null,requestedGuests:row.requested??0,
        successfulBookingReference:recovered?row.orderRef:null,bookingStatus:recovered?row.state:null,paymentStatus:recovered?row.payment:null,
        amountPaid:recovered?row.paid/100:0,totalAmount:recovered?row.total/100:0,timeline:[]};
      report.rows.push(journey);
      selected.set(key(row),journey);
      journeys.add(row.journey);
    }
  }
  const batch:Group[]=[];
  for(const record of grouped.iterate({...bounds,zone,performanceDate,reason})){
    batch.push(record as unknown as Group);
    if(batch.length===100)accumulate(batch.splice(0));
  }
  accumulate(batch);
  expectInput(Number.isSafeInteger(potentialCents),'Quoted total could not be verified.',409);
  summary.potential_value=potentialCents/100;
  if(!selected.size)return result;
  const timeline=store.prepare(`WITH attempts AS (
    SELECT *,row_number() OVER(PARTITION BY journey,venue ORDER BY occurred DESC,id DESC) ordinal
    FROM (${base} AND journey IN (SELECT value FROM json_each(:selected))))
    SELECT * FROM attempts WHERE ordinal<=:limit ORDER BY occurred,id`);
  for(const raw of timeline.iterate({...bounds,selected:JSON.stringify([...journeys]),limit:historyLimit})){
    const row=raw as unknown as Failure,journey=selected.get(key(row));
    if(!journey||row.venue!==journey.venue)continue;
    journey.timeline.push({at:iso(row.occurred),bookingReference:row.ref===journey.successfulBookingReference?row.ref:null,
      failureReason:row.reason,performanceDate:row.performance_date,performanceId:String(row.show_id),
      quotedValue:(row.quoted??0)/100,hasQuote:row.quoted!==null,requestedGuests:row.guests??0,seatingZone:label(row.zone),
      statusCode:row.status,venue:row.venue});
  }
  return result;
}

export function failureReport(actor:Actor,input:Input){
  const store=db();
  store.exec('BEGIN');
  try{
    const result=snapshot(actor,input);
    store.exec('COMMIT');
    return result;
  }catch(error){
    if(store.isTransaction)store.exec('ROLLBACK');
    throw error;
  }
}
