import {staffSaleTerms,verifyStaffSale} from './staff-sale-proof';
import {readReductionAllocation} from '@/lib/guestReductionPolicy';
import {verifyFloorExcess} from './floor-pricing';
import {verifyAmendment} from './amend-proof';
import {overrideDue} from './expired-order';
import {verifyCorporateSettlement} from './corporate-proof';
import ExcelJS from 'exceljs';
import {buildBoxOfficeFinancialReport,getBoxOfficeBookingType,type BoxOfficeBookingRow,
  type BoxOfficePaymentRow,type BoxOfficeReportFilters} from '@/lib/boxOfficeFinancialReport';
import {buildSuccessfulPaymentsWorkbook,successfulPaymentsFilename} from '@/lib/exports/successfulPaymentsWorkbook';
import {getBookingAddonTotal} from '@/lib/bookingAddons';
import {expectInput,todaySA,validDate,type Access} from './access';
import {type Actor,type Venue} from './common';
import {db,atomic} from './db';
import {staffVenues,assertStaff,assertShow} from './staff';
import {bookingNameSql} from './register-edits';
import {generateReport} from './calendar-report';
import {promoStateSql} from './register-promo';
import {verifyZeroPromo} from './promotions';

const fields=['from','to','bookingType','location','showId','paymentStatus','search'];
const paymentStatuses=['all','deposit_paid','fully_paid'] as const;
export const coverage='Isolated checkouts, zero-value promotions and verified EFTs only. Imported receipts without dated payment evidence are excluded.';
const stale='The payment evidence does not reconcile. Review the ledger before generating this report.';
const nativeSales=`b.imported=0 AND b.source IN ('online','corporate-direct','admin') AND (b.paid>0 OR
  (b.paid=0 AND b.total=0 AND b.archived=0 AND b.status IN ('confirmed','checked_in') AND b.payment='fully_paid'))`;
const parse=(actor:Actor,input:unknown)=>{
  assertStaff(actor,'analytics:read');
  expectInput(input&&typeof input==='object'&&!Array.isArray(input)&&Object.entries(input).every(([key,value])=>
    fields.includes(key)&&typeof value==='string'&&value.length<=120),'Check the report filters.');
  const today=todaySA();
  const {from=today.slice(0,8)+'01',to=today,location='all',bookingType='all',paymentStatus='all',
    showId='all',search=''}=input as Record<string,string>;
  expectInput(validDate(from)&&validDate(to)&&from<=to,'Select a valid reporting date range.');
  expectInput((location==='all'||location==='johannesburg'||location==='cape-town')&&
    (bookingType==='all'||bookingType==='corporate'||bookingType==='standard')&&
    paymentStatuses.some(status=>status===paymentStatus)&&!/[\p{Cc}]/u.test(search),
    'Check the report filters.');
  const permitted=staffVenues(actor,'analytics:read') as Venue[];
  if(location!=='all')assertStaff(actor,'analytics:read',location);
  const selected=location==='all'&&permitted.length===1?permitted[0]:location;
  if(showId!=='all'){
    expectInput(/^[1-9]\d*$/.test(showId)&&Number.isSafeInteger(Number(showId)),'Select a show.');
    assertShow(actor,'analytics:read',Number(showId));
    expectInput(selected==='all'||db().prepare('SELECT venue FROM shows WHERE id=?').get(Number(showId))?.venue===selected,
      'Choose a show at the selected venue.');
  }
  const filters:Required<BoxOfficeReportFilters>={from,to,bookingType,location:selected,paymentStatus,showId,search:search.trim()};
  return {permitted,filters,venues:selected==='all'?permitted:[selected]};
};

