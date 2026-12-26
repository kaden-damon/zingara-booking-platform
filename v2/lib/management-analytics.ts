import {calculateManagementAnalytics,getShowWeekday,type ManagementAnalyticsDataset} from '@/lib/managementAnalytics';
import {seatingZones} from '@/lib/zingaraDemo';
import {settings} from './availability';
import {type Access,expectInput,validDate} from './access';
import type {Venue} from './common';
import {db} from './db';
import {parseForecast,reportBookings} from './forecast';
import {managementConversion} from './website-conversion';

type Dataset=ManagementAnalyticsDataset;

// A native Standard checkout inserts its own customer in the very same
// transaction. An imported sale, subsequent CRM link or contract does not.
function profiles(bookings:Dataset['bookings'],locations:Venue[]){
  if(!bookings.length)return [];
  const store=db();
  const crm=store.prepare("SELECT count(*) n FROM sqlite_schema WHERE name IN ('customer_profiles','crm_booking_owner')").get()?.n===2;
  const byId=new Map(bookings.map(b=>[b.id,b]));
  const id=crm?'l.customer_id':'b.customer_id';
  const rows=store.prepare(`SELECT b.id booking_id,${id} customer,
    ${crm?"strftime('%Y-%m-%dT%H:%M:%fZ',p.created) profile,":'NULL profile,'}
    ${id}=b.customer_id AND b.imported=0 AND b.source IN ('admin','online')
      AND coalesce(json_extract(b.details,'$.customerMatch'),'new')='new' native,
    ${crm?`CASE WHEN p.data IS NOT NULL THEN
      length(trim(json_extract(p.data,'$.email')))>0 AND length(trim(json_extract(p.data,'$.mobile')))>0
        AND instr(trim(json_extract(p.data,'$.name')),' ')>0 ELSE`:''}
    length(trim(json_extract(b.details,'$.customer.email')))>0 AND length(trim(json_extract(b.details,'$.customer.phone')))>0
      AND instr(trim(json_extract(b.details,'$.customer.name')),' ')>0 ${crm?'END':''} complete
    FROM bookings b ${crm?`JOIN crm_booking_owner l ON l.booking_id=b.id LEFT JOIN customer_profiles p ON p.customer=l.customer_id
      AND (p.venue IS NULL OR p.venue IN (SELECT value FROM json_each(?)))`:''}
    WHERE b.id IN (SELECT value FROM json_each(?))`)
    .all(...(crm?[JSON.stringify(locations)]:[]),JSON.stringify(bookings.map(b=>Number(b.id))));
  const customers=new Map<string,Dataset['customers'][number]>();
  for(const row of rows){
    const booking=byId.get(String(row.booking_id))!;
    booking.customerId=String(row.customer);
    const createdAt=row.profile||(row.native?booking.createdAt:null);
    if(!createdAt)continue;
    customers.set(booking.customerId,{id:booking.customerId,createdAt:String(createdAt),hasCompleteContact:!!row.complete});
  }
  return [...customers.values()];
}

export function managementAnalytics(access:Access,input:unknown){
  access.check();
  expectInput(input&&typeof input==='object'&&!Array.isArray(input)&&!Object.hasOwn(input,'scope'),'Check the report filters.');
  const {bookingCreatedFrom='',bookingCreatedTo='',...dimensions}=input as Record<string,unknown>;
  expectInput(typeof bookingCreatedFrom==='string'&&typeof bookingCreatedTo==='string'&&
    (!bookingCreatedFrom||validDate(bookingCreatedFrom))&&(!bookingCreatedTo||validDate(bookingCreatedTo))&&
    (!bookingCreatedFrom||!bookingCreatedTo||bookingCreatedFrom<=bookingCreatedTo),'Select a valid booking date range.');
  const activity={bookingCreatedFrom,bookingCreatedTo};
  const store=db();
  store.exec('BEGIN');
  try{
    const {selected,permitted,locations,filters}=parseForecast(access.user,{...dimensions,scope:'all'});
    const options=store.prepare(`SELECT id,date,time,venue,status FROM shows WHERE venue IN (SELECT value FROM json_each(?))
      ORDER BY date,time,id`).all(JSON.stringify(permitted)).map(row=>({id:String(row.id),date:String(row.date),
      time:String(row.time),venue:row.venue as Venue,status:row.status==='sold-out'?'sold_out':String(row.status),name:''}));
    expectInput(!filters.performanceId||options.some(s=>s.id===filters.performanceId&&locations.includes(s.venue)),
      'Choose a performance at the selected venue.');
    const shows=options.filter(s=>locations.includes(s.venue)&&(!filters.performanceId||s.id===filters.performanceId)&&
      (!filters.performanceFrom||s.date>=filters.performanceFrom)&&(!filters.performanceTo||s.date<=filters.performanceTo)&&
      (!filters.dayOfWeek.length||filters.dayOfWeek.includes(getShowWeekday(s.date))));
    const config=settings(),capacity=seatingZones.reduce((n,z)=>n+(config.zonePricing[z.id]?.maxSeats??0),0);
    expectInput(Number.isSafeInteger(capacity)&&capacity>0,'Review configured venue capacity.',409);
    const evidence={snapshot:new Set<string>(),payments:[] as Dataset['payments']};
    const asOf=new Date();
    const bookings=reportBookings(shows.map(s=>s.id),filters,asOf.getTime(),evidence);
    const customers=profiles(bookings,locations);
    const conversion=managementConversion(access,{from:bookingCreatedFrom,to:bookingCreatedTo,venue:selected.venue},evidence.payments);
    store.exec('COMMIT');
    const dataset:Dataset={asOf:asOf.toISOString(),shows,bookings,customers,payments:evidence.payments,
      capacityByVenue:{'cape-town':capacity,johannesburg:capacity}};
    const {core,activityBookings,dayOfWeek,highlights,leadTime,midweekVsWeekend,payments,
      performanceDemand,performanceMonths,seatingDemand,sourceAnalysis}=calculateManagementAnalytics(dataset,{...filters,...activity});
    const known=new Set(customers.map(c=>c.id));
    const unknown=activityBookings.filter(b=>!known.has(b.customerId)).length;
    const snapshot=activityBookings.filter(b=>evidence.snapshot.has(b.id)).length;
    access.check();
    return {activity,selected,permitted,options,core,dayOfWeek,highlights,leadTime,midweekVsWeekend,conversion,
      payments,performanceDemand,performanceMonths,seatingDemand,sourceAnalysis,unknown,snapshot};
  }catch(error){
    if(store.isTransaction)store.exec('ROLLBACK');
    throw error;
  }
}
