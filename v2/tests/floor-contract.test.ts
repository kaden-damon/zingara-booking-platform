import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db,atomic} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {changeCustomer} from '../lib/customers';
import {personFields,companyFields} from '../lib/customer-fields';
import {corporateCreate,corporateRecord} from '../lib/corporate-desk';
import {changeCorporate,reviewAllocation} from '../lib/corporate-office';
import {lookup} from '../lib/register';
import {exportRows} from '../lib/reports';
import {ticketSales,ticketSalesExport} from '../lib/ticket-sales';
import {forecast} from '../lib/forecast';
import {todaySA} from '../lib/access';
import {financialReport} from '../lib/calendar-financial';
import {changeBookingLock,requiredHolder} from '../lib/booking-locks';
import {paymentRecord,recordEft} from '../lib/payments';
import {performanceById} from '../lib/availability';
import {readFloor,moveOwnPartyInTransaction,releaseDirectOnCancellation} from '../lib/floor-store';
import {manageBooking} from '../lib/management';
import {floorReview} from '../lib/floor-planning';
import {staffSaleClaims} from '../lib/floor-contract';
import {changeStaffSale} from '../lib/staff-sale';
import {processAdmission} from '../lib/admission';
import {floorDetails} from '../lib/floor-details';
import {manageFloor} from '../lib/floor-operations';
import type {Plan} from '../lib/floor-model';
import type {Zone} from '../lib/common';
import ExcelJS from 'exceljs';
import {dailyManifest} from '../lib/manifest';
import {manifestFloor} from '../lib/manifest-filter';
import {manifestWorkbook} from '../lib/manifest-workbook';
import {tablePlan} from '../lib/calendar-report';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const actor=(id:string)=>({user:{id,name:id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=actor('owner'),manager=actor('manager'),foreign=actor('foreign'),floor=actor('floor');
for(const {user} of [owner,manager,foreign,floor])
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(user.id,user.name,user.role);
for(const {user} of [manager,foreign,floor])changeStaff(owner,{target:user.id,version:1,revision:0,
  role:user===floor.user?'floor-manager':'venue-manager',venues:[user===foreign.user?'johannesburg':'cape-town']});
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const add=store.prepare("INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES(?,?,?,?,'available',1,1,0)");
for(let i=1;i<=8;i++){
  store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30',?,0,'{}','{}','{}')")
    .run(i,'2099-06-0'+i,i===2?'blackout':'active');
  add.run(i,'401','golden-circle',6);add.run(i,'402','golden-circle',6);
  add.run(i,'200','middle-ring',4);add.run(i,'201','middle-ring',2);add.run(i,'1','royal-booths',6);
}
const blank=(fields:Record<string,string>)=>Object.fromEntries(Object.keys(fields).map(k=>[k,'']));
const base={action:'create',id:null,revision:0,venue:'cape-town'};
const firm=changeCustomer(owner,{...base,tab:'companies',request:randomUUID(),values:{...blank(companyFields),legalName:'Sample Company'}});
const person=changeCustomer(owner,{...base,tab:'customers',request:randomUUID(),
  values:{...blank(personFields),name:'Lia Snow',email:'lia@example.invalid',mobile:'+27821234567'}});
changeCustomer(owner,{tab:'customers',id:person.id,action:'link',request:randomUUID(),revision:1,companyRevision:1,company:firm.id});
const review=(show:number)=>readFloor(manager.user,show);
const gc='golden-circle',mr='middle-ring',booth='royal-booths';
const seating=[{zoneId:gc,pax:2},{zoneId:mr,pax:3}];
function create(show:number,buyout=false){
  const d=corporateCreate(owner,show);
  const request={show,version:d.version,request:randomUUID(),contact:d.contacts[0].key,search:'',attending:'',requests:''};
  return changeCorporate(owner,buyout?{...request,action:'buyout',expected:22,final:21,package:d.packages[0].id,agreed:71000001}:
    {...request,action:'create',ageVersion:ageRestrictionPolicy.version,consent:true,guests:5,
      ticket:100000,gratuity:0,discount:0,total:100000,basis:'invoice-outstanding',seating,extras:[]}).ref!;
}
function editor(ref:string){
  const key=randomUUID();
  const lockId=changeBookingLock(manager,{action:'acquire',ref,editor:key}).lock!.id;
  const identity={ref,editor:key,lockId};
  return {holder:requiredHolder(key,lockId),allocation:(seating:{zoneId:string;pax:number}[])=>changeCorporate(manager,
    {...identity,action:'allocation',request:randomUUID(),version:corporateRecord(manager,ref).version,seating}),
    release:()=>changeBookingLock(manager,{action:'release',...identity})};
}
const table=(plan:Plan,code:string)=>plan.units.find(t=>t.code===code)!.id;
const command=(plan:Plan,zone:Zone,codes:string[])=>{
  const party=plan.parties[0],agreement=party.contract!;
  return {key:randomUUID(),show:plan.show,revision:plan.revision,party:party.id,version:agreement.version,zone,
    action:codes.length?'zone-tables' as const:'release-zone' as const,
    sources:agreement.zones.find(a=>a.zone===zone)?.tables??[],tables:codes.map(c=>table(plan,c))};
};
const finance=(id:number)=>[store.prepare('SELECT * FROM bookings WHERE id=?').get(id),
  store.prepare('SELECT * FROM tickets WHERE booking_id=?').all(id),store.prepare('SELECT * FROM receipts WHERE booking_id=?').all(id)];

test('native pending and settled Corporate tables require both scoped grants, full zone coverage, a current lease and contract proof',()=>{
  const ref=create(1),plan=review(1),p=plan.parties[0],before=finance(p.id);
  assert.equal(ref,p.ref);
  assert.equal(p.eligible,false);
  assert.equal(floorReview(owner.user,1).assignments.length,0);
  assert.equal(p.contract?.remaining,0);
  assert.equal(floorDetails(manager,new URLSearchParams({reference:ref,show:'1',party:String(p.id),revision:'0'})).party,p.id);
  const issue=editor(ref),request=command(plan,gc,['401']);
  assert.throws(()=>manageFloor(floor.user,request),{status:403});
  assert.throws(()=>manageFloor(foreign.user,request),{status:403});
  assert.throws(()=>manageFloor(owner.user,request),{status:409});
  const run=(c:ReturnType<typeof command>)=>manageFloor(manager.user,c,manager.check,issue.holder);
  for(const c of [command(plan,gc,['200']),command(plan,gc,['401','402']),command(plan,mr,['201']),
    command(plan,mr,['200','200']),{...request,tables:[table(review(3),'401')]}])assert.throws(()=>run(c),{status:409});
  const first=run(request);
  assert.deepEqual(run(request),first);
  assert.throws(()=>run(command(plan,mr,['200'])),{status:409});
  const remainingPlan=floorReview(manager.user,1);
  assert.equal(remainingPlan.waiting,1);
  assert.equal(remainingPlan.guests,3);
  const remainingZone=remainingPlan.zones.find(z=>z.zone===mr)!;
  assert.deepEqual(remainingZone.proposals[0].choices,[table(first,'200')]);
  const reviewed={...command(first,mr,['200']),reviewedPlan:remainingPlan.snapshot};
  assert.throws(()=>run({...reviewed,tables:[table(first,'201')]}),{status:409});
  const next=run(reviewed);
  assert.deepEqual(next.parties[0].claims?.sort(),['200','401']);
  const page=dailyManifest(manager.user,1)!;
  assert.equal(page.rows[0].balance,100000);
  const lines=manifestFloor(page.tables,page.rows,'',ref);
  assert.deepEqual(lines.map(t=>t.guests),[2,3]);
  assert.equal(lines.filter(t=>t.primary).length,1);
  assert.deepEqual(finance(p.id),before);
  const move=command(next,gc,['402']);
  let n=0;
  assert.throws(()=>manageFloor(manager.user,move,()=>{if(++n===2)throw Error('expired')},issue.holder),/expired/);
  assert.deepEqual(review(1),next);
  const moved=run(move);
  assert.deepEqual(moved.parties[0].claims?.sort(),['200','402']);
  const stale=command(moved,mr,[]);
  issue.release();
  recordEft(owner,{confirmed:true,note:'Checked test receipt',ref,version:paymentRecord(owner.user,ref).version,bank:'Fiction '+randomUUID(),request:randomUUID(),
    received:'2026-01-01',amount:'1000.00'});
  assert.throws(()=>manageFloor(manager.user,stale),{status:409});
  const paid=finance(p.id);
  const remaining=manageFloor(manager.user,command(review(1),mr,[]));
  assert.deepEqual(remaining.parties[0].claims,['402']);
  assert.deepEqual(finance(p.id),paid);
});

test('unpaid active Buyout uses only its saved zone allocation, with no automatic assignment, entitlement or price changes',async()=>{
  const ref=create(2,true);
  const first=review(2);
  assert.throws(()=>atomic(()=>releaseDirectOnCancellation(manager.user,2,first.parties[0].id,()=>assert.fail())),{status:409});
  assert.equal(first.editable,false);
  assert.equal(first.parties[0].contract?.remaining,21);
  assert.equal(performanceById(2)?.bookable,false);
  assert.equal(dailyManifest(owner.user,2)?.rows[0].area,'Full Show Buyout');
  const plain=new ExcelJS.Workbook();
  await plain.xlsx.load((await tablePlan(manager,2)).bytes.buffer);
  assert.ok(plain.getWorksheet('Table Plan'));
  assert.equal(store.prepare('SELECT zone FROM bookings WHERE ref=?').get(ref)?.zone,null);
  const active=editor(ref);
  active.allocation([{zoneId:booth,pax:8},{zoneId:gc,pax:9}]);
  const plan=review(2),p=plan.parties[0],before=finance(p.id);
  assert.equal(p.contract?.remaining,4);
  const run=(c:ReturnType<typeof command>)=>manageFloor(manager.user,c,manager.check,active.holder);
  assert.throws(()=>run(command(plan,mr,['200'])),{status:409});
  assert.throws(()=>run(command(plan,gc,['401'])),{status:409});
  const boothPlan=run(command(plan,booth,['1']));
  const both=run(command(boothPlan,gc,['401','402']));
  assert.equal(both.parties[0].claims?.length,3);
  assert.equal(both.parties[0].contract?.remaining,4);
  assert.deepEqual(finance(p.id),before);
  const manifest=dailyManifest(manager.user,2,'floor')!;
  assert.equal(manifest.rows.length,1);
  const lines=manifestFloor(manifest.tables,manifest.rows,'',ref);
  assert.deepEqual(lines.map(t=>t.guests),[9,0,8,4]);
  assert.equal(lines.filter(t=>t.primary).length,1);
  const print=new ExcelJS.Workbook();
  await print.xlsx.load((await manifestWorkbook(floor,{kind:'floor',show:2,query:ref})).bytes.buffer);
  assert.equal(print.getWorksheet('Unallocated')!.getCell('F2').value,4);
  assert.equal(print.getWorksheet('Golden Circle')!.getCell('L2').value,null);
  assert.equal(print.getWorksheet('Private Booths')!.getCell('L2').value,manifest.rows[0].balance/100);
  assert.deepEqual(finance(p.id),before);
  assert.equal(corporateRecord(manager,ref).tickets.length,0);
  assert.throws(()=>active.allocation([{zoneId:booth,pax:6},{zoneId:gc,pax:9}]),{status:409});
  const cleared=run(command(both,booth,[]));
  assert.deepEqual(cleared.parties[0].claims,['401','402']);
  assert.equal(performanceById(2)?.bookable,false);
  active.release();
});

test('unproven claims never become native zone reservations, verified exports or expose partial-release controls',async()=>{
  create(3);
  const plan=review(3),request=command(plan,gc,['401']);
  store.prepare("UPDATE tables SET booking_id=?,status='booked' WHERE id=?").run(request.party,table(plan,'402'));
  assert.equal(review(3).parties[0].contract,undefined);
  assert.throws(()=>manageFloor(owner.user,request),{status:409});
  assert.deepEqual(review(3).parties[0].claims,['402']);
  assert.throws(()=>dailyManifest(manager.user,3),{status:409});
  await assert.rejects(tablePlan(manager,3),{status:409});
  await assert.rejects(manifestWorkbook(manager,{kind:'floor',show:3}),{status:409});
});

test('paid Standard staff parties always use proved zone totals including complimentary guests, even for one zone',async()=>{
  for(const show of [5,6]){
    const allocations=[{zoneId:gc,paidPax:2,complimentaryPax:1,complimentaryCategory:'media'},
      ...(show===5?[{zoneId:mr,paidPax:1,complimentaryPax:2,complimentaryCategory:'tradex'}]:[])];
    const draft={show,allocations,guests:show===5?6:3,option:show===5?'deposit':'full',
      first:'Cal',last:'Example',email:'cal@example.invalid',phone:'+27821234567',consent:true,ageVersion:ageRestrictionPolicy.version};
    const quote=changeStaffSale(owner,{...draft,action:'review'});
    const {ref}=changeStaffSale(owner,{...draft,action:'pay',request:randomUUID(),revision:quote.revision});
    const plan=review(show),p=plan.parties[0],before=finance(p.id);
    assert.equal(p.ref,ref);
    assert.equal(p.eligible,false);
    assert.equal(p.tableSet,undefined);
    assert.equal(p.seating,undefined);
    assert.equal(p.contract?.standard,true);
    assert.equal(p.contract?.zones.length,allocations.length);
    assert.ok(p.contract!.zones.every(z=>z.guests===3&&!z.tables.length));
    const offers=floorReview(manager.user,show);
    assert.equal(offers.waiting,1);
    assert.equal(offers.guests,draft.guests);
    assert.equal(offers.assignments.length,0);
    assert.equal(offers.unresolved.length,0);
    const lock=editor(p.ref);
    const approved={...command(plan,gc,['402']),reviewedPlan:offers.snapshot};
    assert.throws(()=>manageFloor(foreign.user,approved,foreign.check,lock.holder),{status:403});
    assert.throws(()=>manageFloor(floor.user,approved,floor.check,lock.holder),{status:403});
    const run=(data:ReturnType<typeof command>)=>manageFloor(manager.user,data,manager.check,lock.holder);
    const first=run(approved);
    assert.deepEqual(run(approved),first);
    assert.deepEqual(staffSaleClaims(show,p.id).owned.map(t=>t.pax),[3]);
    let current=first;
    if(show===5){
      assert.throws(()=>run(command(first,mr,['201'])),{status:409});
      current=run(command(first,mr,['200']));
      assert.deepEqual(staffSaleClaims(show,p.id).owned.map(t=>t.pax),[3,3]);
    }
    const partial=run(command(current,gc,[]));
    assert.deepEqual(partial.parties[0].claims,show===5?['200']:[]);
    assert.equal(floorReview(manager.user,show).guests,3);
    const placed=run(command(partial,gc,['401']));
    assert.deepEqual(finance(p.id),before);
    const row=dailyManifest(manager.user,show)!.rows[0];
    assert.equal(row.distribution?.allocatedPax,p.guests);
    assert.equal(row.distribution?.complimentaryPax,show===5?3:1);
    assert.equal(row.unassigned,0);
    assert.equal(row.collect,show===5);
    assert.equal(dailyManifest(floor.user,show,'floor')!.rows[0].distribution,null);
    const remove=command(placed,gc,[]);
    const saved=String(staffSaleClaims(show,p.id).owned[0].agreement);
    store.prepare("UPDATE floor_contract_claims SET agreement='unproved' WHERE booking_id=?").run(p.id);
    assert.equal(review(show).parties[0].contract,undefined);
    assert.throws(()=>staffSaleClaims(show,p.id),{status:409});
    assert.throws(()=>dailyManifest(manager.user,show),{status:409});
    await assert.rejects(()=>tablePlan(manager,show),{status:409});
    assert.throws(()=>run(remove),{status:409});
    store.prepare("UPDATE floor_contract_claims SET agreement=? WHERE booking_id=?").run(saved,p.id);
    assert.deepEqual(review(show),placed);
    const {record}=processAdmission(owner,{show,action:'inspect',entry:p.ref});
    assert.equal(record.balance,row.balance);
    assert.equal(processAdmission(owner,{show,entry:p.ref,action:'admit',request:randomUUID(),
      version:record.version,selection:record.tickets[0].id}).admitted,1);
    assert.equal(review(show).parties[0].contract,undefined);
    assert.throws(()=>run(remove),{status:409});
    assert.equal(staffSaleClaims(show,p.id).owned.length,allocations.length);
    assert.equal(dailyManifest(manager.user,show)!.rows[0].entered,1);
    lock.release();
    assert.throws(()=>atomic(()=>moveOwnPartyInTransaction(manager.user,p.ref,null,()=>assert.fail('admitted'),true)),{status:409});
    assert.throws(()=>manageBooking(owner,{action:'cancellation-preview',ref:p.ref},true),{status:409});
    assert.equal(staffSaleClaims(show,p.id).owned.length,allocations.length);
  }
});

test('staff Standard cancellation releases only its proved zones and commits the whole decision once',()=>{
  for(const show of [7,8]){
    const allocations=[{zoneId:gc,paidPax:2,complimentaryPax:1,complimentaryCategory:'media'},
      {zoneId:mr,paidPax:1,complimentaryPax:2,complimentaryCategory:'tradex'}];
    const draft={show,allocations,guests:6,option:show===7?'deposit':'full',first:'Eva',last:'Sample',
      email:'eva@example.invalid',phone:'+27821234567',consent:true,ageVersion:ageRestrictionPolicy.version};
    const quote=changeStaffSale(owner,{...draft,action:'review'});
    const sale=changeStaffSale(owner,{...draft,action:'pay',request:randomUUID(),revision:quote.revision});
    const plan=review(show),{ref,id}=plan.parties[0];
    assert.equal(ref,sale.ref);
    const staff=show===7?owner:manager;
    const preview=()=>{
      const result=manageBooking(staff,{action:'cancellation-preview',ref},true);
      assert.ok('revision' in result);
      return {action:'cancel',ref,reason:'Fictional cancellation',request:randomUUID(),revision:result.revision};
    };
    const early=preview();
    const first=manageFloor(manager.user,command(plan,gc,['401']));
    const seated=show===7?manageFloor(manager.user,command(first,mr,['200'])):first;
    assert.throws(()=>manageBooking(staff,early,true),{status:409});
    const other={...draft,guests:3,allocations:allocations.slice(0,1),first:'Other',email:'other@example.invalid'};
    const sale2=changeStaffSale(owner,{...other,action:'review'});
    changeStaffSale(owner,{...other,action:'pay',request:randomUUID(),revision:sale2.revision});
    const both=review(show),next=both.parties.find(p=>p.id!==id)!;
    const placed=manageFloor(manager.user,command({...both,parties:[next]},gc,['402']));
    const preserve=staffSaleClaims(show,next.id);
    const owned=staffSaleClaims(show,id).owned;
    assert.equal(owned.length,show===7?2:1);
    const sources=owned.map(t=>t.table_id),original=finance(id),request=preview();
    const unchanged=()=>{
      assert.deepEqual(staffSaleClaims(show,id).owned,owned);
      assert.deepEqual(finance(id),original);
      assert.deepEqual(review(show),placed);
    };
    const fail=()=>assert.fail('Not an authorised cancellation');
    assert.throws(()=>moveOwnPartyInTransaction(staff.user,ref,null,fail,true),{status:409});
    assert.throws(()=>atomic(()=>moveOwnPartyInTransaction(owner.user,ref,null,fail)),{status:403});
    assert.throws(()=>atomic(()=>moveOwnPartyInTransaction(manager.user,ref,1,fail,true)),{status:403});
    for(const denied of [floor,foreign])
      assert.throws(()=>atomic(()=>moveOwnPartyInTransaction(denied.user,ref,null,fail,true)),{status:403});
    const editorLease=editor(ref);
    assert.throws(()=>manageBooking(staff,request,true),{status:409});
    editorLease.release();
    const revise=store.prepare('UPDATE floor_contract_claims SET revision=? WHERE table_id=?');
    revise.run(placed.revision,sources[0]);
    assert.throws(()=>manageBooking(staff,request,true),{status:409});
    assert.throws(()=>atomic(()=>moveOwnPartyInTransaction(staff.user,ref,null,fail,true)),{status:409});
    revise.run(owned[0].revision,sources[0]);
    unchanged();
    assert.throws(()=>atomic(()=>moveOwnPartyInTransaction(staff.user,ref,null,()=>{
      assert.equal(store.prepare('SELECT 1 FROM floor_contract_claims WHERE booking_id=?').get(id),undefined);
      assert.equal(store.prepare('SELECT 1 FROM tables WHERE booking_id=?').get(id),undefined);
      throw Error('rollback');
    },true)),/rollback/);
    assert.throws(()=>atomic(()=>moveOwnPartyInTransaction(staff.user,ref,null,()=>{
      store.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(id);
    },true)),{status:409});
    unchanged();
    const current=preview();
    let calls=0;
    assert.throws(()=>manageBooking({...staff,checkFresh(){if(++calls===3)throw Error('revoked')}},current,true),/revoked/);
    unchanged();
    manageBooking(staff,current,true);
    manageBooking(staff,current,true);
    assert.deepEqual(staffSaleClaims(show,next.id),preserve);
    assert.equal(review(show).revision,placed.revision+1);
    assert.equal(review(show).parties.length,1);
    assert.equal(store.prepare('SELECT 1 FROM floor_contract_claims WHERE booking_id=?').get(id),undefined);
    for(const source of sources){
      const t=store.prepare('SELECT status,booking_id FROM tables WHERE id=?').get(source);
      assert.equal(t?.status,'available');
      assert.equal(t?.booking_id,null);
    }
    assert.equal(store.prepare("SELECT count(*) n FROM tickets WHERE booking_id=? AND status='cancelled'").get(id)?.n,6);
    assert.equal(store.prepare('SELECT status FROM bookings WHERE id=?').get(id)?.status,'cancelled');
    assert.deepEqual(finance(id)[2],original[2]);
    const events=store.prepare("SELECT actor,data FROM events WHERE action='floor.saved' AND target=? AND json_extract(data,'$.cancellation')=1").all(String(show));
    assert.equal(events.length,1);
    assert.equal(events[0].actor,staff.user.id);
    const evidence=JSON.parse(String(events[0].data));
    assert.equal(evidence.revision,placed.revision+1);
    assert.deepEqual(evidence.bookings[0].sources,sources);
    assert.deepEqual(evidence.bookings[0].zones,seated.parties[0].contract!.zones.filter(z=>z.tables.length));
    assert.equal(evidence.bookings[0].released,true);
    assert.deepEqual(evidence.bookings[0].targets,[]);
  }
});

test('mixed reservations preserve all guests, separately disclose Paid and COMP and recognise only agreed money',async()=>{
  const show=4,d=corporateCreate(owner,show);
  const allocations=[{zoneId:gc,paidPax:2,complimentaryPax:1,complimentaryCategory:'media'},
    {zoneId:mr,paidPax:1,complimentaryPax:2,complimentaryCategory:'tradex'}];
  const request={show,version:d.version,guests:6,allocations,extras:[]};
  const {proof,ticket,total,gratuity}=reviewAllocation(owner,request);
  const ref=changeCorporate(owner,{...request,ticket,total,gratuity,action:'create',request:randomUUID(),
    contact:d.contacts[0].key,search:'',attending:'',requests:'',consent:true,ageVersion:ageRestrictionPolicy.version,
    basis:'invoice-outstanding',discount:0,allocationProof:proof,seating:[{zoneId:gc,pax:3},{zoneId:mr,pax:3}]}).ref!;
  const title='Golden Circle: 2 Paid + 1 Media / Middle Ring: 1 Paid + 2 Tradex';
  const detail=lookup(ref,manager.user)!;
  assert.equal(detail.distribution?.summary,title);
  assert.deepEqual(detail.distribution?.counts,{media:1,standard:0,tradex:2});
  assert.equal(lookup(ref,foreign.user),undefined);
  assert.equal(exportRows(manager.user,{q:ref})[0][7],title);
  assert.ok(!exportRows(floor.user,{q:ref})[0][7].toString().includes('Tradex'));
  assert.equal(review(show).parties[0].contract?.zones.length,2);
  assert.equal(dailyManifest(floor.user,show,'floor')!.rows[0].distribution,null);
  const query={from:todaySA(),to:todaySA(),performanceId:String(show),bookingType:'corporate'};
  const sales=()=>ticketSales(manager,query).report;
  assert.equal(sales().summary.ticketsSold,0);
  assert.equal(sales().excluded.unpaidTicketEntitlements,6);
  assert.deepEqual(sales().mixed,{paid:0,complimentary:0});
  const forecastView=()=>forecast(manager,{performanceId:String(show),bookingType:'corporate'}).rows[0];
  assert.equal(forecastView().guests,6);
  recordEft(owner,{confirmed:true,note:'Checked fictional transfer',ref,version:paymentRecord(owner.user,ref).version,bank:'Fiction '+randomUUID(),
    request:randomUUID(),received:todaySA(),amount:(total/100).toFixed(2)});
  const original=finance(detail.booking.id);
  const page=dailyManifest(manager.user,show)!;
  assert.deepEqual([page.rows[0].guests,page.rows[0].valid,page.rows[0].distribution?.summary],[6,6,title]);
  assert.deepEqual(manifestFloor(page.tables,page.rows,'',ref).map(l=>l.notes),title.split(' / '));
  assert.equal(sales().summary.ticketsSold,6);
  assert.deepEqual(sales().mixed,{paid:3,complimentary:3});
  assert.equal(sales().rows[0].allocation,title);
  assert.equal(sales().summary.amountPaid,total/100);
  assert.equal(forecastView().guests,6);
  const box=financialReport(manager,{search:ref,bookingType:'corporate'}).report;
  assert.deepEqual(box.sales,{bookings:1,guests:6,amountPaid:total/100,bookingValue:total/100,outstanding:0});
  assert.equal(box.revenue.ticketSubtotal,ticket/100);
  assert.equal(box.revenue.serviceCharge,gratuity/100);
  assert.equal(box.cash.grossCashReceived,total/100);
  const salesWorkbook=new ExcelJS.Workbook();
  await salesWorkbook.xlsx.load((await ticketSalesExport(manager,query)).bytes.buffer);
  assert.equal(salesWorkbook.getWorksheet('BOOKING DETAIL')!.getCell('H5').value,6);
  assert.equal(salesWorkbook.getWorksheet('BOOKING DETAIL')!.getCell('H5').note,title);
  const daily=new ExcelJS.Workbook();
  await daily.xlsx.load((await manifestWorkbook(manager,{kind:'daily',show})).bytes.buffer);
  assert.equal(daily.getWorksheet('Daily Manifest')!.getCell('G2').value,title);
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load((await tablePlan(manager,show)).bytes.buffer);
  const sheet=workbook.getWorksheet('Table Plan')!;
  const booked=Array.from({length:sheet.rowCount},(_,i)=>sheet.getRow(i+1)).filter(r=>r.getCell(8).value===ref);
  assert.equal(booked.length,1);
  assert.ok(String(booked[0].getCell(10).value).includes(title));
  assert.match(String(booked[0].getCell(11).value),/Mixed Paid \/ COMP/);
  assert.equal(booked[0].getCell(19).value,550);
  assert.equal(booked[0].getCell(20).value,1100);
  assert.deepEqual(finance(detail.booking.id),original);
  store.prepare("UPDATE bookings SET details=json_set(details,'$.guestAllocations[0].paidPax',3) WHERE id=?").run(detail.booking.id);
  assert.equal(lookup(ref,manager.user)?.needsAllocationReview,true);
  assert.throws(sales,{status:409});
  assert.throws(()=>dailyManifest(manager.user,show),{status:409});
  await assert.rejects(tablePlan(manager,show),{status:409});
});

test('Corporate Direct cancellation releases only proved occupied zones, rolls back failures and retains settlement',()=>{
  const show=9;
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-06-09','19:30','active',0,'{}','{}','{}')").run(show);
  add.run(show,'401',gc,6);add.run(show,'200',mr,4);
  const ref=create(show),plan=review(show),id=plan.parties[0].id;
  const cancel=()=>{
    store.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(id);
    store.prepare("UPDATE tickets SET status='cancelled' WHERE booking_id=?").run(id);
  };
  const release=(move=cancel)=>releaseDirectOnCancellation(manager.user,show,id,move);
  const revision=()=>store.prepare('SELECT coalesce(max(revision),0) revision FROM floor_changes WHERE show_id=?').get(show)?.revision;
  assert.throws(()=>release(),{status:409});
  assert.throws(()=>atomic(()=>releaseDirectOnCancellation(foreign.user,show,id,cancel)),{status:403});
  assert.throws(()=>atomic(()=>{
    release();
    assert.equal(revision(),0);
    throw Error('unassigned rollback');
  }),/unassigned rollback/);
  const lock=editor(ref);
  const first=manageFloor(manager.user,command(plan,gc,['401']),manager.check,lock.holder);
  const both=manageFloor(manager.user,command(first,mr,['200']),manager.check,lock.holder);
  assert.throws(()=>atomic(()=>release()),{status:409});
  lock.release();
  assert.throws(()=>atomic(()=>{
    store.prepare('UPDATE floor_contract_claims SET revision=revision+1 WHERE booking_id=? AND zone=?').run(id,gc);
    release();
  }),{status:409});
  const empty=()=>{
    assert.equal(revision(),both.revision+1);
    assert.equal(store.prepare('SELECT 1 FROM floor_contract_claims WHERE booking_id=?').get(id),undefined);
    assert.equal(store.prepare("SELECT count(*) n FROM tables WHERE show_id=? AND status='available' AND booking_id IS NULL").get(show)?.n,2);
  };
  assert.throws(()=>atomic(()=>{
    release();
    empty();
    throw Error('late failure');
  }),/late failure/);
  assert.deepEqual(review(show),both);
  const preview=()=>{
    const result=manageBooking(manager,{action:'cancellation-preview',ref},true);
    assert.ok('revision' in result);
    return {action:'cancel',ref,reason:'Fictional cancellation',request:randomUUID(),revision:result.revision};
  };
  const pending=preview();
  recordEft(owner,{confirmed:true,note:'Checked test receipt',ref,version:paymentRecord(owner.user,ref).version,
    bank:'Fiction '+randomUUID(),request:randomUUID(),received:todaySA(),amount:'1000.00'});
  const paid=finance(id);
  assert.throws(()=>manageBooking(manager,pending,true),{status:409});
  assert.throws(()=>atomic(()=>release(()=>{store.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(id);})),{status:409});
  assert.throws(()=>atomic(()=>release(()=>{
    cancel();
    store.prepare("UPDATE tables SET status='booked',booking_id=? WHERE show_id=? AND code='401'").run(id,show);
  })),{status:409});
  assert.deepEqual(finance(id),paid);
  assert.deepEqual(review(show).parties[0].claims?.sort(),['200','401']);
  const request=preview();
  assert.deepEqual(manageBooking(manager,request,true),{ref,replay:false});
  assert.deepEqual(manageBooking(manager,request,true),{ref,replay:true});
  empty();
  assert.deepEqual(finance(id)[2],paid[2]);
  assert.equal(store.prepare("SELECT count(*) n FROM tickets WHERE booking_id=? AND status='cancelled'").get(id)?.n,5);
  const event=store.prepare("SELECT actor,data FROM events WHERE action='floor.saved' AND target=? ORDER BY id DESC LIMIT 1").get(String(show))!;
  assert.equal(event.actor,manager.user.id);
  assert.equal(JSON.parse(String(event.data)).bookings[0].zones.length,2);
});

test('an authorised minimum exception applies only to its exact Corporate zone without changing the agreement',async()=>{
  const {bookingOperationalStaffIds}=await import('@/lib/bookingOperationalAuthority');
  const show=10;
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-06-10','19:30','active',0,'{}','{}','{}')").run(show);
  add.run(show,'401',gc,6);add.run(show,'402',gc,6);add.run(show,'200',mr,4);add.run(show,'201',mr,2);
  const ref=create(show),plan=review(show),id=plan.parties[0].id,before=finance(id);
  const lock=editor(ref),save=(data:ReturnType<typeof command>)=>manageFloor(manager.user,data,manager.check,lock.holder);
  const request=command(plan,gc,['401','402']);
  assert.throws(()=>save(request),{status:409});
  store.prepare('INSERT INTO staff_profile_bindings VALUES(?,?,1,1,1)').run(manager.user.id,bookingOperationalStaffIds[1]);
  assert.throws(()=>save(command(plan,mr,['201'])),{status:409});
  const held=save(request);
  store.prepare('UPDATE staff_profile_bindings SET active=0 WHERE actor=?').run(manager.user.id);
  assert.throws(()=>save(request),{status:409});
  assert.throws(()=>save(command(held,mr,['200','201'])),{status:409});
  const assigned=save(command(held,mr,['200']));
  assert.deepEqual(assigned.parties[0].contract?.zones.map(z=>z.tables.length),[2,1]);
  const released=save(command(assigned,gc,[]));
  assert.throws(()=>save(command(released,gc,['401','402'])),{status:409});
  lock.release();
  assert.deepEqual(finance(id),before);
});
