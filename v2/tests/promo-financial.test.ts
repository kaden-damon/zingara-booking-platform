import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import ExcelJS from 'exceljs';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {calculatePublicBookingPricing} from '@/lib/pricing';
import {buildBoxOfficeFinancialReport} from '@/lib/boxOfficeFinancialReport';
import {db} from '../lib/db';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {changePromotion} from '../lib/promotions-settings';
import {financialReport,readPayments,successfulPayments} from '../lib/calendar-financial';
import {importHistory,reconciliationDesk,sampleHistory} from '../lib/reconciliation';
import {todaySA} from '../lib/access';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const venue='johannesburg';
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','test',?)").run(JSON.stringify(config));
const access={user:{id:'owner',role:'owner' as const,name:'Owner'},check(){},checkFresh(){}};
const range={from:todaySA(),to:todaySA()};
function purchase(showId:number,discountValue:number){
  store.prepare("INSERT INTO shows VALUES(?,?,'2099-02-10','18:00','active',0,?,'{}','{}')")
    .run(showId,venue,JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1250}}));
  const code='QA-MEAL-'+showId;
  const terms={action:'create',name:'Fictional promotion',code,location:venue,showId,usageLimit:1,validFrom:'',validUntil:'',
    discountType:discountValue===100?'percentage':'fixed',discountValue};
  const saved=changePromotion(access,terms);
  const active=changePromotion(access,{action:'activate',...saved});
  const draft:GuestDraft={kind:'booking',showId,venue,zone:'golden-circle',guests:3,first:'Lake',last:'Day',
    email:'buyer@example.invalid',phone:'+27820001234',company:'',requests:'',attending:'',callback:false,
    promoCode:code,meals:{'dietary-kosher':1},consent:true,ageVersion:ageRestrictionPolicy.version};
  const order=placeGuest('buyer',draft,randomUUID(),reviewGuest(draft).version,true);
  changePromotion(access,{action:'disable',...active});
  const b=store.prepare('SELECT id,ref,details,subtotal,addons,discount,paid,total FROM bookings WHERE ref=?').get(order.ref)!;
  const reference=calculatePublicBookingPricing({zoneId:'golden-circle',partySize:3,authoritativePricePerPerson:1250,
    addons:JSON.parse(String(b.details)).addons,includeGratuity:false,promo:{status:'valid',discountAmount:discountValue===100?4250:discountValue}});
  assert.deepEqual([b.subtotal,b.addons,b.discount,b.total],[reference.subtotal,reference.addonsTotal,reference.discountAmount,reference.total].map(r=>Math.round(r*100)));
  return {order,b,query:{...range,showId:String(showId)}};
}

test('a promo extending into a saved meal keeps both gross components and one discount in the release report and workbook',async()=>{
  const {b,query,order}=purchase(1,3876.25);
  assert.deepEqual([order.addons,order.discount,order.total,order.payment,order.fee],[50000,387625,37375,37375,1000]);
  const {report,filters}=financialReport(access,query);
  const payments=readPayments([{id:String(b.id),amountPaid:373.75}]);
  const release=buildBoxOfficeFinancialReport({bookings:report.bookings,payments,filters,refunds:[],audits:[]});
  assert.deepEqual(report.sales,{bookings:1,guests:3,bookingValue:373.75,amountPaid:373.75,outstanding:0});
  assert.deepEqual(report.revenue,{ticketSubtotal:3750,addons:500,discounts:3876.25,bookingFees:0,serviceCharge:0});
  assert.deepEqual(report.revenue,release.revenue);
  assert.deepEqual(report.cash,release.cash);
  assert.deepEqual(report.successfulPayments,release.successfulPayments);
  assert.equal(report.cash.transactionFees,10);
  assert.equal(report.cash.grossCashReceived,383.75);
  assert.equal(report.successfulPayments.rows[0].ticketSaleAmount,0);
  assert.deepEqual(report.reconciliation,{difference:0,warning:false});
  const book=new ExcelJS.Workbook();
  await book.xlsx.load((await successfulPayments(access,query)).bytes.buffer);
  const row=book.getWorksheet('SUCCESSFUL PAYMENTS')!.getRow(7);
  assert.deepEqual([3,6,7,8,10].map(i=>row.getCell(i).value),[b.ref,0,0,10,383.75]);
});

