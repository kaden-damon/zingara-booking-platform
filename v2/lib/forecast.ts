import {
  calculateManagementAnalytics,filtersFromSearchParams,getBookingSource,getManagementForecastAttention,
  managementForecastActiveBookingStatuses,selectManagementForecastRows,
  type ManagementAnalyticsBooking,type ManagementAnalyticsDataset,type ManagementAnalyticsFilters,
} from '@/lib/managementAnalytics';
import {seatingZones} from '@/lib/zingaraDemo';
import {expectInput,validDate,type Access} from './access';
import {activeClaim} from './checkout-holds';
import {settings} from './availability';
import {readPayments} from './calendar-financial';
import {generateReport} from './calendar-report';
import {zones,type Actor,type Venue,type Zone} from './common';
import {verifyComplimentary} from './comp-proof';
import {allocationCandidate,bookingDistribution} from './booking-distribution';
import {atomic,audit,db} from './db';
import {assertStaff,assertShow,staffVenues} from './staff';

const invalid='Check the forecast filters.';
const stale='Check guest counts, seating and payment evidence before generating this forecast.';
const defaults={venue:'all',scope:'future',performanceId:'',performanceFrom:'',performanceTo:'',dayOfWeek:'',
  source:'all',seatingZone:'all',bookingStatus:'all',paymentStatus:'all',bookingType:'all'};
export type ForecastFilters=typeof defaults;

export function parseForecast(user:Actor,input:unknown){
  assertStaff(user,'analytics:read');
  expectInput(input&&typeof input==='object'&&!Array.isArray(input)&&Object.entries(input).every(([key,value])=>
    Object.hasOwn(defaults,key)&&typeof value==='string'&&value.length<=40),invalid);
  const selected={...defaults,...input};
  const {venue,scope,performanceId,performanceFrom,performanceTo,dayOfWeek}=selected;
  expectInput((scope==='all'||scope==='future')&&['all','cape-town','johannesburg'].includes(venue)&&
    ['all','corporate','standard'].includes(selected.bookingType)&&
    ['all','public','staff','corporate','imported'].includes(selected.source)&&
    ['all',...managementForecastActiveBookingStatuses,'cancelled'].includes(selected.bookingStatus)&&
    ['all','deposit_paid','fully_paid','comp_vip','pending_payment'].includes(selected.paymentStatus)&&
    ['all',...Object.values(zones)].includes(selected.seatingZone),invalid);
  expectInput((!performanceFrom||validDate(performanceFrom))&&(!performanceTo||validDate(performanceTo))&&
    (!performanceFrom||!performanceTo||performanceFrom<=performanceTo),'Select a valid performance date range.');
  if(dayOfWeek){
    const days=dayOfWeek.split(',');
    expectInput(days.every(d=>/^[0-6]$/.test(d))&&new Set(days).size===days.length,invalid);
    selected.dayOfWeek=days.sort().join(',');
  }
  const permitted=staffVenues(user,'analytics:read') as Venue[];
  if(venue!=='all')assertStaff(user,'analytics:read',venue);
  if(venue==='all'&&permitted.length===1)selected.venue=permitted[0];
  if(performanceId){
    expectInput(/^[1-9]\d*$/.test(performanceId)&&Number.isSafeInteger(Number(performanceId)),invalid);
    assertShow(user,'analytics:read',Number(performanceId));
  }
  const filters=filtersFromSearchParams(new URLSearchParams(selected));
  const locations=filters.venue==='all'?permitted:[filters.venue];
  return {permitted,selected,filters,locations,scope} as const;
}

