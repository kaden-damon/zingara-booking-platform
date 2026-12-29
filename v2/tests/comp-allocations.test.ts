import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import ExcelJS from 'exceljs';
import {bookingOperationalStaffIds} from '@/lib/bookingOperationalAuthority';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {getComplimentaryInternalValue} from '@/lib/internalComplimentaryBooking';
import {deriveZoneEntitlements} from '@/lib/bookingGuestAllocations';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {installAuth} from '../lib/auth-store';
import {db} from '../lib/db';
import {changeStaff} from '../lib/staff';
import {compDesk,compShow} from '../lib/comp-desk';
import {compAllocationHistory,verifyComplimentary,type CompAllocation} from '../lib/comp-proof';
import {saveComp} from '../lib/comp-booking';
import {admissionCode,processAdmission,verifyTicketBooking} from '../lib/admission';
import {bookingDistribution} from '../lib/booking-distribution';
import {dailyManifest} from '../lib/manifest';
import {tablePlan} from '../lib/calendar-report';
import {changeBookingLock,requiredHolder} from '../lib/booking-locks';
import {staffSaleClaims} from '../lib/floor-contract';
import {readFloor} from '../lib/floor-store';
import {manageFloor} from '../lib/floor-operations';
import {floorReview} from '../lib/floor-planning';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const actor=(id:string)=>({user:{id,name:id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=actor('owner'),manager=actor('manager'),other=actor('other');
for(const {user} of [owner,manager,other])
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(user.id,user.name,user.role);
for(const {user} of [manager,other])changeStaff(owner,{target:user.id,version:1,revision:0,role:'venue-manager',
  venues:[user===manager.user?'cape-town':'johannesburg']});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(defaultVenueSettings));
const golden='golden-circle',middle='middle-ring';
for(let i=1;i<=10;i++){
  store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30','active',0,?,'{}','{}')")
    .run(i,i===6?'2099-12-31':'2099-02-'+String(i).padStart(2,'0'),i===7?'{"paymentPolicy":"full-payment-only"}':'{}');
  for(const [code,zone,capacity] of [['402',golden,6],['201',middle,2]] as const)
    store.prepare("INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES(?,?,?,?,'available',1,1,0)")
      .run(i,code,zone,capacity);
}
const split=(zoneId:CompAllocation['zoneId'],complimentaryPax:number,complimentaryCategory:CompAllocation['complimentaryCategory']):CompAllocation=>
  ({zoneId,paidPax:0,complimentaryPax,complimentaryCategory});
const rows=[split(golden,3,'media'),split(middle,2,'tradex')];
const count=(list:CompAllocation[])=>list.reduce((n,r)=>n+r.complimentaryPax,0);
const draft=(show:number,allocations?:CompAllocation[])=>({action:'create',request:randomUUID(),show,
  version:compShow(manager.user,show).version,zone:allocations?.[0].zoneId??golden,category:allocations?.[0].complimentaryCategory??'standard',
  guests:allocations?count(allocations):3,first:'Fictional',last:'Guest',email:'fixture@example.invalid',phone:'',
  consent:true,ageVersion:ageRestrictionPolicy.version,...(allocations?{allocations}:{})});
function amend(show:number,ref:string,allocations?:CompAllocation[]){
  const {bookings,selected}=compDesk(manager.user,show);
  const {revision}=bookings!.find(b=>b.ref===ref)!;
  return {show,ref,version:selected!.version,request:randomUUID(),revision,
    ...(allocations?{action:'amend',allocations,guests:count(allocations)}:{action:'cancel'})};
}
const fetchBooking=(ref:string)=>store.prepare('SELECT * FROM bookings WHERE ref=?').get(ref)!;
const available=(show:number,zone:string)=>compShow(manager.user,show).sections.find(s=>s.zone===zone)!.remaining;
const idFor=(ref:string)=>Number(fetchBooking(ref).id);
const checked=(ref:string)=>verifyComplimentary(idFor(ref));

test('COMP allocations preserve zero financials, exact category values, live zone consumption and manual-only seating',async()=>{
  const show=1,request=draft(show,rows),before=[available(show,golden),available(show,middle)];
  assert.throws(()=>saveComp(other,request),{status:403});
  const {ref}=saveComp(manager,request);
  assert.deepEqual(saveComp(manager,request),{ref,replay:true});
  assert.throws(()=>saveComp(other,request),{status:403});
  assert.throws(()=>saveComp(manager,{...request,allocations:[rows[0],split(middle,2,'standard')]}),{status:409});
  const b=fetchBooking(ref),proof=checked(ref);
  assert.deepEqual([b.source,b.payment,b.zone,b.total,b.paid,b.balance,b.subtotal,b.discount,b.gratuity,b.addons],
    ['admin','comp_vip',golden,0,0,0,0,0,0,0]);
  assert.deepEqual([proof.show,proof.guests,proof.ticketCount,proof.category],[show,5,5,'media']);
  assert.deepEqual(proof.allocations,rows);
  assert.deepEqual(proof.seating,deriveZoneEntitlements(rows));
  assert.deepEqual(JSON.parse(String(b.entitlements)),proof.seating);
  assert.deepEqual([available(show,golden),available(show,middle)],[before[0]-3,before[1]-2]);
  for(const source of ['receipts','outbox','tables'])assert.equal(store.prepare('SELECT 1 FROM '+source+' WHERE booking_id=?').get(b.id),undefined);
  assert.equal(floorReview(manager.user,show).assignments.length,0);
  assert.deepEqual(readFloor(manager.user,show).parties[0].contract?.zones.map(z=>[z.zone,z.guests]),[[golden,3],[middle,2]]);
  const entry=dailyManifest(manager.user,show)!.rows[0];
  assert.deepEqual([entry.balance,entry.collect,entry.unassigned,entry.distribution?.paidPax,entry.distribution?.complimentaryPax],
    [0,false,5,0,5]);
  const book=new ExcelJS.Workbook();
  await book.xlsx.load((await tablePlan(manager,show)).bytes.buffer);
  const sheet=book.getWorksheet('Table Plan')!;
  const records=Array.from({length:sheet.rowCount},(_,i)=>sheet.getRow(i+1)).filter(r=>r.getCell(8).value===ref);
  assert.equal(records.length,1);
  assert.deepEqual([14,15,16,17,18,19,20,21].map(i=>records[0].getCell(i).value),
    [0,0,0,0,0,getComplimentaryInternalValue(3),getComplimentaryInternalValue(2),0]);
  saveComp(manager,draft(show));
  const desk=compDesk(manager.user,show);
  assert.deepEqual(desk.bookings!.find(item=>item.ref===ref)?.allocations,rows);
  assert.deepEqual(desk.totals,{standard:3,media:3,tradex:2});
  assert.equal(desk.cashUp,getComplimentaryInternalValue(8)*100);
  assert.deepEqual(bookingDistribution(Number(b.id)).counts,{standard:0,media:3,tradex:2});
  store.prepare("UPDATE bookings SET details=json_set(details,'$.customer.email','revised@example.invalid') WHERE id=?").run(b.id);
  assert.equal(checked(ref).version,proof.version);
});

test('rejects invalid totals, primary identity mismatch, paid entries, extra fields, duplicate zones and silent mode changes',()=>{
  const show=2,request=draft(show,rows);
  for(const patch of [{guests:4},{zone:middle},{category:'tradex'},{promoCode:'QA'},{total:0},{allocations:[]},
    {allocations:[rows[0],split(golden,2,'standard')]},{guests:20,allocations:[split(golden,20,'media')]}])
    assert.throws(()=>saveComp(manager,{...request,...patch}));
  for(const field of [{paidPax:1,complimentaryPax:1},{paidPax:'0'},{complimentaryPax:'2'},{complimentaryPax:1.5},
    {complimentaryPax:0},{complimentaryPax:-1},{complimentaryCategory:'other'},{zoneId:'unknown'},{price:0}])
    assert.throws(()=>saveComp(manager,{...request,allocations:[rows[0],{...rows[1],...field}]}));
  assert.equal(compDesk(manager.user,show).guests,0);
  const ordinary=saveComp(manager,draft(show));
  assert.throws(()=>saveComp(manager,amend(show,ordinary.ref,rows)));
  const {ref}=saveComp(manager,request);
  const change=amend(show,ref,[split(middle,3,'media')]);
  assert.throws(()=>saveComp(manager,{...change,zone:golden,category:'media'}));
  assert.throws(()=>saveComp(manager,{...change,allocations:undefined}));
  assert.throws(()=>saveComp(manager,{...amend(show,ref),action:'amend',guests:4}));
  assert.throws(()=>saveComp(manager,amend(show,ref,rows)));
  assert.deepEqual(checked(ref).allocations,rows);
});

test('same-count reallocation, reduction and increase preserve live identities, audit and cancelled history',()=>{
  const show=3,{ref}=saveComp(manager,draft(show,rows)),initial=checked(ref);
  const shifted=[split(middle,2,'standard'),split(golden,3,'media')];
  const first=amend(show,ref,shifted),competing=amend(show,ref,[split(golden,3,'standard')]);
  saveComp(manager,first);
  assert.throws(()=>saveComp(manager,competing),{status:409});
  const updated=checked(ref);
  assert.deepEqual(updated.tickets,initial.tickets);
  assert.notEqual(updated.version,initial.version);
  assert.equal(fetchBooking(ref).zone,middle);
  assert.equal(updated.category,'standard');
  assert.deepEqual(compDesk(manager.user,show).totals,{standard:2,media:3,tradex:0});
  const reduced=amend(show,ref,[split(middle,3,'tradex')]);
  const edit={...reduced,zone:middle,category:'tradex'};
  saveComp(manager,edit);
  assert.equal(saveComp(manager,edit).replay,true);
  assert.deepEqual(checked(ref).tickets,initial.tickets.slice(0,3));
  assert.equal(admissionCode(initial.tickets[3],show),null);
  saveComp(manager,amend(show,ref,rows));
  assert.deepEqual(checked(ref).tickets.slice(0,3),initial.tickets.slice(0,3));
  assert.ok(!checked(ref).tickets.slice(3).some(id=>initial.tickets.includes(id)));
  const command=amend(show,ref);
  assert.throws(()=>saveComp(other,command),{status:403});
  saveComp(manager,command);
  assert.equal(saveComp(manager,command).replay,true);
  assert.throws(()=>checked(ref),{status:409});
  assert.equal(compDesk(manager.user,show).cashUp,0);
  assert.deepEqual(compDesk(manager.user,show).bookings![0].allocations,rows);
  assert.deepEqual(compAllocationHistory(idFor(ref)),rows);
  assert.equal(bookingDistribution(idFor(ref)).complimentaryPax,5);
  const events=store.prepare("SELECT * FROM events WHERE target=? AND action LIKE 'comp.%' ORDER BY id").all(ref);
  assert.equal(events.length,5);
  assert.ok(events.every(e=>e.actor===manager.user.id));
  assert.deepEqual(JSON.parse(String(events[1].data)).previousAllocations,rows);
  assert.deepEqual(JSON.parse(String(events[1].data)).allocations,shifted);
  assert.equal(store.prepare("SELECT count(*) n FROM tickets WHERE booking_id=? AND status='cancelled'").get(idFor(ref))?.n,7);
  const saved=fetchBooking(ref);
  try{
    store.prepare("UPDATE bookings SET details=json_set(details,'$.guestAllocations[1].complimentaryPax',3) WHERE ref=?").run(ref);
    assert.throws(()=>compAllocationHistory(idFor(ref)),{status:409});
    assert.throws(()=>saveComp(manager,command),{status:409});
  }finally{store.prepare('UPDATE bookings SET details=? WHERE ref=?').run(saved.details,ref)}
});

test('special COMP and size exceptions require authority, separately from two-guest overrides',()=>{
  const show=11;
  store.exec("INSERT INTO shows VALUES(11,'cape-town','2099-03-03','19:30','special_event',0,'{}','{}','{}')");
  const ordinary=draft(show);
  const approval={restrictedShowApprovalReason:'Guest list approved by QA'};
  assert.throws(()=>saveComp(manager,{...ordinary,...approval}),{status:409});
  assert.throws(()=>saveComp(owner,ordinary),{status:409});
  assert.throws(()=>saveComp(owner,{...ordinary,restrictedShowApprovalReason:'ab'}));
  const saved=saveComp(owner,{...ordinary,...approval});
  assert.equal(checked(saved.ref).guests,3);
  const adjust=amend(show,saved.ref);
  assert.throws(()=>saveComp(owner,adjust),{status:409});
  saveComp(owner,{...adjust,...approval});
  const small={...draft(show),zone:'royal-booths',guests:1};
  assert.throws(()=>saveComp(owner,{...small,...approval}),{status:409});
  const bind=store.prepare(`INSERT INTO staff_profile_bindings(actor,profile,account_version,grant_revision,active)
    SELECT actor,?,account_version,revision,1 FROM staff_grants WHERE actor=?`);
  bind.run(bookingOperationalStaffIds[0],manager.user.id);
  try{
    assert.throws(()=>saveComp(manager,{...small,guests:20}));
    const {ref}=saveComp(manager,small);
    assert.deepEqual(saveComp(manager,small),{ref,replay:true});
    assert.equal(checked(ref).guests,1);
    assert.deepEqual(store.prepare("SELECT action FROM events WHERE target=? AND action LIKE 'booking.%' ORDER BY id")
      .all(ref).map(a=>a.action),['booking.restricted-show-creation-approved','booking.commercial-exception']);
    const add=store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,imported)
      VALUES(?,11,?,'legacy',2,'confirmed','fully_paid',?,100,100,0,1)`);
    for(let i=0;i<TWO_SEATER_BOOKING_LIMIT;i++)add.run('QA-SEAT-'+i,fetchBooking(ref).customer_id,golden);
    const pair=draft(show,[split(golden,1,'standard'),split(middle,1,'media')]);
    const override={twoSeaterOverrideReason:'Pair approved for testing'};
    assert.throws(()=>saveComp(manager,pair),{status:403});
    assert.throws(()=>saveComp(manager,{...pair,...override}),{status:403});
    assert.throws(()=>saveComp(owner,{...pair,...approval}),{status:409});
    const authorised=saveComp(owner,{...pair,...approval,...override});
    const change=amend(show,authorised.ref,[split(golden,2,'tradex')]);
    saveComp(owner,{...change,...approval});
    assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.two-seater-limit-override'")
      .get(authorised.ref)?.n,1);
    assert.equal(checked(authorised.ref).category,'tradex');
    store.exec("UPDATE staff_profile_bindings SET active=0 WHERE actor='manager'");
    assert.throws(()=>saveComp(manager,{...small,request:randomUUID()}),{status:409});
  }finally{store.exec("DELETE FROM staff_profile_bindings WHERE actor='manager'")}
});

test('capacity competition checks each zone at commit and preserves two-guest limits',()=>{
  const show=4,first=draft(show,rows),second=draft(show,rows);
  store.prepare("INSERT INTO customers(id,name) VALUES(800,'Legacy')").run();
  const add=store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,imported)
    VALUES(?, ?,800,'legacy',?,'confirmed','fully_paid',?,100,100,0,1)`);
  add.run('ZNG-LEGACY',show,available(show,middle)-2,middle);
  const {ref}=saveComp(manager,first);
  assert.equal(available(show,middle),0);
  assert.throws(()=>saveComp(manager,second),{status:409});
  assert.throws(()=>saveComp(manager,amend(show,ref,[split(middle,3,'media')])),{status:409});
  saveComp(manager,amend(show,ref,[split(middle,2,'standard'),split(golden,4,'tradex')]));
  for(let i=0;i<TWO_SEATER_BOOKING_LIMIT;i++)add.run('SEATING-'+i,5,2,golden);
  assert.throws(()=>saveComp(manager,draft(5,[split(golden,1,'standard'),split(middle,1,'media')])),{status:409});
});

test('full-payment-only and NYE exclude all new COMP, while a previous booking may still cancel',()=>{
  for(const show of [6,7]){
    assert.equal(compShow(manager.user,show).fullOnly,true);
    for(const input of [draft(show),draft(show,rows)])assert.throws(()=>saveComp(manager,input),{status:409});
  }
  const show=8,{ref}=saveComp(manager,draft(show,rows));
  store.prepare("UPDATE shows SET pricing=? WHERE id=?").run('{"paymentPolicy":"full-payment-only"}',show);
  assert.throws(()=>saveComp(manager,amend(show,ref,[split(middle,4,'standard')])),{status:409});
  saveComp(manager,amend(show,ref));
  assert.equal(fetchBooking(ref).status,'cancelled');
});

test('verified admissions and immutable decisions reject corruption and post-entry edits',()=>{
  const show=9,{ref}=saveComp(manager,draft(show,rows)),id=idFor(ref);
  const [ticket]=checked(ref).tickets,entry=admissionCode(ticket,show)!;
  const inspect=()=>processAdmission(owner,{show,action:'inspect',entry});
  for(const sql of ["UPDATE bookings SET entitlements='[]' WHERE id=?",
    "UPDATE bookings SET details=json_set(details,'$.guestAllocations[1].complimentaryCategory','media') WHERE id=?",
    "UPDATE guest_orders SET fingerprint='unproved' WHERE booking_id=?",
    "UPDATE bookings SET details=json_set(details,'$.addons',json('[{}]')) WHERE id=?",
    "INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,0,0,'fully_paid')"]){
    store.exec('BEGIN');
    try{
      store.prepare(sql).run(id);
      assert.throws(()=>checked(ref),{status:409});
      assert.throws(()=>verifyTicketBooking(ref,show),{status:409});
    }finally{store.exec('ROLLBACK')}
  }
  const before=checked(ref),admit={action:'admit',version:inspect().record.version,selection:ticket,entry,show,request:randomUUID()};
  assert.equal(processAdmission(owner,admit).admitted,1);
  assert.throws(()=>processAdmission(owner,{...admit,request:randomUUID()}),{status:409});
  assert.throws(()=>saveComp(manager,amend(show,ref)),{status:409});
  assert.throws(()=>saveComp(manager,amend(show,ref,[split(golden,4,'standard')])),{status:409});
  assert.equal(checked(ref).version,before.version);
});

test('competing editor and claimed tables block amendment, cancellation releases both zones atomically',()=>{
  const show=10,{ref}=saveComp(manager,draft(show,rows)),id=idFor(ref);
  const editor=randomUUID(),lockId=changeBookingLock(manager,{action:'acquire',editor,ref}).lock!.id;
  const holder=requiredHolder(editor,lockId),cancel=amend(show,ref);
  const change=amend(show,ref,[split(golden,5,'media')]);
  assert.throws(()=>saveComp(owner,change),{status:409});
  assert.throws(()=>saveComp(owner,cancel),{status:409});
  for(const zone of [golden,middle] as const){
    const plan=readFloor(manager.user,show),contract=plan.parties[0].contract!;
    manageFloor(manager.user,{action:'zone-tables',party:id,show,revision:plan.revision,version:contract.version,zone,
      sources:[],tables:[plan.units.find(u=>u.zone===zone)!.id],key:randomUUID()},manager.check,holder);
  }
  changeBookingLock(manager,{action:'release',editor,ref,lockId});
  assert.throws(()=>saveComp(manager,change),{status:409});
  const prior=staffSaleClaims(show,id).owned;
  assert.equal(prior.length,2);
  let checks=0;
  assert.throws(()=>saveComp({...manager,checkFresh(){if(++checks===2)throw Error('expired')}},cancel),/expired/);
  assert.deepEqual(staffSaleClaims(show,id).owned,prior);
  assert.equal(checked(ref).ticketCount,5);
  saveComp(manager,cancel);
  assert.equal(store.prepare('SELECT 1 FROM tables WHERE booking_id=?').get(id),undefined);
  assert.equal(store.prepare('SELECT 1 FROM floor_contract_claims WHERE booking_id=?').get(id),undefined);
  assert.deepEqual(compAllocationHistory(id),rows);
});
