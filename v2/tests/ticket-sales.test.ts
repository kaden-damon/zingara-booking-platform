import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import ExcelJS from 'exceljs';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {getSastDateKey} from '@/lib/ticketSalesReport';
import {type Access} from '../lib/access';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff,staffList} from '../lib/staff';
import {placeGuest,reviewGuest,reserveGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {changePromotion} from '../lib/promotions-settings';
import {recordEft,paymentRecord,correctEft} from '../lib/payments';
import {manageBooking} from '../lib/management';
import {compShow} from '../lib/comp-desk';
import {saveComp} from '../lib/comp-booking';
import {generateReport} from '../lib/calendar-report';
import {ticketSales,ticketSalesExport,ticketSalesRanges} from '../lib/ticket-sales';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)
  Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const access:Access={user:{id:'owner',name:'Owner',role:'owner'},check(){},checkFresh(){}};
const finance:Access={...access,user:{id:'staff',name:'Fictional',role:'reviewer'}};
installAuth(store);
store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('staff','Staff','reviewer','local','unused','paired')");
for(const id of [1,2,3,4]){
  store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30','active',0,?,'{}','{}')")
    .run(id,id===2?'johannesburg':'cape-town','2099-02-1'+id,JSON.stringify({
      enabled:true,paymentPolicy:id===2?'full-payment-only':'standard',zonePrices:{'golden-circle':1250}}));
}
function order(showId:number,created:string,hold=false,promoCode?:string){
  const draft:GuestDraft={kind:'booking',showId,venue:showId===2?'johannesburg':'cape-town',zone:'golden-circle',guests:3,
    first:'Pat',last:'Example',email:'sales@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,
    attending:'',requests:'',meals:{},consent:true,promoCode,ageVersion:ageRestrictionPolicy.version};
  const key=randomUUID(),version=reviewGuest(draft).version;
  const ref=hold?reserveGuest('guest',draft,key,version,true):placeGuest('guest',draft,key,version,true).ref;
  store.prepare('UPDATE bookings SET created=? WHERE ref=?').run(created,ref);
  return ref;
}
const day={from:'2026-10-01',to:'2026-10-01'};
const read=(extra:Record<string,string>={})=>ticketSales(access,{...day,...extra}).report;