test('100% off with a meal retains one dated platform row, zero cash, zero fees and no provider evidence',async()=>{
  const {b,query,order}=purchase(2,100);
  assert.deepEqual([order.total,order.fee,order.balance,order.discount],[0,0,0,425000]);
  const result=financialReport(access,{...query,paymentStatus:'fully_paid'});
  const {report}=result;
  assert.ok(result.shows.some(s=>s.id==='2'));
  assert.deepEqual(report.sales,{bookings:1,guests:3,bookingValue:0,amountPaid:0,outstanding:0});
  assert.deepEqual(report.revenue,{ticketSubtotal:3750,addons:500,discounts:4250,bookingFees:0,serviceCharge:0});
  assert.deepEqual(report.cash,{bookingAppliedReceipts:0,transactionFees:0,grossCashReceived:0,netReceipts:0,bookingFees:0,refunds:0});
  const payments=readPayments([{id:String(b.id),amountPaid:0}]);
  assert.equal(payments.length,1);
  assert.equal(payments[0].method,'platform');
  assert.equal(payments[0].providerGrossAmount,0);
  assert.equal(payments[0].providerTransactionId,null);
  const release=buildBoxOfficeFinancialReport({bookings:report.bookings,payments,filters:result.filters,refunds:[],audits:[]});
  assert.deepEqual(report.successfulPayments,release.successfulPayments);
  assert.equal(report.successfulPayments.count,1);
  assert.equal(report.requiresReview.length,0);
  assert.equal(report.receipts[0].method,'Zero-value promotion');
  assert.equal(report.receipts[0].classification,'Full Payment');
  assert.equal(report.receipts[0].grossCash,0);
  assert.deepEqual(report.reconciliation,{difference:0,warning:false});
  const book=new ExcelJS.Workbook();
  await book.xlsx.load((await successfulPayments(access,query)).bytes.buffer);
  const row=book.getWorksheet('SUCCESSFUL PAYMENTS')!.getRow(7);
  assert.deepEqual([3,6,7,8,10].map(i=>row.getCell(i).value),[b.ref,0,0,0,0]);
  assert.equal(financialReport(access,{...query,paymentStatus:'deposit_paid'}).report.sales.bookings,0);
  store.prepare("UPDATE bookings SET created='2020-01-01 22:00:00' WHERE id=?").run(b.id);
  const period=financialReport(access,query).report;
  assert.equal(period.sales.bookings,0);
  assert.equal(period.successfulPayments.count,1);
  const old=financialReport(access,{...query,from:'2020-01-02',to:'2020-01-02'}).report;
  assert.equal(old.sales.bookings,1);
  assert.equal(old.receipts.length,0);
});

test('only the charged checkout reconciles to the provider file. An amount offered against an R0 order never creates credit',async()=>{
  const {order}=purchase(3,125.50);
  const query={...range,search:order.ref};
  const report=financialReport(access,query).report;
  assert.equal(report.sales.amountPaid,1650);
  assert.equal(report.sales.outstanding,2474.5);
  assert.equal(report.successfulPayments.rows[0].ticketSaleAmount,3624.5);
  const free=purchase(4,100).order;
  const csv=sampleHistory(access,venue);
  assert.ok(csv.includes(order.ref));
  assert.ok(!csv.includes(free.ref));
  const before=store.prepare('SELECT * FROM receipts ORDER BY id').all();
  const source=csv+'\r\n2026-12-26 10:00:00,Funds Received,100.00,-2.50,97.50,'+free.ref+',QA-ZERO,ZAR';
  const {id}=await importHistory(access,{csv:source,venue,fictional:true});
  const rows=reconciliationDesk(access,{venue,id:String(id)}).rows;
  const paid=rows.find(r=>r.ref===order.ref)!;
  assert.deepEqual([paid.result,paid.applied,paid.fee,paid.gross],['matched',165000,1000,166000]);
  const denied=rows.find(r=>r.ref===free.ref)!;
  assert.deepEqual([denied.result,denied.receipt,denied.applied,denied.candidates],['amount-mismatch',null,null,0]);
  assert.deepEqual(store.prepare('SELECT * FROM receipts ORDER BY id').all(),before);
});

test('mismatched promotion terms, unproved add-on totals and invalid zero receipts block report and export',async()=>{
  for(const [show,discount] of [[5,3800],[6,100]]){
    const {b,query}=purchase(show,discount);
    const summary=store.prepare('SELECT summary FROM guest_orders WHERE booking_id=?').get(b.id)!.summary;
    const check=async()=>{
      assert.throws(()=>financialReport(access,query),{status:409});
      await assert.rejects(successfulPayments(access,query),{status:409});
    };
    for(const field of ['promoRedemption.revision','promoRedemption.subtotalAmount','addons[0].price','addons[0].quantity',
      'addons[0].unitPrice','pricingProvenance.agreedPricePerPerson','operationalFinancialAgreement','valueAllocation']){
      store.prepare('UPDATE bookings SET details=json_set(details,?,0) WHERE id=?').run('$.'+field,b.id);
      await check();
      store.prepare('UPDATE bookings SET details=? WHERE id=?').run(b.details,b.id);
    }
    store.prepare("UPDATE guest_orders SET summary=json_set(summary,'$.addons',1) WHERE booking_id=?").run(b.id);
    await check();
    store.prepare('UPDATE guest_orders SET summary=? WHERE booking_id=?').run(summary,b.id);
    store.prepare('UPDATE receipts SET fee=fee+1 WHERE booking_id=?').run(b.id);
    await check();
    store.prepare('UPDATE receipts SET fee=fee-1 WHERE booking_id=?').run(b.id);
    assert.equal(financialReport(access,query).report.sales.bookings,1);
  }
});