function readBookings({filters,venues}:ReturnType<typeof parse>){
  const rows=db().prepare(`SELECT b.id,b.ref,b.show_id,b.customer_id,b.source,b.guests,b.zone,b.status,b.payment,
      b.total,b.paid,b.balance,b.subtotal,b.gratuity,b.discount,b.addons,b.archived,s.venue,
      strftime('%Y-%m-%dT%H:%M:%fZ',b.created) created,${bookingNameSql()} name,
      json_extract(b.details,'$.bookingOrigin') origin,json_extract(b.details,'$.corporateRequestId') corporate,
      json_extract(b.details,'$.pricingProvenance.bookingFeeAmount') booking_fee,
      CASE WHEN json_type(b.details,'$.valueAllocation')='object' THEN b.details END allocation,
      json_extract(b.details,'$.companyName') company
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN customers c ON c.id=b.customer_id
    WHERE ${nativeSales} AND s.venue IN (SELECT value FROM json_each(?))
      AND (?='all' OR b.show_id=?) AND (?='all' OR b.payment=?) ORDER BY b.id`)
    .all(JSON.stringify(venues),filters.showId,filters.showId,filters.paymentStatus,filters.paymentStatus);
  const bookings:BoxOfficeBookingRow[]=[];
  for(const row of rows){
    const name=String(row.company||row.name),ref=String(row.ref);
    const info={bookingSource:String(row.source),bookingOrigin:row.origin?String(row.origin):null,
      corporateRequestId:row.corporate?String(row.corporate):null};
    if(filters.search&&!(ref+' '+name).toLowerCase().includes(filters.search.toLowerCase()))continue;
    if(filters.bookingType!=='all'&&filters.bookingType!==getBoxOfficeBookingType(info))continue;
    // Only native checkout captures carry a known sale split. Never substitute
    // today's settings or the legacy embedded fee for missing original terms.
    expectInput(row.created&&[row.total,row.paid,row.balance,row.gratuity,row.subtotal,row.addons,row.discount]
      .every(n=>Number.isSafeInteger(n)&&Number(n)>=0)&&row.booking_fee===0&&
      Number(row.balance)===Math.max(0,Number(row.total)-Number(row.paid))&&Number(row.subtotal)+Number(row.gratuity)-Number(row.discount)===row.total&&
      Number(row.subtotal)>=Number(row.addons)&&Number(row.subtotal)>=Number(row.discount),stale,409);
    if(row.source==='admin')verifyStaffSale(Number(row.id),true);
    else if(Number(row.paid)>Number(row.total)){
      if(row.source==='online')verifyFloorExcess(Number(row.id));
      else verifyCorporateSettlement(Number(row.id));
    }
    const allocation=row.allocation?readReductionAllocation('__zingara_booking_meta__:'+row.allocation):null;
    if(row.allocation){
      const evidence=verifyAmendment(Number(row.id));
      expectInput(evidence&&allocation&&Math.round(allocation.ticketAmount*100)===evidence.ticketAmount&&
        Math.round(allocation.ticketGratuityAmount*100)===evidence.gratuity&&
        Math.round(allocation.barTabAmount*100)===('barTab' in evidence?evidence.barTab:evidence.barCredit)&&
        Math.round(allocation.forfeitedAmount*100)+Math.round(allocation.gratuityForfeitedAmount*100)===evidence.forfeited&&
        Math.round(allocation.refundReviewAmount*100)===evidence.refundReview,stale,409);
    }
    bookings.push({...info,allocatedTicketAmount:allocation?.ticketAmount,
      allocatedShowGratuityAmount:allocation?.ticketGratuityAmount,id:String(row.id),customerName:name,customerId:String(row.customer_id),bookingReference:ref,
      showId:String(row.show_id),guestCount:Number(row.guests),location:row.venue as Venue,section:row.zone===null?'Full Show Buyout':String(row.zone),
      createdAt:String(row.created),archivedAt:row.archived?'archived':null,
      bookingStatus:String(row.status),paymentStatus:String(row.payment),bookingFeeAmount:0,
      amountPaid:Number(row.paid)/100,totalAmount:Number(row.total)/100,balanceOutstanding:Number(row.balance)/100,
      subtotalAmount:Number(row.subtotal)/100,addonsTotal:Number(row.addons)/100,
      serviceFee:Number(row.gratuity)/100,discountAmount:Number(row.discount)/100});
  }
  return bookings;
}

