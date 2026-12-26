import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync,copyFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import JSZip from 'jszip';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {getDailyAnalyticsWindow} from '@/lib/dailyAnalytics';
import {db} from '../lib/db';
import {todaySA,type Access} from '../lib/access';
import {placeGuest,reviewGuest,reserveGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {decideLocalCheckout} from '../lib/checkout';
import {recordEft,paymentRecord} from '../lib/payments';
import {manageBooking} from '../lib/management';
import {changeStaff} from '../lib/staff';
import {installAuth} from '../lib/auth-store';
import {generateReport} from '../lib/calendar-report';
import {dailyAnalytics,dailyExport} from '../lib/daily-analytics';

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
for(let id=1;id<=9;id++){
  store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30','active',0,?,'{}','{}')")
    .run(id,id===2?'johannesburg':'cape-town','2099-02-1'+id,JSON.stringify({
      enabled:true,paymentPolicy:id===2?'full-payment-only':'standard',zonePrices:{'golden-circle':1250}}));
}
const original=process.cwd();
const tmp=mkdtempDisposableSync(join(tmpdir(),'z2-daily-'));
before(()=>{
  const template='src/templates/Zingara_Daily_Analytics_Master_Template.xlsx';
  mkdirSync(join(tmp.path,'src/templates'),{recursive:true,mode:0o700});
  copyFileSync('../'+template,join(tmp.path,template));
  process.chdir(tmp.path);
});
after(()=>{process.chdir(original);tmp.remove()});
const day=todaySA();
const next=Date.parse(day+'T12:00:00+02:00')+86400000;
const scope={date:day,venue:'cape-town'};
function purchase(showId:number,hold=false,email='native@example.invalid'){
  const draft:GuestDraft={kind:'booking',showId,venue:showId===2?'johannesburg':'cape-town',zone:'golden-circle',guests:3,
    first:'Private',last:'Person',email,phone:'+27 82 123 4567',company:'',callback:false,
    attending:'',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const key=randomUUID(),version=reviewGuest(draft).version;
  const ref=hold?reserveGuest('guest',draft,key,version,true):placeGuest('guest',draft,key,version,true).ref;
  return {ref,key};
}

test('day one, empty workbook, invalid and unfinished days and denied downloads',async()=>{
  await assert.rejects(dailyAnalytics(finance,{}),{status:403});
  await assert.rejects(dailyExport(finance,{}),{status:403});
  for(const extra of [{date:day},{date:'2026-08-31'},{date:'2026-09-31'},{venue:'unknown'},{venue:['cape-town']},
    {format:'xlsx'},{q:'query'}]){
    await assert.rejects(dailyAnalytics(access,extra),{status:400});
    await assert.rejects(dailyExport(access,extra),{status:400});
  }
  const params={date:'2026-09-01'};
  const {report}=await dailyAnalytics(access,params);
  assert.equal(report.dayNumber,1);
  assert.equal(report.strongestPerformance,null);
  assert.equal(report.strongestSeating,null);
  const {name,bytes}=await dailyExport(access,params);
  assert.equal(name,'Zingara_Day_1_Analytics_2026-09-01.xlsx');
  const zip=await JSZip.loadAsync(bytes);
  const xml=await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  assert.match(xml,/ISOLATED ANALYTICS/);
  assert.match(xml,/No seating demand/);
  assert.doesNotMatch(xml,/Production|LIVE PLATFORM|0 Apple Wallet|genuine/i);
});

test('public local bookings, archived attempts, exclusions, cancellations, older payments and isolated workbook match',async t=>{
  const first=purchase(1),other=purchase(2),pending=purchase(3,true),archive=purchase(4,true);
  decideLocalCheckout('guest',archive.key,'failed');
  const synthetic=purchase(5,false,'qa@example.invalid');
  const cancelled=purchase(6),prior=purchase(7);
  const quote=manageBooking(access,{action:'cancellation-preview',ref:cancelled.ref},true);
  assert.ok('revision' in quote);
  manageBooking(access,{action:'cancel',ref:cancelled.ref,revision:quote.revision,request:randomUUID(),reason:'Fictional cancellation'},true);
  recordEft(access,{confirmed:true,ref:first.ref,version:paymentRecord(access.user,first.ref).version,request:randomUUID(),
    received:day,amount:'100.01',bank:'Fictional receipt',note:'Fictional receipt'});
  store.prepare("UPDATE bookings SET created=datetime(?,'-1 second') WHERE ref=?").run(day+'T00:00:00+02:00',prior.ref);
  store.exec(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,imported)
    VALUES('ZNG-IMPORT',1,1,'online',80,'confirmed','fully_paid','golden-circle',400000,400000,0,1),
          ('ZNG-NATIVE',1,1,'admin',1,'new','pending_payment','golden-circle',70000,0,70000,0)`);
  t.mock.timers.enable({apis:['Date'],now:next});
  changeStaff(access,{target:'staff',version:1,revision:0,role:'finance',venues:['cape-town']});
  const visible=await dailyAnalytics(finance,{date:day,venue:'all'});
  assert.deepEqual(visible.selected,scope);
  assert.deepEqual(visible.permitted,['cape-town']);
  const {report}=visible;
  assert.deepEqual(report.excluded,{otherActivity:1,synthetic:1,checkoutResidues:1});
  assert.equal(report.summary.totalBookings,3);
  assert.equal(report.summary.guests,9);
  assert.equal(report.summary.newCustomers,3);
  assert.equal(report.summary.completeContactCustomers,3);
  assert.equal(report.summary.cancelled,1);
  assert.equal(report.summary.confirmed,1);
  assert.equal(report.summary.pending,1);
  assert.equal(report.summary.grossValue,11250);
  assert.equal(report.summary.outstanding,5749.99);
  assert.equal(report.payments.successfulApplied,3400.01);
  assert.equal(report.payments.providerGross,3320);
  assert.equal(report.payments.transactionFees,20);
  assert.equal(report.payments.pendingAttempts,1);
  assert.equal(report.payments.olderBookingPaymentsReceived,1);
  assert.equal(report.payments.olderBookingPaymentsReceivedValue,1650);
  assert.equal(report.payments.paymentsReceivedOnReportDate,5);
  assert.equal(report.operations.tickets,6);
  assert.ok(report.operations.queued>=2);
  assert.equal(report.operations.walletRegistrations,null);
  assert.equal(report.strongestSeating?.zone,'Golden Circle');
  assert.doesNotMatch(JSON.stringify(report),/Private Person|@|ZNG-|bookingRows|paymentRows/);
  const global=await dailyAnalytics(access,{date:day});
  assert.equal(global.report.summary.totalBookings,4);
  assert.equal(global.report.payments.fullPayments,1);
  const {name,bytes}=await dailyExport(finance,{date:day});
  assert.equal(name,'Zingara_Day_'+report.dayNumber+'_Analytics_CPT_'+day+'.xlsx');
  const zip=await JSZip.loadAsync(bytes);
  for(const file of ['xl/styles.xml','xl/drawings/charts/chart3.xml','xl/tables/table1.xml'])assert.ok(zip.file(file));
  const sheets=await Promise.all([1,2,3,4,5].map(n=>zip.file('xl/worksheets/sheet'+n+'.xml')!.async('string')));
  const text=sheets.join('');
  assert.doesNotMatch(text,/Production|LIVE PLATFORM|Private Person|native@|27821234567|#REF!|#VALUE!|#DIV\/0!|genuine/i);
  assert.match(sheets[0],/Apple Wallet data unavailable/);
  assert.match(sheets[0],/local queue entries/);
  assert.match(sheets[1],/COUNTA\(B7:B9\)/);
  for(const {ref} of [first,pending,cancelled])assert.ok(sheets[1].includes(ref));
  for(const {ref} of [other,archive,synthetic,prior,{ref:'ZNG-IMPORT'}])assert.ok(!text.includes(ref));
  assert.match(sheets[2],/100\.01/);
  assert.match(sheets[2],/Pending Payment/);
  assert.match(sheets[3],/Golden Circle/);
  assert.match(sheets[4],/CAPE TOWN/);
  const audit=store.prepare("SELECT data FROM events WHERE action='analytics.daily_exported' AND actor='staff'").get();
  assert.deepEqual(JSON.parse(String(audit?.data)),{...scope,bookings:3});
});

test('scoped permissions, overlapping work, lapsed access and ledger mismatches withhold the workbook',async t=>{
  t.mock.timers.enable({apis:['Date'],now:next});
  const other={...scope,venue:'johannesburg'};
  await assert.rejects(dailyAnalytics(finance,other),{status:403});
  await assert.rejects(dailyExport(finance,other),{status:403});
  await generateReport(access,'table-plan',{show:1},()=>0,async()=>{
    await assert.rejects(dailyAnalytics(finance,scope),{status:409});
    await assert.rejects(dailyExport(finance,scope),{status:409});
  });
  let checks=0;
  await assert.rejects(dailyExport({...finance,checkFresh(){if(++checks===5)throw Error('expired')}},scope),/expired/);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='analytics.daily_exported' AND actor='staff'").get()?.n,1);
  store.prepare('UPDATE receipts SET amount=amount+1 WHERE booking_id=(SELECT id FROM bookings WHERE show_id=2)').run();
  await assert.rejects(dailyAnalytics(access,other),{status:409});
  assert.equal((await dailyAnalytics(finance,{})).report.summary.totalBookings,3);
  await assert.rejects(dailyExport(access,{date:day}),{status:409});
  assert.equal(store.prepare("SELECT action FROM events WHERE target='analytics-heavy-report' ORDER BY id DESC").get()?.action,'report.failed');
  store.prepare('UPDATE receipts SET amount=amount-1 WHERE booking_id=(SELECT id FROM bookings WHERE show_id=2)').run();
});

test('after-cutoff guest, seating and venue history is reversed before assignment to a staff scope',async t=>{
  const {ref}=purchase(8);
  t.mock.timers.enable({apis:['Date'],now:next});
  const {endExclusive}=getDailyAnalyticsWindow(day);
  const prior=(await dailyAnalytics(finance,scope)).report;
  const foreign={date:day,venue:'johannesburg'};
  const outside=(await dailyAnalytics(access,foreign)).report;
  const event=store.prepare("INSERT INTO events(actor,action,target,data,created) VALUES('owner',?,?,?,?)");
  // Synthetic after-midnight changes, tied for time. Event order remains
  // authoritative. The edited obligation is current, while headcount,
  // performance and section are the ones at the historical cutoff.
  event.run('booking.zone-change',ref,JSON.stringify({from:'golden-circle',to:'middle-ring'}),endExclusive);
  event.run('booking.guests-amended',ref,JSON.stringify({before:{guests:3},after:{guests:2},issued:[]}),endExclusive);
  event.run('booking.show-transfer',ref,JSON.stringify({before:{show:8},after:{show:9}}),endExclusive);
  event.run('booking.show-transfer',ref,JSON.stringify({before:{show:9},after:{show:2}}),endExclusive);
  store.prepare(`UPDATE bookings SET show_id=2,guests=2,zone='middle-ring',total=total-10000,balance=balance-10000
    WHERE ref=?`).run(ref);
  store.prepare("UPDATE guest_orders SET summary=json_set(summary,'$.showId',2,'$.guests',2) WHERE ref=?").run(ref);
  const corrected=(await dailyAnalytics(finance,scope)).report;
  assert.equal(corrected.summary.totalBookings,prior.summary.totalBookings);
  assert.equal(corrected.summary.guests,prior.summary.guests);
  assert.equal(corrected.summary.grossValue,prior.summary.grossValue-100);
  assert.equal(corrected.strongestSeating?.pax,prior.strongestSeating?.pax);
  assert.deepEqual((await dailyAnalytics(access,foreign)).report,outside);
  const file=await dailyExport(finance,scope);
  const workbook=await JSZip.loadAsync(file.bytes);
  const bookings=await workbook.file('xl/worksheets/sheet2.xml')!.async('string');
  const row=bookings.split('</x:row>').find(r=>r.includes(ref))!;
  assert.match(row,/Golden Circle/);
  assert.match(row,/Cape Town/);
  assert.doesNotMatch(row,/Johannesburg|Middle Ring/);
  store.prepare("UPDATE bookings SET zone='royal-balcony' WHERE ref=?").run(ref);
  await assert.rejects(dailyAnalytics(finance,scope),{status:409});
  await assert.rejects(dailyExport(finance,scope),{status:409});
});
