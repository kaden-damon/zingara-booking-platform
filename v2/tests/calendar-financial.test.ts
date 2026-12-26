import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import ExcelJS from 'exceljs';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {todaySA} from '../lib/access';
import {actOnLink,linkPanel} from '../lib/balance-links';
import {financialReport,successfulPayments} from '../lib/calendar-financial';
import {generateReport} from '../lib/calendar-report';
import {installAuth} from '../lib/auth-store';
import {db} from '../lib/db';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {manageBooking} from '../lib/management';
import {paymentRecord,recordEft,correctEft} from '../lib/payments';
import {staffList,changeStaff} from '../lib/staff';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)
  Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const owner={id:'owner',role:'owner',name:'Owner'} as const;
const guest={id:'guest',role:'reviewer',name:'Guest'} as const;
const access={user:owner,check(){},checkFresh(){}};
const limited={...access,user:guest};
const today=todaySA(),day={from:today,to:today};
function purchase(id:number,venue:'cape-town'|'johannesburg',full=false){
  const draft:GuestDraft={kind:'booking',showId:id,venue,guests:3,zone:'golden-circle',first:'Lake',last:'Day',
    email:'booker@example.invalid',phone:'+27 82 123 4567',company:'',requests:'',attending:'',callback:false,meals:{},consent:true,
    ageVersion:ageRestrictionPolicy.version};
  store.prepare("INSERT INTO shows VALUES(?,?,'2099-02-10','18:00','active',0,?,'{}','{}')")
    .run(id,venue,JSON.stringify({enabled:true,paymentPolicy:full?'full-payment-only':'standard',zonePrices:{'golden-circle':1250}}));
  return placeGuest(guest.id,draft,randomUUID(),reviewGuest(draft).version,true);
}

test('isolated decision, corrected and zeroed EFTs and separate balance checkout reconcile against reopened release workbook',async()=>{
  assert.equal(financialReport(access,day).report.sales.bookings,0);
  const {ref}=purchase(1,'cape-town');
  const query={...day,search:ref};
  const read=()=>financialReport(access,query).report;
  assert.deepEqual(read().sales,{bookings:1,guests:3,amountPaid:1650,bookingValue:3750,outstanding:2100});
  assert.deepEqual(read().cash,{bookingAppliedReceipts:1650,bookingFees:10,grossCashReceived:1660,netReceipts:1660,refunds:0,transactionFees:10});
  assert.deepEqual(read().revenue,{bookingFees:0,serviceCharge:0,ticketSubtotal:3750,addons:0,discounts:0});
  assert.equal(read().receipts[0].classification,'Deposit');
  assert.equal(read().receipts[0].method,'Isolated checkout');
  assert.equal(read().receipts[0].providerTransactionId,null);
  const version=()=>paymentRecord(owner,ref).version;
  const settle=(received:string,bank:string)=>recordEft(access,{confirmed:true,ref,version:version(),request:randomUUID(),
    received,amount:'100.01',bank,note:'Fictional receipt'});
  const {receipt}=settle('2020-02-29','prior day');
  const revise=(amount:string)=>correctEft(access,{receipt,version:version(),request:randomUUID(),ref,amount});
  const previous=()=>financialReport(access,{from:'2020-02-29',to:'2020-02-29'}).report;
  assert.equal(previous().sales.bookings,0);
  assert.equal(previous().receipts[0].date,'2020-02-29');
  assert.equal(previous().cash.grossCashReceived,100.01);
  assert.equal(read().cash.grossCashReceived,1660);
  revise('59.99');
  assert.equal(previous().cash.grossCashReceived,59.99);
  revise('0');
  assert.equal(previous().receipts.length,0);
  settle(today,'current day');
  const {id}=actOnLink(access,{request:randomUUID(),action:'create',ref,revision:linkPanel(owner,ref)!.revision});
  const command={id,ref,request:randomUUID(),action:'pay'};
  actOnLink(limited,command);actOnLink(limited,command);
  const {sales,cash,successfulPayments:payments,reconciliation}=read();
  assert.equal(sales.amountPaid,3750);
  assert.equal(sales.outstanding,0);
  assert.equal(cash.bookingAppliedReceipts,3750);
  assert.equal(cash.transactionFees,20);
  assert.equal(cash.grossCashReceived,3770);
  assert.equal(payments.count,3);
  assert.equal(payments.amountReceived,3770);
  assert.equal(payments.bookingFees,20);
  assert.deepEqual(reconciliation,{difference:0,warning:false});
  assert.equal(payments.rows.filter(p=>p.paymentType==='Balance Payment').length,2);
  const {name,bytes}=await successfulPayments(access,query);
  assert.equal(name,'Zingara_Successful_Payments_'+today+'_to_'+today+'.xlsx');
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(bytes.buffer);
  const sheet=book.getWorksheet('SUCCESSFUL PAYMENTS')!;
  assert.match(String(sheet.getCell('A3').value),/Amount received R3770.00/);
  assert.match(String(sheet.getCell('A5').value),/Imported receipts/);
  assert.equal(sheet.getCell('H6').value,'Booking Fee');
  assert.equal(sheet.getCell('J6').value,'Amount Paid');
  assert.equal(sheet.rowCount,9);
  for(const [index,payment] of payments.rows.entries()){
    const row=sheet.getRow(index+7);
    const date=row.getCell(1);
    assert.equal((date.value as Date).toISOString().slice(0,10),today);
    if(payment.bookingFee===0)assert.equal(date.numFmt,'dd mmm yyyy');
    else assert.match(date.numFmt,/hh:mm/);
    assert.equal(row.getCell(3).value,ref);
    assert.equal(row.getCell(6).value,3750);
    assert.equal(row.getCell(7).value,0);
    assert.equal(row.getCell(8).value,payment.bookingFee);
    assert.equal(row.getCell(10).value,payment.amountPaid);
  }
});