// The released public calculator discounts the entire subtotal. A discount
// can exceed the seating component only with a verified original redemption.
// Keep both gross components and the one discount intact for the report.
type CheckedStaffSale={id:number;terms:ReturnType<typeof staffSaleTerms>};
function verifyPromoSales(originals:Map<number,{id:number;amount:number;fee:number}>,checked?:CheckedStaffSale){
  if(!originals.size)return;
  // Check the staff order's saved allocation and redemption without reading the
  // payment ledger recursively. Public redemptions retain their actor checks.
  for(const row of db().prepare("SELECT id FROM bookings WHERE source='admin' AND id IN (SELECT value FROM json_each(?))")
    .all(JSON.stringify([...originals.keys()]))){
    const id=Number(row.id),proof=checked?.id===id?checked.terms:staffSaleTerms(id,true),r=originals.get(id);
    expectInput(r&&r.id===proof.receipt&&r.amount===proof.payment&&r.fee===proof.fee,stale,409);
    originals.delete(id);
  }
  if(!originals.size)return;
  const rows=db().prepare(`SELECT b.id,b.guests,b.subtotal,b.addons,b.discount,b.gratuity,b.total,b.show_id,
      ${promoStateSql()} promo_state,json_extract(b.details,'$.promoRedemption.code') code,
      json_extract(b.details,'$.pricingProvenance.agreedPricePerPerson') unit,
      json_extract(b.details,'$.pricingProvenance.bookingFeeAmount') embedded,
      json_extract(b.details,'$.addons') items,o.summary,json_extract(e.data,'$.receipt') receipt,
      json_extract(e.data,'$.guests') guests_created
    FROM bookings b JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
    JOIN events e ON e.target=b.ref AND e.actor=o.actor AND e.action='booking.created'
    WHERE b.id IN (SELECT value FROM json_each(?)) AND ${nativeSales}
      AND json_extract(b.details,'$.bookingOrigin')='customer_public'
      AND json_extract(b.details,'$.operationalFinancialAgreement') IS NULL
      AND json_extract(b.details,'$.valueAllocation') IS NULL`).all(JSON.stringify([...originals.keys()]));
  for(const row of rows){
    const id=Number(row.id),receipt=originals.get(id);
    const summary=JSON.parse(String(row.summary)),items=JSON.parse(String(row.items));
    expectInput(receipt&&row.receipt===receipt.id&&row.promo_state==='confirmed'&&row.embedded===0&&row.gratuity===0&&
      summary?.kind==='booking'&&summary.showId===row.show_id&&summary.guests===row.guests&&row.guests_created===row.guests&&
      Number.isSafeInteger(summary.price)&&summary.price>0&&summary.price/100===row.unit&&summary.addons===row.addons&&
      Array.isArray(items)&&items.every(a=>Number.isFinite(a?.price)&&a.price>=0&&Number.isSafeInteger(a.quantity)&&
        a.quantity>=1&&a.quantity<=summary.guests&&Number.isFinite(a.unitPrice)&&a.unitPrice>=0&&
        Math.round(a.unitPrice*100)*a.quantity===Math.round(a.price*100))&&getBookingAddonTotal(items)===summary.addons/100&&
      summary.guests*summary.price+summary.addons===row.subtotal&&summary.total===row.total&&summary.discount===row.discount&&
      summary.discount>0&&summary.total===Number(row.subtotal)-summary.discount&&summary.promoCode===row.code&&
      summary.payment===receipt.amount&&summary.fee===receipt.fee&&summary.payment+summary.balance===summary.total,stale,409);
    if(row.total===0)verifyZeroPromo(id);
    originals.delete(id);
  }
  expectInput(!originals.size,stale,409);
}

// Reuse a checked agreement only within this synchronous read. Its original
// receipt, identity and fee are still verified against the live ledger.
export function staffSaleLedger(id:number,historyOnly:boolean){
  const terms=staffSaleTerms(id,historyOnly);
  const receipts=paymentRows([{id:String(id),amountPaid:terms.paid/100}],{id,terms});
  return {terms,receipts};
}

