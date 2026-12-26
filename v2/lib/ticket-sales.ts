import {
  buildTicketSalesReport,getTicketSalesDateRange,
  type TicketSalesBooking,type TicketSalesFilters,type TicketSalesReport,
} from '@/lib/ticketSalesReport';
import {expectInput,todaySA,validDate,type Access} from './access';
import {assertStaff,assertShow,staffVenues} from './staff';
import {type Actor,type Venue} from './common';
import {db,atomic} from './db';
import {bookingNameSql} from './register-edits';
import {verifyCorporateBooking} from './corporate-proof';
import {allocationCandidate,bookingDistribution} from './booking-distribution';
import {readPayments} from './calendar-financial';
import {generateReport} from './calendar-report';

const invalid='Check the Ticket Sales filters.';
const stale='The sale evidence does not reconcile. Review the booking before generating this report.';
const fields=['from','to','venue','bookingType','paymentStatus','performanceId','page','pageSize'];
export function ticketSalesRanges(today=todaySA()){
  const prior=(days:number)=>new Date(Date.parse(today)-days*86400000).toISOString().slice(0,10);
  return {
    Today:{from:today,to:today},Yesterday:{from:prior(1),to:prior(1)},
    'Last 7 Days':{from:prior(6),to:today},'Last 30 Days':{from:prior(29),to:today},
    'This Month':{from:today.slice(0,8)+'01',to:today},Campaign:{from:'2026-09-30',to:prior(1)},
  };
}
function parse(user:Actor,input:unknown){
  assertStaff(user,'analytics:read');
  expectInput(input&&typeof input==='object'&&!Array.isArray(input)&&Object.entries(input).every(([key,value])=>
    fields.includes(key)&&typeof value==='string'&&value.length<=48),invalid);
  const ranges=ticketSalesRanges(),defaults=ranges['Last 30 Days'];
  const {from=defaults.from,to=defaults.to,venue='all',bookingType='all',paymentStatus='all',performanceId='',
    page='1',pageSize='25'}=input as Record<string,string>;
  expectInput(validDate(from)&&validDate(to)&&from<=to,'Select a valid reporting date range.');
  expectInput((venue==='all'||venue==='cape-town'||venue==='johannesburg')&&
    (bookingType==='all'||bookingType==='standard'||bookingType==='corporate'||bookingType==='buyout')&&
    (paymentStatus==='all'||paymentStatus==='paid'||paymentStatus==='partially-paid'||paymentStatus==='unpaid')&&
    [page,pageSize].every(n=>/^[1-9]\d*$/.test(n)&&Number.isSafeInteger(Number(n))),invalid);
  const permitted=staffVenues(user,'analytics:read') as Venue[];
  if(venue!=='all')assertStaff(user,'analytics:read',venue);
  const selected=venue==='all'&&permitted.length===1?permitted[0]:venue;
  if(performanceId){
    expectInput(/^[1-9]\d*$/.test(performanceId)&&Number.isSafeInteger(Number(performanceId)),'Select a performance.');
    assertShow(user,'analytics:read',Number(performanceId));
    expectInput(selected==='all'||db().prepare('SELECT venue FROM shows WHERE id=?').get(Number(performanceId))?.venue===selected,
      'Choose a performance at the selected venue.');
  }
  const filters:TicketSalesFilters={from,to,venue:selected,bookingType,paymentStatus,performanceId};
  return {permitted,filters,ranges,venues:selected==='all'?permitted:[selected],page:Number(page),pageSize:Math.min(100,Number(pageSize))};
}