test('SAST booking dates, full payments and cancelled sales stay distinct from payment dates and refund claims',()=>{
  const {ref}=purchase(2,'johannesburg',true);
  const query={...day,showId:'2'};
  const read=()=>financialReport(access,query).report;
  assert.equal(read().receipts[0].classification,'Full Payment');
  store.prepare("UPDATE bookings SET created='2020-02-29 22:00:00' WHERE ref=?").run(ref);
  assert.equal(read().sales.bookings,0);
  assert.equal(read().successfulPayments.count,1);
  const other=()=>financialReport(access,{from:'2020-03-01',to:'2020-03-01',showId:'2'}).report;
  assert.equal(other().sales.bookingValue,3750);
  assert.equal(other().cash.grossCashReceived,0);
  const preview=manageBooking(access,{ref,action:'cancellation-preview'},true);
  manageBooking(access,{action:'cancel',ref,reason:'Fictional cancellation',request:randomUUID(),revision:preview.revision},true);
  assert.equal(other().sales.bookings,0);
  assert.equal(read().successfulPayments.count,1);
  assert.equal(read().cash.refunds,0);
  assert.equal(read().cash.netReceipts,3760);
});

test('imports cannot invent payment dates, bad evidence fails closed and scoped access applies to data and downloads',async()=>{
  installAuth(store);
  store.exec(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES
    ('owner','Owner','owner','local','unused','paired'),('guest','Staff','reviewer','local','unused','paired');
    INSERT INTO customers(id,name) VALUES(90,'Fictional import');
    INSERT INTO bookings(id,ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,imported)
      VALUES(90,'ZNG-ACD123',1,90,'online',3,'confirmed','fully_paid','golden-circle',30200,30200,0,1);
    INSERT INTO receipts(booking_id,amount,fee,status) VALUES(90,30200,0,'fully_paid');`);
  assert.equal(financialReport(access,{...day,search:'ZNG-ACD123'}).report.receipts.length,0);
  assert.throws(()=>financialReport(limited,day),{status:403});
  await assert.rejects(successfulPayments(limited,day),{status:403});
  const {id:target,version,revision}=staffList(owner)[0];
  changeStaff(access,{target,version,revision,role:'finance',venues:['cape-town']});
  const result=financialReport(limited,day);
  assert.deepEqual(result.permitted,['cape-town']);
  assert.equal(result.filters.location,'cape-town');
  assert.deepEqual(result.shows.map(s=>s.id),['1']);
  assert.equal(result.report.successfulPayments.count,3);
  assert.equal(result.report.locations.johannesburg.cashReceived,0);
  assert.equal(financialReport(limited,{paymentStatus:'deposit_paid'}).report.sales.bookings,0);
  for(const extra of [{location:'johannesburg'},{showId:'2'}]){
    assert.throws(()=>financialReport(limited,{...day,...extra}),{status:403});
    await assert.rejects(successfulPayments(limited,{...day,...extra}),{status:403});
  }
  for(const extra of [{from:'2020-02-30'},{location:'x'},{bookingType:'x'},{search:['y']},{showId:'-1'},{format:'xlsx'}])
    assert.throws(()=>financialReport(limited,{...day,...extra}),{status:400});
  await assert.rejects(successfulPayments({...limited,checkFresh(){throw Error('expired');}},day),/expired/);
  await generateReport(access,'table-plan',{show:1},()=>0,async()=>{
    await assert.rejects(successfulPayments(limited,day),{status:409});
  });
  const out=await successfulPayments(limited,day);
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(out.bytes.buffer);
  assert.match(String(book.getWorksheet('SUCCESSFUL PAYMENTS')!.getCell('A2').value),/CPT/);
  store.exec('UPDATE receipts SET fee=fee+1 WHERE booking_id=1 AND id=1');
  assert.throws(()=>financialReport(limited,day),{status:409});
  await assert.rejects(successfulPayments(limited,day),{status:409});
});