type PaymentBooking=Pick<BoxOfficeBookingRow,'id'|'amountPaid'>;
export function readPayments(bookings:PaymentBooking[]){
  return paymentRows(bookings);
}
let receiptQuery:import('node:sqlite').StatementSync|undefined;
function paymentRows(bookings:PaymentBooking[],checked?:CheckedStaffSale){
  const payments:BoxOfficePaymentRow[]=[];
  if(!bookings.length)return payments;
  const store=db();
  const idsJson=JSON.stringify(bookings.map(b=>Number(b.id)));
  const tables=new Set(store.prepare(`SELECT name FROM sqlite_schema WHERE type='table' AND name IN
    ('eft_evidence','balance_actions','checkout_decisions','checkout_holds','balance_guest_deposits',
    'balance_instalments','corporate_contracts','checkout_reinstatements','eft_corrections','guest_orders')`)
    .all().map(r=>String(r.name)));
  const eft=tables.has('eft_evidence'),link=tables.has('balance_actions');
  const checkout=tables.has('checkout_decisions')&&tables.has('checkout_holds');
  const selected=tables.has('balance_guest_deposits');
  const instalments=tables.has('balance_instalments');
  const corporate=new Set<string>();
  if(tables.has('corporate_contracts')){
    const ids=store.prepare(`SELECT id FROM bookings WHERE source='corporate-direct' AND (json_extract(details,'$.corporateContract') IS NOT NULL OR id IN (SELECT booking FROM corporate_contracts))
      AND id IN (SELECT value FROM json_each(?))`).all(idsJson);
    for(const row of ids){
      verifyCorporateSettlement(Number(row.id));
      corporate.add(String(row.id));
    }
  }
  const restored=new Set<string>();
  if(tables.has('checkout_reinstatements')){
    const recovered=store.prepare('SELECT booking_id FROM checkout_reinstatements WHERE booking_id IN (SELECT value FROM json_each(?))')
      .all(idsJson);
    for(const row of recovered){
      expectInput(overrideDue(Number(row.booking_id))!==undefined,stale,409);
      restored.add(String(row.booking_id));
    }
  }
  expectInput(checkout||bookings.every(b=>corporate.has(b.id)),stale,409);
  const sql=`WITH evidence AS (
    SELECT target,action,json_extract(data,'$.receipt') AS receipt,json_extract(data,'$.paid') AS paid,
      json_extract(data,'$.fee') AS fee,json_extract(data,'$.received') AS received,
      json_extract(data,'$.discount') AS discount,strftime('%Y-%m-%dT%H:%M:%fZ',created) created
    FROM events WHERE action IN ('booking.created','booking.settled')
  )
  SELECT r.id,r.booking_id,r.status,r.amount,r.fee,e.action,e.paid,e.received,e.fee AS saved_fee,
    b.total,b.discount,e.discount AS saved_discount,e.created,
    CASE WHEN e.action='booking.created' AND d.outcome='approved' AND d.gross=h.due+h.fee AND h.fee=r.fee
      AND h.due=r.amount AND d.decided>=h.started AND d.decided<h.expires THEN d.decided
    ${link?`WHEN e.action='booking.settled' AND a.action='pay' AND a.gross=r.amount+r.fee AND a.fee=r.fee
      AND l.status='used' AND ${selected&&instalments?'coalesce(gd.amount,i.amount,l.amount)':instalments?'coalesce(i.amount,l.amount)':'l.amount'}=r.amount AND l.amount>=r.amount AND l.booking=r.booking_id AND a.at>=l.created AND a.at<l.expires THEN a.at`:''}
    END AS decision,
    ${eft?'m.received AS eft,':'NULL AS eft,'}
    ${tables.has('eft_corrections')?`(SELECT after_amount FROM eft_corrections c WHERE c.receipt=r.id
      AND c.booking_id=r.booking_id ORDER BY c.id DESC LIMIT 1)`:'NULL'} AS corrected
  FROM receipts r JOIN bookings b ON b.id=r.booking_id
  LEFT JOIN evidence e ON e.target=b.ref AND e.receipt=r.id
  ${checkout?'LEFT JOIN checkout_holds h ON h.booking_id=b.id LEFT JOIN checkout_decisions d ON d.booking_id=b.id':
    'LEFT JOIN (SELECT NULL due,NULL fee,NULL started,NULL expires) h ON 0 LEFT JOIN (SELECT NULL outcome,NULL gross,NULL decided) d ON 0'}
  ${link?'LEFT JOIN balance_actions a ON a.receipt=r.id LEFT JOIN balance_links l ON l.id=a.link':''}
  ${link&&selected?'LEFT JOIN balance_guest_deposits gd ON gd.link=l.id':''}
  ${link&&instalments?'LEFT JOIN balance_instalments i ON i.link=l.id':''}
  ${eft?'LEFT JOIN eft_evidence m ON m.receipt=r.id':''}
  WHERE r.booking_id IN (SELECT value FROM json_each(?)) AND r.status IN ('deposit_paid','fully_paid')
  ORDER BY r.id`;
  if(receiptQuery?.sourceSQL!==sql)receiptQuery=store.prepare(sql);
  const rows=receiptQuery.all(idsJson);
  const sums=new Map<string,number>();
  const original=new Set<string>();
  const promos=new Map<number,{id:number;amount:number;fee:number}>();
  for(const row of rows){
    const bookingId=String(row.booking_id),initial=row.action==='booking.created';
    const amount=Number(row.amount),fee=Number(row.fee),manual=row.eft!==null;
    const zero=initial&&row.total===0;
    expectInput(Number.isSafeInteger(row.amount)&&(zero?amount===0:amount>0)&&Number.isSafeInteger(row.fee)&&fee>=0&&
      row.saved_fee===fee&&(!initial||!original.has(bookingId)),stale,409);
    if(initial&&(zero||row.discount||row.saved_discount!==null)){
      expectInput(Number.isSafeInteger(row.discount)&&Number(row.discount)>0&&row.saved_discount===row.discount&&
        !manual&&(corporate.has(bookingId)||tables.has('guest_orders')),stale,409);
      // Corporate redemptions and the isolated receipt were bound to the original
      // contract by verifyCorporateSettlement above. They have no guest order.
      if(!corporate.has(bookingId))promos.set(Number(row.booking_id),{id:Number(row.id),amount,fee});
    }
    let date:string;
    if(zero){
      // The platform completes R0 orders in one transaction. Only the
      // immutable creation event dates the receipt. No gateway is involved.
      expectInput(row.status==='fully_paid'&&fee===0&&row.paid===0&&row.decision===null&&row.created,stale,409);
      date=String(row.created);
    }else if(manual){
      expectInput(!initial&&fee===0&&row.decision===null&&row.eft===row.received&&validDate(String(row.eft))&&
        (row.corrected??row.paid)===amount,stale,409);
      // EFT evidence only contains a SAST day. Use the same in-period marker
      // as the release helper, then return the original day without a time.
      date=String(row.eft)+'T12:00:00+02:00';
    }else{
      expectInput(row.paid===amount&&Number.isSafeInteger(row.decision)&&Number(row.decision)>0&&
        Number.isFinite(new Date(Number(row.decision)).getTime()),stale,409);
      date=new Date(Number(row.decision)).toISOString();
    }
    if(initial)original.add(bookingId);
    // Corporate EFTs are recorded as booking.settled even at creation. The
    // release uses prior paid value and status when the receipt was filed.
    // Rows are in verified receipt order, independent of bank date and any
    // later change to the booking obligation.
    const firstCorporateEft=manual&&corporate.has(bookingId)&&!sums.has(bookingId);
    sums.set(bookingId,(sums.get(bookingId)??0)+amount);
    payments.push({id:String(row.id),bookingId,createdAt:date,processedAt:date,paymentStatus:String(row.status),
      paymentType:initial||firstCorporateEft?(row.status==='deposit_paid'?'deposit':'full_payment'):'balance',
      amount:amount/100,transactionFeeAmount:fee/100,providerGrossAmount:manual?0:(amount+fee)/100,
      providerTransactionId:null,method:zero?'platform':manual?'eft':'isolated'});
  }
  for(const row of bookings)expectInput((original.has(row.id)||corporate.has(row.id)||restored.has(row.id))&&sums.get(row.id)===Math.round(row.amountPaid*100),stale,409);
  verifyPromoSales(promos,checked);
  return payments;
}