export function reportBookings(ids:string[],filters:ManagementAnalyticsFilters,at:number,
  activity?:{payments:ManagementAnalyticsDataset['payments'];snapshot:Set<string>}){
  // Forecast only needs live demand. Management activity also includes the
  // original archived and cancelled sales, with separate receipt dates.
  if(!ids.length)return [];
  const active=activeClaim(at);
  const rows=db().prepare(`SELECT b.id,b.ref,b.show_id,b.customer_id,b.source,b.status,b.payment,b.guests,b.zone,
    b.entitlements,b.total,b.paid,b.balance,b.imported,b.archived,b.created,${allocationCandidate} distributed,
    coalesce(json_extract(b.details,'$.bookingOrigin'),json_extract(b.details,'$.origin')) origin,
    coalesce(json_extract(b.details,'$.corporateRequestId'),json_extract(b.details,'$.corporate')) corporate
    FROM bookings b WHERE (?=1 OR b.archived=0) AND b.show_id IN (SELECT value FROM json_each(?))
      AND (?=1 OR b.status IN (SELECT value FROM json_each(?))) AND (?='all' OR b.payment=?) ${active.sql} ORDER BY b.show_id,b.id`)
    .all(Number(!!activity),JSON.stringify(ids),Number(!!activity&&filters.bookingStatus==='all'),JSON.stringify(filters.bookingStatus==='all'?[...managementForecastActiveBookingStatuses]:[filters.bookingStatus]),
      filters.paymentStatus,filters.paymentStatus,...active.args);
  const bookings:ManagementAnalyticsBooking[]=[],paid:ManagementAnalyticsBooking[]=[];
  for(const b of rows){
    const section=Object.hasOwn(zones,String(b.zone))?zones[b.zone as Zone]:null;
    // Release filters match the primary section. A qualifying multi-zone booking
    // contributes each recorded allocation once, irrespective of its first zone.
    if(filters.seatingZone!=='all'&&section!==filters.seatingZone)continue;
    const booking:ManagementAnalyticsBooking={
      id:String(b.id),bookingReference:String(b.ref),showId:String(b.show_id),customerId:String(b.customer_id),
      bookingOrigin:b.origin?String(b.origin):null,corporateRequestId:b.corporate?String(b.corporate):null,
      bookingSource:String(b.source),bookingStatus:String(b.status),archivedAt:b.archived?'archived':null,paymentStatus:String(b.payment),
      // An imported calendar day stays a day. Forecast has no sale time, receipt
      // type, contact, or acquisition metric. Only performance dates filter it.
      createdAt:!b.imported&&/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(String(b.created))?
        String(b.created).replace(' ','T')+'Z':String(b.created),guestCount:Number(b.guests),section,
      amountPaid:Number(b.paid)/100,totalAmount:Number(b.total)/100,balanceOutstanding:Number(b.balance)/100,
    };
    const source=getBookingSource(booking);
    if((filters.source!=='all'&&filters.source!==source)||
      (filters.bookingType!=='all'&&(filters.bookingType==='corporate')!==(source==='corporate')))continue;
    expectInput(Number.isSafeInteger(b.guests)&&booking.guestCount>0&&Number.isFinite(Date.parse(booking.createdAt))&&
      [b.total,b.paid,b.balance].every(n=>Number.isSafeInteger(n)&&Number(n)>=0),stale,409);
    let allocations:unknown;
    try{allocations=JSON.parse(String(b.entitlements))}catch{expectInput(false,stale,409)}
    expectInput(Array.isArray(allocations)&&allocations.every(a=>typeof a?.zoneId==='string'&&
      Number.isSafeInteger(a.pax)&&a.pax>=0)&&allocations.reduce((n,a)=>n+a.pax,0)<=booking.guestCount,stale,409);
    booking.zoneEntitlements=allocations;
    // Historical demand is sourced from the stored booking, never repriced
    // or reconstructed from payment rows. Native sales have independent proof.
    if(b.imported)activity?.snapshot.add(booking.id);
    if(!b.imported&&b.distributed)bookingDistribution(Number(b.id));
    if(activity&&!b.imported&&booking.bookingStatus==='cancelled'&&b.paid)paid.push(booking);
    if(!b.imported&&managementForecastActiveBookingStatuses.has(booking.bookingStatus)){
      if(b.payment==='comp_vip')verifyComplimentary(Number(b.id));
      else if(b.payment==='pending_payment'){
        expectInput(b.paid===0,stale,409);
      }
      else{
        expectInput(Math.max(0,Number(b.total)-Number(b.paid))===b.balance&&
          (b.payment==='fully_paid'&&b.balance===0||b.payment==='deposit_paid'&&Number(b.paid)>0&&Number(b.balance)>0),stale,409);
        paid.push(booking);
      }
    }
    bookings.push(booking);
  }
  const payments=readPayments(paid);
  if(activity)activity.payments=payments;
  return bookings;
}

