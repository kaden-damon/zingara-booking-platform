import {
  calculateDailyAnalytics,dailyAnalyticsFilename,dailyAnalyticsSeriesStart,getDailyAnalyticsWindow,
  restoreDailyAnalyticsBookingAtCutoff,type DailyAnalyticsInput,type DailyAnalyticsBookingCandidate,
  type DailyAnalyticsReport,type DailyAnalyticsVenue,type DailyAnalyticsBookingAuditEvidence,
} from '@/lib/dailyAnalytics';
import {expectInput,RequestError,todaySA,validDate,type Access} from './access';
import {generateReport} from './calendar-report';
import {readPayments} from './calendar-financial';
import {verifyStaffSale} from './staff-sale-proof';
import {assertStaff,staffVenues} from './staff';
import {db,atomic,audit} from './db';
import {zones,type Venue} from './common';

const stale='The historical evidence for this day could not be reconciled. Review the bookings and receipts.';
const valid=(value:unknown)=>expectInput(value,stale,409);
const message='Select a completed reporting date and a valid venue.';

function parse(access:Access,input:unknown){
  assertStaff(access.user,'analytics:read');
  expectInput(input&&typeof input==='object'&&!Array.isArray(input)&&Object.entries(input).every(([k,v])=>
    (k==='date'||k==='venue')&&typeof v==='string'&&v.length<=20),message);
  const last=new Date(Date.parse(todaySA())-86400000).toISOString().slice(0,10);
  const {date=last,venue='all'}=input as Record<string,string>;
  expectInput(venue==='all'||venue==='cape-town'||venue==='johannesburg',message);
  const permitted=staffVenues(access.user,'analytics:read') as Venue[];
  if(venue!=='all')assertStaff(access.user,'analytics:read',venue);
  const locations:Venue[]=venue==='all'?permitted:[venue];
  const selected:DailyAnalyticsVenue=locations.length===1?locations[0]:venue;
  try{
    const range=getDailyAnalyticsWindow(date);
    return {range,locations,permitted,selected:{date,venue:selected},first:dailyAnalyticsSeriesStart,last};
  }catch(error){throw new RequestError(error instanceof Error?error.message:message)}
}
type Parameters=ReturnType<typeof parse>;
type Event={id:number;action:string;at:string;data:string;reason:string|null};