function snapshot(scope:ReturnType<typeof parse>){
  const bookings=readBookings(scope);
  const payments=readPayments(bookings);
  // Accepted refunds require completed provider evidence. Neither a local
  // cancellation nor its review authorises a subtraction from receipts.
  // The generic platform fallback flags a missing manual payment method.
  // Verified R0 platform completions carry a known origin and no cash.
  const report=buildBoxOfficeFinancialReport({bookings,payments:payments.map(p=>p.method==='platform'?{...p,method:'zero-value promotion'}:p),
    filters:scope.filters,refunds:[],audits:[]});
  // The release treats every gateway gross as PayFast. These amounts are
  // local decisions and must never be represented as live PayFast receipts.
  const method=(label:string,amount:number)=>label==='PayFast / Online'?'Isolated checkout':
    label==='Other'&&amount===0?'Zero-value promotion':label;
  for(const item of report.paymentMethods)item.label=method(item.label,item.amount);
  const dates=new Map<string,string>();
  for(const row of report.receipts){
    row.method=method(row.method,row.grossCash);
    if(row.method==='EFT / Manual')row.date=row.date.slice(0,10);
    dates.set(row.id,row.date);
  }
  for(const item of report.successfulPayments.rows)item.paymentDate=dates.get(item.id)!;
  return report;
}