function verifySales(report:TicketSalesReport,byRef:Map<string,TicketSalesBooking>){
  const paid=[];
  for(const item of report.rows){
    const booking=byRef.get(item.bookingReference)!;
    const {amountPaid,totalAmount,balanceOutstanding,paymentStatus,guestCount,zoneEntitlements}=booking;
    // This report is for current booking obligations. Separate transaction fees
    // and the date of a later balance payment never move the sale date.
    expectInput([amountPaid,totalAmount,balanceOutstanding].every(n=>Number.isSafeInteger(Math.round(n*100))&&n>=0)&&
      Math.max(0,Math.round(totalAmount*100)-Math.round(amountPaid*100))===Math.round(balanceOutstanding*100)&&
      Number.isSafeInteger(guestCount)&&guestCount>0&&Array.isArray(zoneEntitlements)&&
      zoneEntitlements.every(e=>Number.isSafeInteger(e?.pax)&&e.pax>=0),stale,409);
    if(paymentStatus==='pending_payment'){
      expectInput(amountPaid===0&&item.ticketEntitlements===0,stale,409);
      continue;
    }
    expectInput(paymentStatus==='fully_paid'&&balanceOutstanding===0||
      paymentStatus==='deposit_paid'&&amountPaid>0&&balanceOutstanding>0,stale,409);
    paid.push(booking);
  }
  // Match each current paid total to checkout, EFT correction, redemption or
  // balance-link evidence using exactly the Box Office reconciliation path.
  readPayments(paid);
}
function snapshot({filters,venues}:ReturnType<typeof parse>){
  const store=db(),allowed=JSON.stringify(venues);
  const {start,endExclusive}=getTicketSalesDateRange(filters.from,filters.to);
  // The snapshot contains created_at::date only. Count those projections by
  // stored day for the exclusion notice without making up a midnight sale.
  const imported=store.prepare(`SELECT count(*) n FROM bookings b JOIN shows s ON s.id=b.show_id
    WHERE b.imported=1 AND s.venue IN (SELECT value FROM json_each(?))
      AND substr(b.created,1,10) BETWEEN ? AND ?`).get(allowed,filters.from,filters.to)!;
  const rows=store.prepare(`SELECT b.id,b.ref,b.show_id,b.source,b.status,b.payment,b.archived,b.guests,b.entitlements,
      b.total,b.paid,b.balance,b.zone,s.venue,s.buyout,s.date,s.time,${bookingNameSql()} name,
      strftime('%Y-%m-%dT%H:%M:%fZ',b.created) created,length(b.created) precision,
      json_extract(b.details,'$.bookingOrigin') origin,json_extract(b.details,'$.corporateRequestId') corporate,
      json_extract(b.details,'$.companyName') company,json_extract(b.details,'$.corporateContract') native_contract,
      ${allocationCandidate} distributed
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN customers c ON c.id=b.customer_id
    WHERE b.imported=0 AND s.venue IN (SELECT value FROM json_each(?))
      AND strftime('%Y-%m-%dT%H:%M:%fZ',b.created)>=? AND strftime('%Y-%m-%dT%H:%M:%fZ',b.created)<?`)
    .all(allowed,start,endExclusive);
  const bookings:TicketSalesBooking[]=[];
  const distributions=new Map<string,ReturnType<typeof bookingDistribution>>();
  const buyouts:Parameters<typeof buildTicketSalesReport>[0]['buyouts']=[];
  let unsupportedBuyouts=0;
  for(const row of rows){
    // Neither a show flag nor a package guest count establishes a contract's
    // active state and ticket entitlement count.
    if(row.source==='admin'&&row.distributed&&row.status!=='cancelled'){
      distributions.set(String(row.ref),bookingDistribution(Number(row.id)));
    }else if((row.native_contract||row.distributed)&&row.status!=='cancelled'){
      const evidence=verifyCorporateBooking(Number(row.id));
      if(row.distributed)distributions.set(String(row.ref),bookingDistribution(Number(row.id)));
      if(evidence.buyout)buyouts.push({bookingId:String(row.id),state:row.balance?'awaiting_payment':'fully_paid',
        ticketEntitlementCount:evidence.ticketCount});
    }else if(row.buyout||row.zone==='buyout'){unsupportedBuyouts++;continue}
    expectInput(Number(row.precision)>10&&[row.total,row.paid,row.balance].every(Number.isSafeInteger),stale,409);
    bookings.push({id:String(row.id),bookingReference:String(row.ref),createdAt:String(row.created),
      bookingOrigin:row.origin?String(row.origin):null,bookingSource:String(row.source),bookingStatus:String(row.status),
      archivedAt:row.archived?'archived':null,companyName:row.company?String(row.company):null,
      corporateRequestId:row.corporate?String(row.corporate):null,customerName:String(row.name).trim()||'Not recorded',
      guestCount:Number(row.guests),zoneEntitlements:JSON.parse(String(row.entitlements)),
      venue:row.venue as Venue,showId:String(row.show_id),showDate:String(row.date),showTime:String(row.time),
      showName:'Performance',paymentStatus:String(row.payment),totalAmount:Number(row.total)/100,
      amountPaid:Number(row.paid)/100,balanceOutstanding:Number(row.balance)/100});
  }
  const report=buildTicketSalesReport({bookings,buyouts,filters});
  report.venues=report.venues.filter(v=>venues.includes(v.venue));
  report.excluded.importedUnreliableSaleDate+=Number(imported.n);
  verifySales(report,new Map(bookings.map(b=>[b.bookingReference,b])));
  // Release Ticket Sales excludes comp_vip bookings. It counts the full
  // entitlement on a paid mixed booking. Show the included split separately,
  // without changing that number or treating any COMP as cash.
  const mixed={paid:0,complimentary:0};
  const detail=report.rows.map(row=>{
    const split=distributions.get(row.bookingReference);
    if(split&&row.ticketEntitlements){
      expectInput(split.allocatedPax===row.ticketEntitlements,stale,409);
      if(split.complimentaryPax){
        mixed.paid+=split.paidPax;
        mixed.complimentary+=split.complimentaryPax;
      }
    }
    return {...row,allocation:split?.summary??''};
  });
  return {...report,rows:detail,mixed,unsupportedBuyouts};
}