// Select the venue as it stood at midnight before reading a contact or
// resolving any receipts. A later move cannot grant yesterday's report.
function orders({locations,range,selected}:Parameters,tables:Set<string>){
  const has=(table:string)=>tables.has(table);
  const {startInclusive:start,endExclusive:end}=range;
  const native=db().prepare(`WITH boundary AS (SELECT ? start,? end,? day,? ms,? stop),
    paid AS (
      SELECT b.id FROM events e JOIN bookings b ON b.ref=e.target,boundary
        WHERE e.action IN ('booking.settled','booking.created') AND
          (json_extract(e.data,'$.received')=day OR
           strftime('%Y-%m-%dT%H:%M:%fZ',e.created)>=start AND strftime('%Y-%m-%dT%H:%M:%fZ',e.created)<end)
      ${has('checkout_decisions')?`UNION SELECT booking_id FROM checkout_decisions,boundary
        WHERE outcome='approved' AND decided>=ms AND decided<stop`:''}
      ${has('balance_actions')?`UNION SELECT r.booking_id FROM balance_actions a JOIN receipts r ON r.id=a.receipt,boundary
        WHERE a.action='pay' AND a.at>=ms AND a.at<stop`:''}
    ),
    history AS (
      SELECT b.*,strftime('%Y-%m-%dT%H:%M:%fZ',b.created) stamp,
        coalesce((SELECT json_extract(e.data,'$.before.show') FROM events e
          WHERE e.target=b.ref AND e.action='booking.show-transfer' AND strftime('%Y-%m-%dT%H:%M:%fZ',e.created)>=end
          ORDER BY e.id LIMIT 1),b.show_id) historical
      FROM bookings b,boundary WHERE b.imported=0
        AND ((strftime('%Y-%m-%dT%H:%M:%fZ',b.created)>=start AND strftime('%Y-%m-%dT%H:%M:%fZ',b.created)<end)
          OR b.id IN paid)
    )
    SELECT b.id,b.ref,b.stamp,b.status,b.archived,b.show_id,b.zone,b.total,b.payment,b.paid,b.guests,b.customer_id,b.source,
      b.historical,s.venue,s.date,s.time,json_extract(b.details,'$.bookingOrigin') origin,
      json_extract(b.details,'$.customer.name') name,json_extract(b.details,'$.customer.phone') phone,
      json_extract(b.details,'$.customer.email') email,
      (SELECT count(*) FROM tickets WHERE booking_id=b.id) tickets,
      (SELECT count(*) FROM receipts WHERE booking_id=b.id AND status IN ('fully_paid','deposit_paid')) receipts,
      ${has('guest_orders')?`(SELECT o.summary FROM guest_orders o WHERE o.booking_id=b.id AND o.ref=b.ref)`:'NULL'} summary,
      ${has('checkout_holds')?`h.started,h.due,h.fee`:'NULL started,NULL due,NULL fee'}
    FROM history b LEFT JOIN shows s ON s.id=b.historical
    ${has('checkout_holds')?'LEFT JOIN checkout_holds h ON h.booking_id=b.id':''}
    WHERE s.venue IN (SELECT value FROM json_each(?)) OR s.id IS NULL
    ORDER BY b.id`).all(start,end,selected.date,Date.parse(start),Date.parse(end),JSON.stringify(locations));
  for(const row of native)valid(row.venue&&row.stamp&&Number.isSafeInteger(row.paid)&&Number(row.paid)>=0);
  return native;
}
type Order=ReturnType<typeof orders>[number];
function history(refs:string[],tables:Set<string>){
  const events=new Map<string,Event[]>();
  if(!refs.length)return events;
  const rows=db().prepare(`WITH changes AS (
    SELECT e.id,e.action,e.target,e.data,e.created,b.id booking,
      row_number() OVER(PARTITION BY e.target,e.action ORDER BY e.id) sequence
    FROM events e JOIN bookings b ON b.ref=e.target WHERE e.target IN (SELECT value FROM json_each(?))
      AND e.action IN ('booking.created','booking.show-transfer','booking.zone-change','booking.guests-amended',
        'booking.cancel','booking.reinstated','booking.tickets-restored','checkout.failed','checkout.cancelled','checkout.expired')
    ), reasons AS (
      SELECT NULL booking_id,NULL reason,0 sequence
      ${tables.has('cancellations')?'UNION ALL SELECT booking_id,reason,1 FROM cancellations':''}
      ${tables.has('subsequent_cancellations')?`UNION ALL SELECT booking_id,reason,
        row_number() OVER(PARTITION BY booking_id ORDER BY id)+1 FROM subsequent_cancellations`:''}
    )
    SELECT e.id,e.action,e.target,e.data,strftime('%Y-%m-%dT%H:%M:%fZ',e.created) at,r.reason
    FROM changes e LEFT JOIN reasons r ON e.action='booking.cancel' AND e.booking=r.booking_id AND e.sequence=r.sequence
    ORDER BY e.id DESC`).all(JSON.stringify(refs));
  for(const row of rows){
    const ref=String(row.target),prior=events.get(ref)??[];
    valid(row.at);
    prior.push({id:Number(row.id),action:String(row.action),at:String(row.at),data:String(row.data),
      reason:row.reason===null?null:String(row.reason)});
    events.set(ref,prior);
  }
  return events;
}

