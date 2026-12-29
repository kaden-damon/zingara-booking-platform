import {percentage,type WebsiteConversionDailyRow} from '@/lib/websiteConversionAnalytics';
import {calculatePayFastTransactionAmounts} from '@/lib/payfast/transactionFee';
import type {ManagementAnalyticsPayment} from '@/lib/managementAnalytics';
import {type Access,expectInput,RequestError,todaySA,validDate} from './access';
import {syntheticCustomer} from './acquisition';
import {readPayments} from './calendar-financial';
import {venues,type Venue} from './common';
import {db} from './db';
import {overrideDue} from './expired-order';
import {verifyFloorExcess} from './floor-pricing';
import {activeReceiptSql} from './receipt-evidence';
import {assertStaff,staffVenues} from './staff';
import {holdProof,qaFunnelEnabled,websiteEvents} from './website-events';

const day=86400000;
const stale='Review the original online checkout and receipt evidence.';
const isoDay=(time:number)=>new Date(time).toISOString().slice(0,10);
type Daily=Pick<WebsiteConversionDailyRow,'report_date'|'completed_bookings'|'completed_guests'|
  'completed_booking_value'|'active_incomplete_bookings'|'abandoned_holds'>;
const empty=()=>({completed_bookings:0,completed_guests:0,completed_booking_value:0,
  active_incomplete_bookings:0,abandoned_holds:0});
const unavailableEvents={visitors:null,sessions:null,site_views:null,recorded_journey_starts:null,
  performance_selected:null,seating_selected:null,guest_details_reached:null,payment_started:null};

function filters(access:Access,input:unknown){
  assertStaff(access.user,'analytics:read');
  expectInput(input&&typeof input==='object'&&!Array.isArray(input)&&Object.entries(input).every(([k,v])=>
    ['from','to','venue'].includes(k)&&typeof v==='string'&&v.length<=16),'Check the report filters.');
  const params=input as Record<string,string>,today=todaySA();
  const from=params.from||isoDay(Date.parse(today)-29*day),to=params.to||today;
  const location=params.venue||'all';
  expectInput(validDate(from)&&validDate(to)&&from<=to,'Choose a valid reporting date range.');
  expectInput(Date.parse(to)-Date.parse(from)<=30*day,'Website conversion reporting is limited to 31 days.');
  expectInput(location==='all'||Object.hasOwn(venues,location),'Choose a valid venue.');
  if(location!=='all')assertStaff(access.user,'analytics:read',location);
  const scope=staffVenues(access.user,'analytics:read');
  const locations=location==='all'?scope:[location];
  return {from,to,locations,venue:locations.length===1?locations[0] as Venue:'all' as const};
}

// 20260930113000 groups the booking by creation day in SAST and current
// performance venue. Its other events have separate consent and identity
// requirements. Never turn a review, hold or payment into a website visit.
function orders({from,to,locations}:ReturnType<typeof filters>){
  const store=db();
  const tables=new Set(store.prepare(`SELECT name FROM sqlite_schema WHERE type='table' AND name IN
    ('checkout_decisions','checkout_holds','guest_orders','checkout_reinstatements')`).all().map(t=>t.name));
  const cohort=`FROM bookings b JOIN shows s ON s.id=b.show_id
    WHERE b.imported=0 AND b.source='online' AND json_extract(b.details,'$.bookingOrigin')='customer_public'
      AND s.venue IN (SELECT value FROM json_each(?)) AND date(b.created,'+2 hours') BETWEEN ? AND ?`;
  const args=[JSON.stringify(locations),from,to];
  if(!['checkout_decisions','checkout_holds','guest_orders'].every(name=>tables.has(name))){
    expectInput(!store.prepare('SELECT 1 '+cohort+' LIMIT 1').get(...args),stale,409);
    return [];
  }
  return store.prepare(`WITH cohort AS (
      SELECT b.id,b.ref,b.status,b.archived,b.payment,b.guests,b.paid,b.total,b.balance,b.show_id,
        date(b.created,'+2 hours') day,s.venue,json_extract(b.details,'$.customer.name') name,
        json_extract(b.details,'$.customer.email') email ${cohort}
    ), closures AS (
      SELECT e.target,e.action,json_extract(e.data,'$.supersededBy') replacement
      FROM events e JOIN cohort c ON c.ref=e.target WHERE e.actor='local-checkout'
        AND e.action IN ('checkout.expired','checkout.failed','checkout.cancelled')
        AND json_extract(e.data,'$.booking')=c.id
    )
    SELECT c.*,CASE WHEN json_valid(o.summary) THEN o.summary END summary,
      ${qaFunnelEnabled()?'o.request,o.fingerprint,':''}
      h.started,h.expires,h.due,h.fee,d.outcome,d.decided,d.gross,x.action,
      ${tables.has('checkout_reinstatements')?'u.booking_id':'NULL'} restored,
      (SELECT count(*) FROM receipts WHERE booking_id=c.id${activeReceiptSql()}) receipts
    FROM cohort c LEFT JOIN guest_orders o ON o.booking_id=c.id AND o.ref=c.ref
    LEFT JOIN checkout_holds h ON h.booking_id=c.id LEFT JOIN checkout_decisions d ON d.booking_id=c.id
    LEFT JOIN closures x ON x.target=c.ref
    ${tables.has('checkout_reinstatements')?'LEFT JOIN checkout_reinstatements u ON u.booking_id=c.id':''}
    WHERE x.replacement IS NULL`).all(...args);
}

