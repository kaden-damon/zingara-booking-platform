import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import ExcelJS from 'exceljs';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings,seatingZones} from '@/lib/zingaraDemo';
import {getShowWeekday} from '@/lib/managementAnalytics';
import {managementForecastHeaders} from '@/lib/exports/managementForecastWorkbook';
import {todaySA,type Access} from '../lib/access';
import {installAuth} from '../lib/auth-store';
import {settings} from '../lib/availability';
import {generateReport} from '../lib/calendar-report';
import {saveComp} from '../lib/comp-booking';
import {compShow} from '../lib/comp-desk';
import {db} from '../lib/db';
import {managementAnalytics} from '../lib/management-analytics';
import {forecast,forecastExport} from '../lib/forecast';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {changeStaff,staffList} from '../lib/staff';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
installAuth(store);
const owner:Access={user:{id:'owner',name:'Owner',role:'owner'},check(){},checkFresh(){}};
const finance:Access={...owner,user:{id:'staff',name:'Finance',role:'reviewer'}};
store.exec(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('staff','Staff','reviewer','local','unused','paired');
  INSERT INTO shows VALUES
  (1,'cape-town','2099-01-02','14:30','active',0,'{}','{}','{}'),
  (2,'cape-town','2099-01-02','19:00','special_event',0,'{}','{}','{}'),
  (3,'johannesburg','2099-01-02','16:00','sold_out',0,'{}','{}','{}'),
  (4,'cape-town','2099-02-02','18:00','active',0,'{}','{}','{}'),
  (5,'cape-town','2099-01-01','17:00','archived',0,'{}','{}','{}'),
  (6,'johannesburg','2099-01-01','18:00','venue_closure',0,'{}','{}','{}'),
  (7,'cape-town','2018-01-01','18:00','active',0,'{}','{}','{}'),
  (8,'johannesburg','${todaySA()}','00:01','active',0,'{}','{}','{}');
  INSERT INTO customers VALUES(1,'Private fictional purchaser',NULL);
  INSERT INTO bookings(id,ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,archived,imported,created,details)
    VALUES(1,'ZNG-FIRST1',1,1,'corporate-direct',6,'confirmed','deposit_paid','middle-ring',122333,55331,67002,0,1,'2024-03-14','{"origin":"corporate","corporate":true}'),
    (2,'ZNG-SEC222',1,1,'online',2,'checked_in','fully_paid','royal-balcony',10013,10013,0,0,1,'2024-03-14','{"origin":"data_import"}'),
    (3,'ZNG-THIRD3',1,1,'online',3,'pending_payment','pending_payment','golden-circle',50000,0,50000,0,1,'2024-03-14','{"origin":"customer_public"}'),
    (4,'ZNG-FOUR44',1,1,'online',20,'cancelled','cancelled','golden-circle',33333,0,0,0,1,'2024-03-14','{"origin":"customer_public"}'),
    (5,'ZNG-FIVE55',1,1,'online',21,'confirmed','fully_paid','middle-ring',10000,10000,0,1,1,'2024-03-14','{"origin":"customer_public"}'),
    (6,'ZNG-SIX666',3,1,'admin',5,'confirmed','comp_vip','royal-booths',0,0,0,0,1,'2024-03-14','{"origin":"admin_staff"}'),
    (7,'ZNG-SEVEN7',7,1,'online',900,'confirmed','unknown',NULL,45000,12345,32655,0,1,'2017-01-01','{"origin":"legacy_unknown"}');
  UPDATE bookings SET entitlements='[{"zoneId":"middle-ring","pax":2},{"zoneId":"royal-booths","pax":4}]' WHERE id=1;`);

const day={performanceFrom:'2099-01-02',performanceTo:'2099-01-02'};
const query=(filters:Record<string,string>={})=>forecast(owner,{...day,...filters}).rows;
const read=async(filters:Record<string,string>,access=owner)=>{
  const {bytes,name}=await forecastExport(access,filters);
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer);
  assert.deepEqual(workbook.worksheets.map(s=>s.name),['MANAGEMENT FORECAST']);
  const sheet=workbook.worksheets[0];
  assert.deepEqual((sheet.getRow(4).values as string[]).slice(1),managementForecastHeaders);
  return {name,sheet};
};

test('SAST show scope, same-day performances, zero demand and saved split allocations incl. imported days',()=>{
  const data=forecast(owner,{});
  assert.deepEqual(data.rows.map(r=>r.id),['8','1','3','2','4']);
  assert.equal(JSON.stringify(data).includes('Private fictional purchaser'),false);
  assert.equal(JSON.stringify(data).includes('ZNG-FIRST1'),false);
  const rows=query();
  assert.deepEqual(rows.map(r=>r.guests),[11,5,0]);
  const sum=seatingZones.reduce((n,z)=>n+(settings().zonePricing[z.id].maxSeats??0),0);
  assert.deepEqual(rows[0],{
    id:'1',date:day.performanceFrom,showTime:'14:30',venue:'cape-town',guests:11,zoneGuests:{gc:3,mr:2,pb:4,rb:2},
    occupancy:11/sum*100,amountPaid:653.44,confirmed:1,depositPaid:1,fullyPaid:1,complimentary:0,attention:'',
  });
  assert.equal(rows[1].complimentary,1);
  assert.equal(rows[2].amountPaid,0);
  assert.equal(rows[2].attention,'');
  const past=forecast(owner,{scope:'all'}).rows[0];
  assert.equal(past.id,'7');
  assert.equal(past.amountPaid,123.45);
  assert.equal(past.depositPaid+past.fullyPaid+past.complimentary,0);
  assert.deepEqual(past.zoneGuests,{gc:0,mr:0,pb:0,rb:0});
  assert.match(past.attention,/Capacity issue.*Zone unknown · 900/);
});

test('management acquisition separates legacy origin from snapshot provenance, archived sales, demand and receipt evidence',()=>{
  const params={performanceId:'1',bookingCreatedFrom:'2024-03-14',bookingCreatedTo:'2024-03-14'};
  const report=managementAnalytics(owner,params);
  assert.deepEqual([report.core.bookings,report.core.guests,report.core.cancelled,report.payments.successfulPaymentCount],[4,50,1,0]);
  assert.equal(report.snapshot,4);
  assert.equal(report.unknown,4);
  assert.equal(report.performanceDemand[0].guests,11);
  assert.equal(report.sourceAnalysis.find(r=>r.source==='imported')?.guests,2);
  assert.equal(managementAnalytics(owner,{...params,source:'imported'}).core.guests,2);
  assert.equal(managementAnalytics(owner,{...params,bookingCreatedTo:'2024-03-13',bookingCreatedFrom:''}).core.guests,0);
  assert.doesNotMatch(JSON.stringify(report),/ZNG-FIRST1|Private fictional/);
  for(const input of [{scope:'all'},{bookingCreatedFrom:'2027-02-29'},{bookingCreatedFrom:['2026-02-28']},{...params,bookingCreatedTo:'2024-02-02'}])
    assert.throws(()=>managementAnalytics(owner,input),{status:400});
});

test('primary section, activity source, payment, booking status and weekday use released forecast semantics',()=>{
  assert.deepEqual(query({seatingZone:'Middle Ring'})[0].zoneGuests,{gc:0,mr:2,pb:4,rb:0});
  assert.equal(query({seatingZone:'Private Booths'})[0].guests,0);
  assert.equal(query({bookingType:'corporate'})[0].guests,6);
  assert.equal(query({bookingType:'standard'})[0].guests,5);
  for(const [source,count] of [['public',3],['staff',0],['imported',2],['corporate',6]] as const)
    assert.equal(query({source})[0].guests,count);
  assert.equal(query({bookingStatus:'cancelled'})[0].guests,20);
  assert.equal(query({bookingStatus:'checked_in'})[0].guests,2);
  assert.equal(query({paymentStatus:'fully_paid'})[0].amountPaid,100.13);
  const dayOfWeek=getShowWeekday(day.performanceFrom);
  assert.equal(query({dayOfWeek:String(dayOfWeek)}).length,3);
  assert.equal(query({dayOfWeek:String((dayOfWeek+1)%7)}).length,0);
  assert.equal(query({performanceId:'3'})[0].venue,'johannesburg');
});

test('scoped workbook retains the exact 14 columns, every matching show and recorded totals',async()=>{
  const {name,sheet}=await read(day);
  assert.equal(name,'Zingara_Management_Forecast_2099-01-02_to_2099-01-02.xlsx');
  assert.equal(sheet.rowCount,7);
  assert.equal(sheet.columnCount,14);
  query().forEach((row,i)=>{
    const cells=sheet.getRow(i+5);
    assert.equal((cells.getCell(1).value as Date).toISOString().slice(0,10),row.date);
    assert.deepEqual(Array.from({length:12},(_,i)=>cells.getCell(i+2).value),[
      row.venue==='cape-town'?'CPT':'JHB',row.guests,row.zoneGuests.gc,row.zoneGuests.mr,row.zoneGuests.pb,row.zoneGuests.rb,
      row.occupancy/100,row.amountPaid,row.confirmed,row.depositPaid,row.fullyPaid,row.complimentary]);
  });
  const history=(await read({scope:'all',performanceId:'7'})).sheet;
  assert.equal(history.rowCount,5);
  assert.match(String(history.getCell('N5').value),/Capacity issue.*Zone unknown/);
  assert.doesNotMatch(String(history.getCell('A2').value),/Current to future/);
  assert.equal((await read({performanceId:'7'})).sheet.rowCount,4);
  const entry=store.prepare("SELECT data FROM events WHERE action='analytics.management_forecast_exported' ORDER BY id LIMIT 1").get()!;
  assert.deepEqual(JSON.parse(String(entry.data)),{performance_count:3,scope:'future',venue:'all'});
});

test('native settlement and complimentary evidence stay independent from later catalogue changes',async()=>{
  const draft:GuestDraft={kind:'booking',showId:4,venue:'cape-town',zone:'golden-circle',guests:3,
    first:'Pat',last:'Example',email:'forecast@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,
    attending:'',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const order=placeGuest('guest',draft,randomUUID(),reviewGuest(draft).version,true);
  saveComp(owner,{action:'create',request:randomUUID(),show:4,version:compShow(owner.user,4).version,category:'standard',guests:2,
    zone:'golden-circle',first:'Avery',last:'Guest',email:'comp@example.invalid',phone:'',consent:true,ageVersion:ageRestrictionPolicy.version});
  const scope={performanceId:'4'};
  const current=forecast(owner,scope).rows[0];
  assert.equal(current.guests,5);
  assert.equal(current.complimentary,1);
  assert.equal(current.depositPaid,1);
  assert.equal(current.amountPaid,order.payment/100);
  const after=structuredClone(config);
  after.zonePricing['golden-circle'].price=1;
  store.prepare('UPDATE environment SET settings=?').run(JSON.stringify(after));
  assert.deepEqual(forecast(owner,scope).rows[0],current);
  const receipt=store.prepare("SELECT id FROM receipts WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)").get(order.ref)!;
  try{
    store.prepare('UPDATE receipts SET amount=amount+1 WHERE id=?').run(receipt.id);
    assert.throws(()=>forecast(owner,scope),{status:409});
    await assert.rejects(forecastExport(owner,scope),{status:409});
    assert.equal(query()[0].amountPaid,653.44);
  }finally{
    store.prepare('UPDATE receipts SET amount=amount-1 WHERE id=?').run(receipt.id);
    store.prepare('UPDATE environment SET settings=?').run(JSON.stringify(config));
  }
});

test('venue scope before reads and exports, fresh session, shared lease, strict inputs and invalid allocations',async()=>{
  assert.throws(()=>forecast(finance,{}),{status:403});
  assert.throws(()=>managementAnalytics(finance,{}),{status:403});
  await assert.rejects(forecastExport(finance,{}),{status:403});
  const {id:target,version,revision}=staffList(owner.user)[0];
  changeStaff(owner,{target,version,revision,role:'finance',venues:['cape-town']});
  const data=forecast(finance,day);
  assert.deepEqual(data.rows.map(s=>s.id),['1','2']);
  assert.ok(data.options.every(s=>s.venue==='cape-town'));
  assert.equal(data.selected.venue,'cape-town');
  for(const filters of [{venue:'johannesburg'},{performanceId:'3'}]){
    assert.throws(()=>forecast(finance,filters),{status:403});
    assert.throws(()=>managementAnalytics(finance,filters),{status:403});
    await assert.rejects(forecastExport(finance,filters),{status:403});
  }
  for(const filters of [{scope:'past'},{performanceFrom:'2025-02-30'},{...day,performanceTo:'2024-12-31'},
    {performanceId:'-1'},{source:'all '},{dayOfWeek:'1,1'},{dayOfWeek:'7'},{paymentStatus:'paid'},
    {venue:['cape-town']},{bookingType:'buyout'},{view:'all'},{bookingCreatedFrom:'2020-01-01'},{group:'all'}])
    assert.throws(()=>forecast(finance,filters),{status:400});
  await assert.rejects(forecastExport({...finance,checkFresh(){throw Error('expired')}},day),/expired/);
  await generateReport(owner,'table-plan',{show:1},()=>0,async()=>{
    await assert.rejects(forecastExport(finance,day),{status:409});
  });
  const {sheet}=await read(day,finance);
  assert.equal(sheet.rowCount,6);
  assert.equal(sheet.getCell('B5').value,'CPT');
  assert.equal(sheet.getCell('B6').value,'CPT');
  store.exec(`UPDATE bookings SET entitlements='[{"zoneId":"middle-ring","pax":12}]' WHERE id=1`);
  assert.throws(()=>forecast(finance,day),{status:409});
  await assert.rejects(forecastExport(finance,day),{status:409});
  assert.equal(query({venue:'johannesburg'}).length,1);
});