function snapshot({selected,filters,permitted,scope,locations}:ReturnType<typeof parseForecast>){
  const options=db().prepare(`SELECT id,venue,date,time,status FROM shows
    WHERE venue IN (SELECT value FROM json_each(?)) AND status IN ('active','sold_out','sold-out','special_event')
    ORDER BY date,time,id`).all(JSON.stringify(permitted)).map(row=>({
      id:String(row.id),venue:row.venue as Venue,date:String(row.date),time:String(row.time),name:'',
      status:row.status==='sold-out'?'sold_out':String(row.status),
    }));
  expectInput(!filters.performanceId||options.some(s=>s.id===filters.performanceId&&locations.includes(s.venue)),
    'Choose an eligible performance at the selected venue.');
  const config=settings();
  const capacity=seatingZones.reduce((n,z)=>n+(config.zonePricing[z.id]?.maxSeats??0),0);
  expectInput(Number.isSafeInteger(capacity)&&capacity>0,'Review configured venue capacity.',409);
  const dataset:ManagementAnalyticsDataset={asOf:new Date().toISOString(),customers:[],payments:[],bookings:[],
    capacityByVenue:{'cape-town':capacity,johannesburg:capacity},shows:options.filter(s=>locations.includes(s.venue))};
  // Use the release selector on inventory first so out-of-scope performances
  // (including past shows in future scope) never trigger booking evidence reads.
  const eligible=selectManagementForecastRows(calculateManagementAnalytics(dataset,filters).performanceDemand,dataset.asOf,scope);
  const ids=new Set(eligible.map(row=>row.id));
  dataset.shows=dataset.shows.filter(s=>ids.has(s.id));
  dataset.bookings=reportBookings([...ids],filters,Date.parse(dataset.asOf));
  return {dataset,options,selected,filters,scope,permitted};
}

type DemandRow=ReturnType<typeof calculateManagementAnalytics>['performanceDemand'][number];
function display(row:DemandRow){
  const {id,date,showTime,venue,guests,zoneGuests,occupancy,confirmed,depositPaid,fullyPaid,complimentary}=row;
  const missing=guests-Object.values(zoneGuests).reduce((n,value)=>n+value,0);
  const attention=[getManagementForecastAttention(row),missing?'Zone unknown · '+missing:''].filter(Boolean).join(' · ');
  return {id,date,showTime,venue,guests,zoneGuests,occupancy,amountPaid:Math.round(row.amountPaid*100)/100,
    confirmed,depositPaid,fullyPaid,complimentary,attention};
}

export function forecast(access:Access,input:unknown){
  const store=db();
  store.exec('BEGIN');
  try{
    access.check();
    const {dataset,filters,scope,selected,permitted,options}=snapshot(parseForecast(access.user,input));
    store.exec('COMMIT');
    const rows=selectManagementForecastRows(calculateManagementAnalytics(dataset,filters).performanceDemand,
      dataset.asOf,scope).map(display);
    access.check();
    return {rows,selected,permitted,options};
  }catch(error){
    if(store.isTransaction)store.exec('ROLLBACK');
    throw error;
  }
}

export async function forecastExport(access:Access,input:unknown){
  const {locations,selected}=parseForecast(access.user,input);
  const result=await generateReport(access,'management-forecast',{venues:locations},
    ()=>snapshot(parseForecast(access.user,selected)),async({dataset,filters,scope})=>{
      const {buildManagementForecastWorkbook}=await import('@/lib/exports/managementForecastWorkbook');
      const {buffer,filename,rows}=await buildManagementForecastWorkbook(dataset,filters,scope);
      const ExcelJS=(await import('exceljs')).default;
      const workbook=new ExcelJS.Workbook();
      await workbook.xlsx.load(new Uint8Array(buffer).buffer);
      const sheet=workbook.getWorksheet('MANAGEMENT FORECAST')!;
      // Preserve the released sheet and columns. Avoid describing historical
      // results as "Current to future" or presenting incomplete seats as zero.
      if(scope==='all')sheet.getCell('A2').value=String(sheet.getCell('A2').value)
        .replace(/^Current to /,'All dates to ').replace(' to future ·',' ·');
      rows.forEach((row,i)=>{
        const visible=display(row);
        sheet.getCell(i+5,9).value=visible.amountPaid;
        sheet.getCell(i+5,14).value=visible.attention;
      });
      return {bytes:new Uint8Array(await workbook.xlsx.writeBuffer()),name:filename,count:rows.length};
    });
  atomic(()=>{
    for(const venue of locations)assertStaff(access.user,'analytics:read',venue);
    audit(access.user.id,'analytics.management_forecast_exported','management-forecast',
      {performance_count:result.count,scope:selected.scope,venue:selected.venue});
  },access.checkFresh);
  return {bytes:result.bytes,name:result.name};
}