type Payment=Pick<ManagementAnalyticsPayment,'bookingId'|'amount'>;
function snapshot(access:Access,input:unknown,verified:Payment[]){
  const params=filters(access,input),{from,to,venue}=params;
  const dates=new Map<string,Daily>();
  for(let t=Date.parse(from);t<=Date.parse(to);t+=day){
    const report_date=isoDay(t);
    dates.set(report_date,{report_date,...empty()});
  }
  const seen=new Set<number>();
  const holds=new Map<string,boolean>();
  const paid:{id:string;amountPaid:number;count:number}[]=[];
  for(const row of orders(params)){
    if(syntheticCustomer(String(row.name??''),String(row.email??'')))continue;
    const id=Number(row.id),bucket=dates.get(String(row.day));
    const summary=row.summary&&JSON.parse(String(row.summary));
    expectInput(bucket&&!seen.has(id)&&typeof row.name==='string'&&row.name.trim()&&
      typeof row.email==='string'&&row.email.trim()&&summary?.kind==='booking'&&
      summary.showId===row.show_id&&summary.venue===row.venue&&summary.guests===row.guests&&summary.total===row.total&&
      [row.guests,row.paid,row.total,row.balance].every(n=>Number.isSafeInteger(n)&&Number(n)>=0)&&
      Number(row.guests)>0&&(Number(row.paid)+Number(row.balance)===row.total||
        Number(row.paid)>Number(row.total)&&verifyFloorExcess(id)),stale,409);
    seen.add(id);
    if(row.request&&row.fingerprint&&row.started&&Number(row.due)>0)
      holds.set(holdProof(row.request,row.fingerprint,row.started),row.payment==='fully_paid'||row.payment==='deposit_paid');
    if(row.payment==='fully_paid'||row.payment==='deposit_paid'){
      expectInput(row.receipts&&(row.payment==='fully_paid'?row.balance===0:Number(row.paid)>0&&Number(row.balance)>0),stale,409);
      paid.push({id:String(id),amountPaid:Number(row.paid)/100,count:Number(row.receipts)});
      bucket.completed_bookings++;
      bucket.completed_guests+=Number(row.guests);
      bucket.completed_booking_value+=Number(row.total);
      continue;
    }
    expectInput(!row.receipts&&row.paid===0&&row.total===row.balance&&row.due===summary.payment&&
      row.fee===summary.fee&&Number.isSafeInteger(row.due)&&Number(row.due)>0&&
      Number.isSafeInteger(summary.balance)&&summary.balance>=0&&summary.balance+summary.payment===row.total&&
      Math.round(calculatePayFastTransactionAmounts(summary.payment/100).transactionFeeAmount*100)===row.fee&&
      Number(row.expires)>Number(row.started),stale,409);
    if(row.restored){
      expectInput(row.status==='confirmed'&&row.payment==='pending_payment'&&overrideDue(id)===row.due,stale,409);
    }else if(row.archived||row.status==='cancelled'){
      expectInput(row.status==='cancelled'&&row.archived===1&&row.gross===0&&row.action==='checkout.'+row.outcome,stale,409);
      // Release abandonment requires pending payment. Explicit failures and
      // cancellations have a different payment state and remain incomplete.
      if(row.payment==='pending_payment'){
        expectInput(row.outcome==='expired'&&Number(row.decided)>=Number(row.expires),stale,409);
        bucket.abandoned_holds++;
        continue;
      }
      expectInput(row.payment==='cancelled'&&(row.outcome==='failed'||row.outcome==='cancelled')&&
        Number(row.decided)>=Number(row.started),stale,409);
    }else{
      expectInput(!row.action&&row.payment==='pending_payment'&&row.status==='pending_payment'&&(row.outcome===null||
        row.outcome==='approved'&&Number(row.decided)>=Number(row.started)&&Number(row.decided)<Number(row.expires)&&
        row.gross===Number(row.due)+Number(row.fee)),stale,409);
    }
    bucket.active_incomplete_bookings++;
  }

  // The parent management read may already have verified these receipts in
  // this read transaction. Performance, status and source filters can leave
  // other online orders for the independent website cohort to verify.
  const receipts=new Map<string,{count:number;amount:number}>();
  function include(payment:Payment){
    const value=receipts.get(payment.bookingId)??{count:0,amount:0};
    value.count++;
    value.amount+=Math.round(payment.amount*100);
    receipts.set(payment.bookingId,value);
  }
  verified.forEach(include);
  readPayments(paid.filter(p=>!receipts.has(p.id))).forEach(include);
  for(const p of paid){
    const actual=receipts.get(p.id);
    expectInput(actual&&actual.count===p.count&&actual.amount===Math.round(p.amountPaid*100),stale,409);
  }
  const totals=empty(),daily=[...dates.values()];
  for(const row of daily){
    for(const field of Object.keys(totals) as (keyof typeof totals)[])totals[field]+=row[field];
    row.completed_booking_value/=100;
  }
  expectInput(Number.isSafeInteger(totals.completed_booking_value),stale,409);
  totals.completed_booking_value/=100;
  const denominator=totals.completed_bookings+totals.active_incomplete_bookings+totals.abandoned_holds;
  const observed=websiteEvents(from,to,params.locations,holds);
  const measured=observed?.payments;
  const rate=(begin:string|null|undefined,count:number|undefined)=>measured&&begin&&count&&
    from>=isoDay(Date.parse(begin)+7200000)?percentage(measured.completed,count):null;
  return {from,to,venue,asOf:new Date().toISOString(),
    daily:daily.map(d=>({...d,...unavailableEvents,...observed?.countsByDay.get(d.report_date),
      payment_started:measured?.startsByDay.get(d.report_date)??null})),
    totals:{...totals,...unavailableEvents,...observed?.countsByDay.get('period'),
      payment_started:measured?.starts??null,payment_completed:measured?.completed??null,
      visitor_completed_bookings:measured?.completed??null,session_completed_bookings:measured?.completed??null},
    holdAbandonment:percentage(totals.abandoned_holds,denominator),denominator,
    visitorConversion:rate(observed?.visitorTrackingAvailableFrom,observed?.countsByDay.get('period')?.visitors),
    sessionConversion:rate(observed?.sessionTrackingAvailableFrom,observed?.countsByDay.get('period')?.sessions),
    paymentCompletion:measured?percentage(measured.completed,measured.starts):null,
    visitorTrackingAvailableFrom:observed?.visitorTrackingAvailableFrom??null,
    sessionTrackingAvailableFrom:observed?.sessionTrackingAvailableFrom??null,
    legacyFunnelAvailableFrom:observed?.legacyFunnelAvailableFrom??null,
    trafficScope:observed?'fictional-qa' as const:null,devices:observed?.devices??null,
    sources:observed?.sources??null,campaigns:observed?.campaigns??null};
}

export function websiteConversion(access:Access,input:unknown){
  const store=db();
  access.check();
  store.exec('BEGIN');
  try{
    const report=snapshot(access,input,[]);
    store.exec('COMMIT');
    access.check();
    return {report};
  }catch(error){
    if(store.isTransaction)store.exec('ROLLBACK');
    throw error;
  }
}

// Keep a wide management range usable even when the conversion panel cannot
// use it. Never absorb an access denial or change the requested period.
export function managementConversion(access:Access,input:unknown,verified:Payment[]){
  expectInput(db().isTransaction,stale,409);
  try{return {report:snapshot(access,input,verified)}}
  catch(error){
    if(!(error instanceof RequestError)||![400,409].includes(error.status))throw error;
    return {error:error.status===409?stale:error.message};
  }
}