test('SAST sale boundaries, partial and full purchases, unpaid entitlements, COMP, cancelled and unreliable imports',async()=>{
  const ranges=ticketSalesRanges('2026-10-02');
  assert.deepEqual(ranges.Yesterday,day);
  assert.deepEqual(ranges.Campaign,{from:'2026-09-30',to:day.to});
  assert.deepEqual(ranges['Last 30 Days'],{from:'2026-09-03',to:'2026-10-02'});
  assert.equal(read().summary.bookings,0);
  const start=order(1,'2026-09-30 22:00:00'),end=order(2,'2026-10-01 21:59:59.999');
  order(1,'2026-09-30 21:59:59.999');
  order(2,'2026-10-01 22:00:00');
  const pending=order(1,'2026-10-01 14:20:00',true);
  const cancelled=order(1,'2026-10-01 08:10:00');
  const preview=manageBooking(access,{ref:cancelled,action:'cancellation-preview'},true);
  manageBooking(access,{ref:cancelled,action:'cancel',revision:preview.revision,request:randomUUID(),reason:'Fictional cancellation'},true);
  const comp=saveComp(access,{action:'create',request:randomUUID(),show:1,version:compShow(access.user,1).version,
    category:'standard',guests:3,zone:'golden-circle',first:'Fictional',last:'Comp',email:'qa@example.invalid',phone:'',
    consent:true,ageVersion:ageRestrictionPolicy.version});
  store.prepare("UPDATE bookings SET created='2026-10-01 14:00:00' WHERE ref=?").run(comp.ref);
  store.exec(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,created,imported)
    VALUES('ZNG-SAMPLE',1,1,'online',17,'confirmed','fully_paid','middle-ring',2712000,2712000,0,'2026-10-01',1),
      ('ZNG-BUYOUT',2,1,'corporate-direct',400,'confirmed','fully_paid','buyout',9000000,9000000,0,'2026-10-01 08:00:00',0)`);
  const report=read();
  assert.deepEqual(report.rows.map(r=>r.bookingReference),[end,pending,start]);
  assert.ok(report.rows.every(r=>r.saleDate===day.from&&r.performanceDate.startsWith('2099-02-')));
  assert.deepEqual(report.summary,{ticketsSold:6,bookings:3,bookingValue:11250,amountPaid:5400,outstanding:5850});
  assert.deepEqual(report.excluded,{complimentary:1,importedUnreliableSaleDate:1,inactiveLifecycle:1,unpaidTicketEntitlements:3});
  assert.equal(report.unsupportedBuyouts,1);
  assert.deepEqual(report.daily,[{date:day.from,...report.summary}]);
  assert.deepEqual(report.venues.map(r=>[r.venue,r.ticketsSold,r.amountPaid]),[['cape-town',3,1650],['johannesburg',3,3750]]);
  assert.equal(read({bookingType:'buyout'}).rows.length,0);
  assert.equal(read({paymentStatus:'unpaid'}).summary.ticketsSold,0);
  assert.equal(read({paymentStatus:'paid'}).rows[0].bookingReference,end);
  assert.equal(read({paymentStatus:'partially-paid'}).rows[0].bookingReference,start);
  assert.equal(read({performanceId:'1'}).summary.bookings,2);
  const filter={...day,page:'7000',pageSize:'1'};
  const last=read(filter);
  assert.deepEqual(last.pagination,{page:3,pageSize:1,totalRows:3,totalPages:3});
  assert.equal(last.rows[0].bookingReference,start);
  assert.equal(last.summary.bookings,3);
  const {bytes,name}=await ticketSalesExport(access,filter);
  assert.equal(name,'Zingara_Ticket_Sales_ALL_2026-10-01_to_2026-10-01.xlsx');
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(bytes.buffer);
  assert.deepEqual(book.worksheets.map(s=>s.name),['SUMMARY','DAILY BREAKDOWN','VENUE COMPARISON','BOOKING DETAIL']);
  const detail=book.getWorksheet('BOOKING DETAIL')!;
  assert.equal(detail.rowCount,7);
  assert.equal(detail.getCell('C7').value,start);
  assert.equal((detail.getCell('B7').value as Date).toISOString(),'2026-10-01T00:00:00.000Z');
  assert.equal((detail.getCell('B5').value as Date).toISOString(),'2026-10-01T23:59:59.999Z');
  assert.equal(detail.getCell('L7').value,'2099-02-11');
  assert.equal(detail.getCell('H6').value,0);
  assert.equal(detail.getCell('J7').value,1650);
  assert.ok(detail.autoFilter?.toString().includes('A4:M4'));
  assert.equal(book.getWorksheet('SUMMARY')!.getCell('B5').value,6);
  assert.equal(book.getWorksheet('SUMMARY')!.getCell('B10').value,1);
  assert.equal(book.getWorksheet('SUMMARY')!.getCell('B14').value,1);
  assert.equal(book.getWorksheet('DAILY BREAKDOWN')!.getCell('E5').value,5400);
  assert.equal(book.getWorksheet('VENUE COMPARISON')!.getCell('F5').value,5850);
});

test('Current receipts follow the original sale through later EFT, corrections and zero-payment promotions',()=>{
  const ref=order(3,'2025-01-05 00:00:00');
  const query={from:'2025-01-05',to:'2025-01-05'};
  const version=()=>paymentRecord(access.user,ref).version;
  const {receipt}=recordEft(access,{confirmed:true,ref,version:version(),request:randomUUID(),received:'2025-03-01',
    amount:'125.05',bank:'Fictional',note:'Test EFT'});
  assert.equal(read(query).summary.amountPaid,1775.05);
  assert.equal(read({from:'2025-03-01',to:'2025-03-01'}).summary.bookings,0);
  for(const amount of ['100.01','0']){
    correctEft(access,{ref,receipt,version:version(),request:randomUUID(),amount});
    const result=read(query);
    assert.equal(result.summary.amountPaid,1650+Number(amount));
    assert.equal(result.summary.ticketsSold,3);
  }
  const code='FULLONLY';
  const promo=changePromotion(access,{action:'create',name:'Fictional',code,discountType:'percentage',
    discountValue:100,usageLimit:1,location:'cape-town',showId:3,validFrom:'',validUntil:''});
  changePromotion(access,{action:'activate',...promo});
  order(3,'2025-01-05 01:00:00',false,code);
  const result=read({...query,paymentStatus:'paid'});
  assert.deepEqual(result.summary,{ticketsSold:3,bookings:1,bookingValue:0,amountPaid:0,outstanding:0});
  assert.equal(getSastDateKey(result.rows[0].saleTimestamp),query.from);
});

test('Native grouped entitlements use saved zones and one sale, without guessing a buyout ticket count',()=>{
  const ref=order(4,'2025-09-06 14:00:00');
  store.prepare(`UPDATE bookings SET source='corporate-direct',entitlements=?,details=json_set(details,'$.companyName',?)
     WHERE ref=?`).run(JSON.stringify([{zoneId:'golden-circle',pax:1},{zoneId:'middle-ring',pax:1}]),'Fictional company',ref);
  const result=read({from:'2025-09-06',to:'2025-09-06',bookingType:'corporate'});
  assert.equal(result.rows[0].customerName,'Fictional company');
  assert.equal(result.summary.ticketsSold,2);
  assert.equal(result.summary.bookings,1);
});

test('Venue isolation before pagination, sensitive export checks, concurrent lock and mismatched receipts fail closed',async()=>{
  assert.throws(()=>ticketSales(finance,day),{status:403});
  await assert.rejects(ticketSalesExport(finance,day),{status:403});
  const {id:target,version,revision}=staffList(access.user)[0];
  changeStaff(access,{target,version,revision,role:'finance',venues:['cape-town']});
  const {report}=ticketSales(finance,day);
  assert.deepEqual(report.venues.map(v=>v.venue),['cape-town']);
  assert.deepEqual(report.performances.map(v=>v.id),['1']);
  assert.equal(report.summary.bookings,2);
  assert.equal(report.unsupportedBuyouts,0);
  for(const extra of [{venue:'johannesburg'},{performanceId:'2'}]){
    assert.throws(()=>ticketSales(finance,{...day,...extra}),{status:403});
    await assert.rejects(ticketSalesExport(finance,{...day,...extra}),{status:403});
  }
  for(const extra of [{from:'2026-02-30'},{to:'2020-01-01'},{venue:['cape-town']},{bookingType:'new'},
    {paymentStatus:'fully_paid'},{pageSize:'0'},{performanceId:'-1'},{format:'xlsx'},{search:'guest'}])
    assert.throws(()=>ticketSales(finance,{...day,...extra}),{status:400});
  await assert.rejects(ticketSalesExport({...finance,checkFresh(){throw Error('expired')}},day),/expired/);
  await generateReport(access,'table-plan',{show:1},()=>0,async()=>{
    await assert.rejects(ticketSalesExport(finance,day),{status:409});
  });
  const {bytes,name}=await ticketSalesExport(finance,day);
  assert.equal(name,'Zingara_Ticket_Sales_CPT_2026-10-01_to_2026-10-01.xlsx');
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(bytes.buffer);
  assert.equal(book.getWorksheet('VENUE COMPARISON')!.rowCount,5);
  assert.equal(book.getWorksheet('BOOKING DETAIL')!.rowCount,6);
  const initial=report.rows.find(r=>r.amountPaid>0)!;
  store.prepare('UPDATE receipts SET fee=fee+1 WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)').run(initial.bookingReference);
  assert.throws(()=>ticketSales(finance,day),{status:409});
  await assert.rejects(ticketSalesExport(finance,day),{status:409});
  assert.equal(store.prepare("SELECT action FROM events WHERE target='analytics-heavy-report' ORDER BY id DESC LIMIT 1").get()?.action,'report.failed');
  assert.equal(read({venue:'johannesburg'}).summary.ticketsSold,3);
});