export function financialReport(access:Access,input:unknown){
  return atomic(()=>{
    const scope=parse(access.user,input);
    const shows=db().prepare(`SELECT id,date,time,venue FROM shows
      WHERE venue IN (SELECT value FROM json_each(?)) AND EXISTS(
        SELECT 1 FROM bookings b WHERE b.show_id=shows.id AND ${nativeSales})
      ORDER BY date DESC,time DESC,id DESC`).all(JSON.stringify(scope.permitted)).map(row=>({
        id:String(row.id),date:String(row.date),time:String(row.time),venue:row.venue as Venue
      }));
    return {report:snapshot(scope),filters:scope.filters,permitted:scope.permitted,shows,coverage};
  },access.check);
}

export async function successfulPayments(access:Access,input:unknown){
  const {venues,filters}=parse(access.user,input);
  return generateReport(access,'successful-payments',{venues},()=>snapshot(parse(access.user,filters)),async report=>{
    expectInput(!report.reconciliation.warning,stale,409);
    const buffer=await buildSuccessfulPaymentsWorkbook(report,filters);
    // Excel dates are timezone-free serials. Display local wall time for
    // decisions, and only a calendar date for a day-precision EFT.
    const workbook=new ExcelJS.Workbook();
    await workbook.xlsx.load(new Uint8Array(buffer).buffer);
    const sheet=workbook.getWorksheet('SUCCESSFUL PAYMENTS')!;
    sheet.mergeCells('A5:J5');
    sheet.getCell('A5').value=coverage;
    report.successfulPayments.rows.forEach((payment,index)=>{
      const cell=sheet.getCell(7+index,1);
      const dayOnly=payment.paymentDate.length===10;
      cell.value=new Date(Date.parse(payment.paymentDate)+(dayOnly?0:7200000));
      if(dayOnly)cell.style={...cell.style,numFmt:'dd mmm yyyy'};
    });
    return {bytes:new Uint8Array(await workbook.xlsx.writeBuffer()),name:successfulPaymentsFilename(filters)};
  });
}