function addBooking(input:DailyAnalyticsInput,b:Order,events:Event[],cutoff:string){
  const id=String(b.id),ref=String(b.ref);
  const created=String(b.stamp),name=String(b.name??'').trim(),email=String(b.email??'').trim().toLowerCase();
  const summary=b.summary&&JSON.parse(String(b.summary));
  valid(summary?.kind==='booking'&&summary.showId===b.show_id&&summary.guests===b.guests&&
    Number.isSafeInteger(b.guests)&&Number(b.guests)>0&&Number.isSafeInteger(b.total)&&Number(b.total)>=0&&
    name&&validDate(String(b.date))&&Object.hasOwn(zones,String(b.zone)));
  // guest.placeGuest creates a fresh customer in the same transaction as
  // each native public booking. A CRM reassignment doesn't alter that fact.
  const candidate:DailyAnalyticsBookingCandidate={
    bookingOrigin:'customer_public',bookingSource:'online',createdAt:created,customerCreatedAt:created,
    customerHasCompleteContact:name.split(/\s+/).length>=2&&!!email&&!!String(b.phone??'').trim(),
    customerIsSynthetic:/^(test|demo|qa)(\s+(test|demo|qa))?$/i.test(name)||
      /(^|[.+_-])(test|demo|qa)([.+_@-]|$)/.test(email)||email.endsWith('@example.com'),
    customerId:String(b.customer_id),bookingReference:ref,id,showId:String(b.show_id),section:String(b.zone),
    guestCount:Number(b.guests),totalAmount:Number(b.total)/100,archivedAt:null,
  };
  const audits:DailyAnalyticsBookingAuditEvidence[]=[];
  let issued=0,allTickets=0,archived=false,show=b.show_id,zone=b.zone,count=b.guests;
  for(const event of events){
    const {at,action}=event,data=JSON.parse(event.data);
    const prior=at<cutoff;
    const change=(field:string,value:string|number)=>audits.push({beforeValues:{[field]:value},bookingId:id,
      changedFields:[field],createdAt:at});
    if(action==='booking.show-transfer'){
      valid(data.after?.show===show&&Number.isSafeInteger(data.before?.show));
      show=data.before.show;
      change('show_id',String(show));
    }
    if(action==='booking.zone-change'){
      valid(data.to===zone&&Object.hasOwn(zones,data.from));
      zone=data.from;
      change('section',String(zone));
    }
    if(action==='booking.guests-amended'){
      valid(data.after?.guests===count&&Number.isSafeInteger(data.before?.guests)&&Array.isArray(data.issued));
      count=data.before.guests;
      change('guest_count',Number(count));
      allTickets+=data.issued.length;
      if(prior)issued+=data.issued.length;
    }
    if(action==='booking.created'||action==='booking.tickets-restored'){
      valid(data.show===show&&data.guests===count);
      allTickets+=Number(count);
      if(prior)issued+=Number(count);
    }
    if(action.startsWith('checkout.')){
      archived=true;
      if(prior&&!events.some(e=>e.action==='booking.reinstated'&&e.id>event.id&&e.at<cutoff))candidate.archivedAt=at;
    }
    if(action==='booking.cancel'||action==='booking.reinstated'){
      valid(action!=='booking.cancel'||event.reason);
      input.lifecycleEvents.push({bookingId:id,createdAt:at,reason:event.reason,
        toStatus:action==='booking.cancel'?'cancelled':'confirmed'});
    }
  }
  const restored=restoreDailyAnalyticsBookingAtCutoff(candidate,audits,cutoff);
  valid(restored.showId===String(b.historical)&&allTickets===b.tickets&&(!b.archived||archived));
  input.audits.push(...audits);
  input.shows.push({id:restored.showId,name:'',venue:String(b.venue),time:String(b.time),date:String(b.date)});
  input.bookings.push(candidate);
  return issued;
}