export function ticketSales(access:Access,input:unknown){
  const started=performance.now();
  return atomic(()=>{
    const scope=parse(access.user,input);
    const report=snapshot(scope);
    const totalRows=report.rows.length,pageSize=scope.pageSize;
    const totalPages=Math.max(1,Math.ceil(totalRows/pageSize)),page=Math.min(scope.page,totalPages);
    const rows=report.rows.slice((page-1)*pageSize,page*pageSize);
    return {report:{...report,rows,pagination:{page,pageSize,totalRows,totalPages},
      serverTimeMs:Math.round((performance.now()-started)*10)/10},permitted:scope.permitted,ranges:scope.ranges};
  },access.check);
}

export async function ticketSalesExport(access:Access,input:unknown){
  const {venues,filters}=parse(access.user,input);
  return generateReport(access,'ticket-sales',{venues},()=>snapshot(parse(access.user,filters)),async report=>{
    const {buildTicketSalesWorkbook,ticketSalesFilename}=await import('@/lib/exports/ticketSalesWorkbook');
    const ExcelJS=(await import('exceljs')).default;
    const book=new ExcelJS.Workbook();
    const buffer=await buildTicketSalesWorkbook(report);
    await book.xlsx.load(new Uint8Array(buffer).buffer);
    const detail=book.getWorksheet('BOOKING DETAIL')!;
    // Excel serials are zone-free. Use the local sale clock alongside the SAST day.
    report.rows.forEach((row,index)=>{
      detail.getCell(index+5,2).value=new Date(Date.parse(row.saleTimestamp)+7200000);
      if(row.allocation)detail.getCell(index+5,8).note=row.allocation;
    });
    const summary=book.getWorksheet('SUMMARY')!;
    summary.addRows([['Unpaid entitlements excluded',report.excluded.unpaidTicketEntitlements],
      ['Buyouts without ticket evidence excluded',report.unsupportedBuyouts],
      ['Booking type',report.filters.bookingType],['Payment status',report.filters.paymentStatus],
      ['Performance',report.filters.performanceId||'All'],['Sale time','SAST']]);
    if(report.mixed.complimentary)summary.addRows([
      ['Paid tickets in mixed sales',report.mixed.paid],['COMP tickets in mixed sales',report.mixed.complimentary]]);
    return {name:ticketSalesFilename(report),bytes:new Uint8Array(await book.xlsx.writeBuffer())};
  });
}