function snapshot(params:Parameters){
  const {range:{startInclusive:start,endExclusive:end},selected}=params;
  const store=db();
  const tables=new Set(store.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(t=>String(t.name)));
  const rows=orders(params,tables);
  const input:DailyAnalyticsInput={reportDate:selected.date,venue:selected.venue,bookings:[],audits:[],payments:[],
    receivedPayments:[],lifecycleEvents:[],shows:[],communications:0,tickets:0,walletRegistrations:0,excludedOtherActivity:0};
  const candidates=rows.filter(r=>String(r.stamp)>=start&&String(r.stamp)<end);
  const cohort=candidates.filter(r=>r.source==='online'&&r.origin==='customer_public');
  input.excludedOtherActivity=candidates.length-cohort.length;
  const ledger=history(cohort.map(b=>String(b.ref)),tables);
  const issued=new Map(cohort.map(b=>[String(b.ref),addBooking(input,b,ledger.get(String(b.ref))??[],end)]));
  const payable=rows.filter(r=>r.paid||r.receipts);
  const byId=new Map(rows.map(b=>[String(b.id),b]));
  for(const b of payable)if(b.source==='admin')verifyStaffSale(Number(b.id),true);
  const receipts=readPayments(payable.map(b=>({id:String(b.id),amountPaid:Number(b.paid)/100})));
  const initial=new Set<string>();
  const eft=receipts.some(r=>r.method==='eft')?new Map(store.prepare(`SELECT json_extract(e.data,'$.receipt') id,
    strftime('%Y-%m-%dT%H:%M:%fZ',e.created) at FROM events e WHERE action='booking.settled'
      AND json_extract(e.data,'$.receipt') IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(receipts.filter(p=>p.method==='eft').map(p=>Number(p.id)))).map(r=>[String(r.id),String(r.at)])):new Map<string,string>();
  for(const receipt of receipts){
    const b=byId.get(receipt.bookingId)!;
    const first=receipt.paymentType!=='balance';
    if(first)initial.add(receipt.bookingId);
    const completed=new Date(receipt.processedAt??receipt.createdAt).toISOString();
    // EFT has a recorded date only. Its immutable audit timestamp supplies
    // the entry time. Never display a noon marker as a transaction time.
    const recorded=receipt.method==='eft'?eft.get(receipt.id):
      first&&b.started?new Date(Number(b.started)).toISOString():completed;
    expectInput(recorded&&Number.isFinite(Date.parse(recorded)),stale,409);
    const evidence={...receipt,bookingReference:String(b.ref),bookingCreatedAt:String(b.stamp),
      transactionFeeAmount:receipt.transactionFeeAmount??0,providerGrossAmount:receipt.providerGrossAmount??0,
      createdAt:recorded,processedAt:completed};
    if(completed>=start&&completed<end)input.receivedPayments.push(evidence);
    if(issued.has(String(b.ref)))input.payments.push(evidence);
  }
  for(const b of cohort)if(!initial.has(String(b.id))&&b.started&&new Date(Number(b.started)).toISOString()<end){
    valid(Number.isSafeInteger(b.due)&&Number(b.due)>0&&Number.isSafeInteger(b.fee));
    input.payments.push({id:'hold-'+b.id,bookingReference:String(b.ref),bookingId:String(b.id),bookingCreatedAt:String(b.stamp),
      amount:Number(b.due)/100,transactionFeeAmount:Number(b.fee)/100,providerGrossAmount:0,
      createdAt:new Date(Number(b.started)).toISOString(),processedAt:null,paymentStatus:'pending_payment',
      method:null,paymentType:Number(b.due)<Number(b.total)?'deposit':'full_payment'});
  }
  const report=calculateDailyAnalytics(input);
  const refs=report.bookingRows.map(b=>b.bookingReference);
  report.operations.tickets=refs.reduce((sum,ref)=>sum+issued.get(ref)!,0);
  if(refs.length)report.operations.communications=Number(store.prepare(`SELECT count(*) n FROM outbox o JOIN bookings b ON o.booking_id=b.id
    WHERE b.ref IN (SELECT value FROM json_each(?)) AND strftime('%Y-%m-%dT%H:%M:%fZ',o.created)<?`).get(JSON.stringify(refs),end)?.n);
  return report;
}

function preview(report:DailyAnalyticsReport){
  const {dayNumber,reportDate,summary,payments,operations,excluded}=report;
  function strongest<T extends {grossValue:number;bookings:number}>(rows:T[]){
    return rows.filter(row=>row.bookings>0).sort((a,b)=>b.grossValue-a.grossValue||b.bookings-a.bookings)[0]??null;
  }
  return {dayNumber,reportDate,venue:report.venue,filename:dailyAnalyticsFilename(report),summary,payments,excluded,
    operations:{tickets:operations.tickets,queued:operations.communications,walletRegistrations:null},
    strongestPerformance:strongest(report.showRows),strongestSeating:strongest(report.seatingRows)};
}

export async function dailyAnalytics(access:Access,input:unknown){
  const params=parse(access,input);
  const report=await generateReport(access,'daily-analytics-preview',{venues:params.locations},
    ()=>preview(snapshot(params)),async result=>result);
  const {selected,first,last,permitted}=params;
  return {report,selected,first,last,permitted};
}

export async function dailyExport(access:Access,input:unknown){
  const params=parse(access,input);
  const result=await generateReport(access,'daily-analytics',{venues:params.locations},()=>snapshot(params),async report=>{
    const {dailyWorkbook}=await import('./daily-workbook');
    return {name:dailyAnalyticsFilename(report),bytes:await dailyWorkbook(report),count:report.summary.totalBookings};
  });
  atomic(()=>{
    for(const venue of params.locations)assertStaff(access.user,'analytics:read',venue);
    audit(access.user.id,'analytics.daily_exported','daily-analytics',
      {...params.selected,bookings:result.count});
  },access.checkFresh);
  return {name:result.name,bytes:result.bytes};
}
