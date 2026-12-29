import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {staffPrices} from '../lib/staff-pricing';
import {corporateShow} from '../lib/corporate-desk';
import {readFloor} from '../lib/floor-store';
import {manageFloor} from '../lib/floor-operations';
import {zoneChoices} from '../lib/floor-zone';
import {changeBookingLock,requiredHolder} from '../lib/booking-locks';
import {bookingDistribution} from '../lib/booking-distribution';
import {changeStaffSale,staffTickets,staffTicketCode} from '../lib/staff-sale';
import {processAdmission} from '../lib/admission';
import {manageBooking,cancellations} from '../lib/management';
import {accountsDesk} from '../lib/accounts';
import {reconciliationDesk,sampleHistory,importHistory} from '../lib/reconciliation';
import {refundEvidence} from '../lib/refund-review';
import {managementAnalytics} from '../lib/management-analytics';
import {financialReport} from '../lib/calendar-financial';
import {paymentRecord,recordEft} from '../lib/payments';
import {dailyManifest} from '../lib/manifest';
import {verifyStaffSale} from '../lib/staff-sale-proof';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const actor=(id:string)=>({user:{id,name:id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=actor('owner'),manager=actor('manager'),foreign=actor('foreign'),other=actor('other');
for(const {user} of [owner,manager,foreign,other])
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(user.id,user.name,user.role);
for(const {user} of [manager,foreign])changeStaff(owner,{target:user.id,version:1,revision:0,
  role:'venue-manager',venues:[user===foreign.user?'johannesburg':'cape-town']});
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
for(let i=1;i<=4;i++){
  store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30','active',0,'{}','{}','{}')")
    .run(i,i===2?'2099-12-31':'2099-06-0'+i);
  store.prepare("INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES(?,'401','golden-circle',6,'available',1,1,0)").run(i);
}
const allocations=[{zoneId:'golden-circle',paidPax:2,complimentaryPax:1,complimentaryCategory:'media'}];
const draft={action:'review',show:1,allocations,guests:3,option:'deposit',
  first:'Iona',last:'Example',email:'iona@example.invalid',phone:'+27821234567',consent:true,ageVersion:ageRestrictionPolicy.version};
function review(show:number){
  const req={...draft,show};
  const quote=changeStaffSale(manager,req);
  assert.ok(quote.revision);
  return {quote,pay:{...req,action:'pay',request:randomUUID(),revision:quote.revision}};
}
function confirm(pay:ReturnType<typeof review>['pay']){
  const result=changeStaffSale(manager,pay);
  assert.ok(result.ref&&!result.replay);
  return result.ref;
}

test('mixed sale binds the paid seats, fee, consent and local settlement, including retry and post-admission EFT',async()=>{
  const {quote,pay}=review(1);
  assert.ok(quote.payment&&quote.balance&&quote.total);
  assert.deepEqual([quote.paidGuests,quote.compGuests,quote.fee,quote.payment+quote.balance],[2,1,1000,quote.total]);
  assert.throws(()=>changeStaffSale(manager,{...pay,option:'full'}),{status:409});
  assert.throws(()=>changeStaffSale(manager,{...pay,consent:false}));
  assert.throws(()=>changeStaffSale(manager,{...pay,total:1}));
  assert.throws(()=>changeStaffSale(foreign,pay),{status:403});
  assert.throws(()=>changeStaffSale(other,draft),{status:403});
  const ref=confirm(pay);
  assert.deepEqual(changeStaffSale(manager,pay),{ref,replay:true});
  assert.throws(()=>changeStaffSale(manager,{...pay,last:'Changed'}),{status:409});
  assert.equal(store.prepare('SELECT count(*) n FROM receipts').get()?.n,1);
  assert.equal(store.prepare('SELECT count(*) n FROM tables WHERE booking_id IS NOT NULL').get()?.n,0);
  assert.equal(store.prepare('SELECT count(*) n FROM outbox').get()?.n,0);
  assert.throws(()=>staffTickets(foreign,ref),{status:403});
  const tickets=staffTickets(manager,ref).tickets;
  assert.equal(tickets.length,3);
  const first=tickets[0].id;
  const entry=staffTicketCode(owner,ref,first);
  const inspect=()=>processAdmission(owner,{action:'inspect',show:1,entry}).record;
  const invoice=accountsDesk(owner,{booking:ref}).source!;
  assert.deepEqual([invoice.category,invoice.paid,invoice.totalCents,invoice.position],['ticket_sales',quote.payment,quote.total,'partially_paid']);
  assert.throws(()=>accountsDesk(foreign,{booking:ref}));
  const row=dailyManifest(manager.user,1)!.rows[0];
  assert.deepEqual([row.valid,row.collect,row.unassigned,row.distribution?.paidPax],[3,true,3,2]);
  const report=()=>financialReport(manager,{search:ref,bookingType:'standard'}).report;
  assert.deepEqual(report().sales,{bookings:1,guests:3,amountPaid:quote.payment/100,bookingValue:quote.total/100,outstanding:quote.balance/100});
  assert.equal(report().revenue.serviceCharge,0);
  assert.equal(inspect().balance,quote.balance);
  store.prepare("INSERT INTO receipts(booking_id,amount,fee,status) SELECT id,50,0,'refunded' FROM bookings WHERE ref=?").run(ref);
  assert.throws(()=>inspect(),{status:409});
  assert.throws(()=>staffTicketCode(owner,ref,first),{status:409});
  store.prepare("DELETE FROM receipts WHERE status='refunded'").run();
  store.prepare("UPDATE receipts SET status='fully_paid'").run();
  assert.throws(()=>inspect(),{status:409});
  store.prepare("UPDATE receipts SET status='deposit_paid'").run();
  store.exec('UPDATE shows SET buyout=1 WHERE id=1');
  assert.equal(report().sales.amountPaid,quote.payment/100);
  assert.equal(paymentRecord(owner.user,ref).eligible,false);
  assert.throws(()=>staffTicketCode(owner,ref,first));
  assert.throws(()=>inspect());
  store.exec('UPDATE shows SET buyout=0 WHERE id=1');
  const cmd={action:'admit',entry,show:1,selection:first,version:inspect().version,request:randomUUID()};
  assert.equal(processAdmission(owner,cmd).admitted,1);
  assert.throws(()=>staffTicketCode(owner,ref,first),{status:409});
  assert.throws(()=>processAdmission(owner,{...cmd,request:randomUUID()}),{status:409});
  const eft={confirmed:true,note:'Checked test receipt',ref,version:paymentRecord(owner.user,ref).version,
    bank:'Test '+randomUUID(),request:randomUUID(),received:'2025-01-01',amount:(quote.balance/100).toFixed(2)};
  recordEft(owner,eft);
  assert.equal(recordEft(owner,eft).replay,true);
  assert.equal(inspect().balance,0);
  assert.equal(dailyManifest(manager.user,1)!.rows[0].collect,false);
  assert.equal(report().sales.amountPaid,quote.total/100);
  const activity=managementAnalytics(owner,{performanceId:'1',source:'staff'});
  assert.deepEqual([activity.core.bookings,activity.core.guests,activity.payments.successfulPaymentCount,
    activity.payments.transactionFees,activity.payments.successfullyPaid],[1,3,2,10,quote.total/100]);
  assert.deepEqual([activity.core.newCustomers,activity.core.completeContactCustomers,activity.unknown],[1,1,0]);
  assert.equal(activity.sourceAnalysis.find(s=>s.source==='staff')?.bookings,1);
  const bankDay=managementAnalytics(owner,{bookingCreatedFrom:'2025-01-01',bookingCreatedTo:'2025-01-01'});
  assert.deepEqual([bankDay.core.guests,bankDay.payments.successfullyPaid,bankDay.performanceDemand[0].guests],[0,quote.balance/100,3]);
  assert.throws(()=>manageBooking(owner,{ref,action:'cancellation-preview'},true),{status:409});
  const venue='cape-town',csv=sampleHistory(owner,venue);
  const {id}=await importHistory(owner,{venue,csv,fictional:true});
  const matches=reconciliationDesk(owner,{venue,id:String(id)}).rows.filter(r=>r.ref===ref);
  assert.deepEqual(matches.map(r=>[r.result,r.fee,r.applied]),[['matched',quote.fee,quote.payment]]);
  assert.equal(store.prepare('SELECT count(*) n FROM outbox').get()?.n,0);
});

test('NYE enforces full settlement, receipt and entitlement changes withhold the passes',()=>{
  const {quote,pay}=review(2);
  assert.ok(quote.total&&quote.fullOnly&&quote.payment===quote.total&&!quote.balance);
  const ref=confirm(pay);
  const id=Number(store.prepare('SELECT id FROM bookings WHERE ref=?').get(ref)!.id);
  const ticket=verifyStaffSale(id).tickets[0];
  store.exec('SAVEPOINT proof_fixtures');
  store.prepare('UPDATE receipts SET fee=0 WHERE booking_id=?').run(id);
  assert.throws(()=>staffTicketCode(owner,ref,ticket),{status:409});
  assert.throws(()=>processAdmission(owner,{action:'inspect',entry:ref,show:2}));
  store.prepare('UPDATE receipts SET fee=? WHERE booking_id=?').run(quote.fee!,id);
  assert.equal(staffTickets(manager,ref).tickets.length,3);
  store.prepare("UPDATE bookings SET entitlements='[]' WHERE id=?").run(id);
  assert.throws(()=>verifyStaffSale(id),{status:409});
  store.exec('ROLLBACK TO proof_fixtures; RELEASE proof_fixtures');
});

test('staff cancellation preserves cash, entitlement history and manual refund authority, and invalidates the entire party',()=>{
  const {quote,pay}=review(4);
  const ref=confirm(pay);
  const entry=staffTicketCode(owner,ref,staffTickets(owner,ref).tickets[0].id);
  const request={action:'cancellation-preview',ref};
  assert.throws(()=>manageBooking(foreign,request,true),{status:403});
  assert.throws(()=>manageBooking(owner,{...request,mobile:draft.phone}),{status:404});
  const preview=manageBooking(owner,request,true);
  assert.ok('revision' in preview);
  const cmd={ref,action:'cancel',reason:'Fictional request',request:randomUUID(),revision:preview.revision};
  assert.throws(()=>manageBooking(owner,{...cmd,revision:'stale'},true),{status:409});
  const initial=manageBooking(owner,cmd,true),retry=manageBooking(owner,cmd,true);
  assert.ok('replay' in initial&&!initial.replay);
  assert.ok('replay' in retry&&retry.replay);
  assert.equal(cancellations(owner.user,ref).length,1);
  store.exec('UPDATE shows SET buyout=1 WHERE id=4');
  const sales=managementAnalytics(owner,{performanceId:'4'});
  assert.deepEqual([sales.core.cancelled,sales.payments.successfulPaymentCount,sales.performanceDemand[0].guests],[1,1,0]);
  assert.throws(()=>staffTickets(manager,ref),{status:404});
  assert.throws(()=>processAdmission(owner,{action:'inspect',show:4,entry}));
  assert.equal(store.prepare("SELECT count(*) n FROM tickets t JOIN bookings b ON t.booking_id=b.id WHERE b.ref=? AND t.status='cancelled'").get(ref)?.n,3);
  const {paid,fees,manual,eligible,review:value}=refundEvidence(owner,ref);
  assert.deepEqual([paid,fees,manual,eligible,value],[quote.payment,1000,0,false,quote.payment]);
  const report=financialReport(owner,{search:ref}).report;
  assert.equal(report.sales.bookings,0);
  assert.equal(report.cash.grossCashReceived,(paid+fees)/100);
  assert.equal(report.cash.refunds,0);
  assert.equal(paymentRecord(owner.user,ref).eligible,false);
  assert.throws(()=>accountsDesk(owner,{booking:ref}));
});

test('freshness revocation rolls back together and a simultaneous review cannot oversell',()=>{
  const {pay}=review(3);
  let checks=0;
  assert.throws(()=>changeStaffSale({...manager,checkFresh(){if(++checks===2)throw Error('revoked')}},pay),/revoked/);
  assert.equal(store.prepare('SELECT count(*) n FROM bookings WHERE show_id=3').get()?.n,0);
  const stale=review(3).pay;
  confirm(pay);
  assert.throws(()=>changeStaffSale(manager,stale),{status:409});
  assert.equal(store.prepare('SELECT count(*) n FROM bookings WHERE show_id=3').get()?.n,1);
  assert.throws(()=>changeStaffSale(manager,{...draft,show:4,allocations:[{...allocations[0],paidPax:0,complimentaryPax:3}]}));
});

test('a duplicate is reviewed by reference, requires explicit approval and cannot be silently replayed',()=>{
  for(const show of [5,6]){
    store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30','active',0,'{}','{}','{}')").run(show,'2099-06-0'+show);
    const order={...draft,show,email:show===5?'Duplicate@Example.invalid':''};
    const quote=changeStaffSale(manager,order);
    assert.deepEqual(quote.duplicates,[]);
    const key={action:'pay',request:randomUUID(),revision:quote.revision};
    const {ref}=changeStaffSale(manager,{...order,...key});
    const customer={...order,email:order.email.toLowerCase(),phone:show===5?'+27810000000':'082 123 4567'};
    assert.ok(ref);
    const next=changeStaffSale(manager,customer);
    assert.deepEqual(next.duplicates,[ref]);
    const retry={...customer,...key,request:randomUUID(),revision:next.revision};
    assert.throws(()=>changeStaffSale(manager,retry),{status:409});
    assert.throws(()=>changeStaffSale(manager,{...retry,allowPotentialDuplicate:'yes'}));
    assert.equal(store.prepare('SELECT count(*) n FROM bookings WHERE show_id=?').get(show)?.n,1);
    const command={...retry,allowPotentialDuplicate:true};
    const second=changeStaffSale(manager,command);
    assert.ok(second.ref&&second.ref!==ref);
    assert.equal(changeStaffSale(manager,command).replay,true);
    assert.throws(()=>changeStaffSale(manager,{...command,request:randomUUID()}),{status:409});
    assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.potential-duplicate-prevented'").get(ref)?.n,1);
    assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.duplicate-warning-overridden'").get(second.ref)?.n,1);
    assert.equal(store.prepare('SELECT count(*) n FROM bookings WHERE show_id=?').get(show)?.n,2);
  }
});

test('special events and the twenty-first pair require different permissions, reviewed reasons and audit',()=>{
  store.exec("INSERT INTO shows VALUES(7,'cape-town','2099-06-07','19:30','special_event',0,'{}','{}','{}')");
  const event={...draft,show:7,slot:'7_cape-town_2099-06-07_1930'};
  assert.throws(()=>changeStaffSale(owner,event),{status:409});
  const ok={...event,restrictedShowApprovalReason:'Approved test performance'};
  assert.throws(()=>changeStaffSale(owner,{...ok,slot:'7_cape-town_2099-06-07_2000'}),{status:409});
  const {revision}=changeStaffSale(owner,ok);
  const save={...ok,action:'pay',request:randomUUID(),revision};
  assert.throws(()=>changeStaffSale(owner,{...save,restrictedShowApprovalReason:'Changed'}),{status:409});
  const eventRef=changeStaffSale(owner,save).ref!;
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.restricted-show-creation-approved'").get(eventRef)?.n,1);
  store.exec("INSERT INTO shows VALUES(8,'cape-town','2099-06-08','19:30','active',0,'{}','{}','{}')");
  const party={...draft,show:8,guests:2,allocations:[{...allocations[0],complimentaryPax:0,complimentaryCategory:'standard'}]};
  const override={...party,twoSeaterOverrideReason:'Fictional pair authorised'};
  assert.throws(()=>changeStaffSale(owner,override),{status:409});
  for(let i=0;i<20;i++)store.prepare("INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,imported) VALUES(?,8,1,'online',2,'confirmed','fully_paid','middle-ring',100,100,0,1)").run('PAIR-'+i);
  assert.throws(()=>changeStaffSale(manager,override),{status:403});
  assert.throws(()=>changeStaffSale(owner,party),{status:409});
  const confirmed=changeStaffSale(owner,{...override,action:'pay',revision:changeStaffSale(owner,override).revision,request:randomUUID()});
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.two-seater-limit-override'").get(confirmed.ref!)?.n,1);
});

const normal=[{zoneId:'golden-circle',paidPax:3,complimentaryPax:0}];
const rateOptions=(show:number,access=manager)=>staffPrices(access.user,corporateShow(access.user,show,0,true));
test('custom price binds one selected temporary table and the whole party once, with atomic stale-price and claim rejection',()=>{
  const show=180;
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-04-01','19:30','active',0,'{}','{}','{}')").run(show);
  const create=(price:number,id?:number)=>manageFloor(owner.user,{action:'temporary',zone:'golden-circle',capacity:4,
    show,code:'Box 9',note:'Review fixture',key:randomUUID(),revision:readFloor(owner.user,show).revision,disabled:false,price,id});
  create(1473.51);
  const first=rateOptions(show)[0];
  assert.equal(first.table!.price,147351);
  const select={...draft,show,rateKey:first.key,allocations:normal};
  const result=changeStaffSale(manager,select);
  assert.deepEqual([result.total,result.payment,result.balance],[442053,165000,277053]);
  const request=randomUUID();
  const pay={...select,action:'pay',request,revision:result.revision};
  assert.throws(()=>changeStaffSale(foreign,select));
  assert.throws(()=>changeStaffSale(manager,{...select,allocations}));
  assert.throws(()=>changeStaffSale(manager,{...select,amount:100}));
  assert.throws(()=>changeStaffSale(manager,{...select,rateKey:first.key+'x'}));
  create(1473.55,first.table!.id);
  assert.throws(()=>changeStaffSale(manager,pay),{status:409});
  const current=rateOptions(show)[0];
  const offered={...select,rateKey:current.key};
  const review=changeStaffSale(manager,offered);
  const commit={...offered,request,action:'pay',revision:review.revision};
  const competitors={...commit,request:randomUUID()};
  store.exec("CREATE TEMP TRIGGER reject_table BEFORE INSERT ON floor_contract_claims BEGIN SELECT RAISE(ABORT,'claim rejected'); END");
  try{assert.throws(()=>changeStaffSale(manager,commit),/claim rejected/)}
  finally{store.exec('DROP TRIGGER reject_table')}
  assert.equal(store.prepare('SELECT 1 FROM bookings WHERE show_id=?').get(show),undefined);
  assert.equal(rateOptions(show)[0].key,current.key);
  const ref=changeStaffSale(manager,commit).ref!;
  assert.equal(changeStaffSale(manager,commit).replay,true);
  assert.throws(()=>changeStaffSale(manager,competitors),{status:409});
  assert.deepEqual(rateOptions(show),[]);
  const data=store.prepare('SELECT id,total,details FROM bookings WHERE ref=?').get(ref)!;
  assert.equal(data.total,442065);
  assert.equal(verifyStaffSale(Number(data.id)).ticketCount,3);
  const original=JSON.parse(String(data.details));
  assert.deepEqual(original.checkoutTable,current.table);
  assert.equal(original.pricingProvenance.source,'temporary-table');
  assert.equal(store.prepare("SELECT booking_id FROM tables WHERE status='booked' AND id=?").get(current.table!.id)?.booking_id,data.id);
  assert.equal(dailyManifest(owner.user,show)!.rows.find(r=>r.ref===ref)?.unassigned,0);
  const preview=manageBooking(owner,{ref,action:'cancellation-preview'},true);
  assert.ok('policy' in preview);
  manageBooking(owner,{ref,revision:preview.revision,request:randomUUID(),action:'cancel',reason:'Event changed'},true);
  assert.equal(rateOptions(show)[0].price,147355);
  assert.equal(store.prepare('SELECT 1 FROM floor_contract_claims WHERE booking_id=?').get(data.id),undefined);
  assert.equal(refundEvidence(owner,ref).paid,165000);
});

test('Friends & Family rechecks the venue rate and role and preserves the purchased rate across later settings changes',()=>{
  const show=181;
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-04-02','19:30','active',0,'{}','{}','{}')").run(show);
  const input={...draft,show,allocations:normal,rateKey:'friends-family'};
  const update=(value:number)=>store.prepare("UPDATE environment SET settings=json_set(settings,? ,json(?))")
    .run('$.operationalSettings.friendsAndFamily."cape-town"',JSON.stringify({enabled:!!value,ratePerPerson:value}));
  assert.throws(()=>changeStaffSale(owner,input));
  update(922.72);
  try{
    assert.throws(()=>changeStaffSale(manager,input),{status:403});
    assert.equal(rateOptions(show,manager).length,0);
    assert.equal(rateOptions(show,owner)[0].price,92272);
    assert.throws(()=>changeStaffSale(owner,{...input,allocations}));
    assert.throws(()=>changeStaffSale(owner,{...input,promoCode:'SAVE'}));
    const review=changeStaffSale(owner,input);
    assert.equal(review.total,276816);
    const command={...input,action:'pay',request:randomUUID(),revision:review.revision};
    update(987.50);
    assert.throws(()=>changeStaffSale(owner,command),{status:409});
    const current=changeStaffSale(owner,input);
    const ref=changeStaffSale(owner,{...command,revision:current.revision}).ref!;
    update(0);
    assert.equal(paymentRecord(owner.user,ref).booking.total,296250);
    assert.equal(staffTickets(owner,ref).tickets.length,3);
    assert.throws(()=>changeStaffSale(owner,input));
  }finally{update(0)}
});

test('mixed-price staff move uses the selected paying seats, preserves the other zone and reopens the original receipt',()=>{
  const show=81,gc='golden-circle',mr='middle-ring',booth='royal-booths',balcony='royal-balcony';
  const pricing=(rate:number)=>JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{[gc]:1500.25,[mr]:1000.50,[booth]:rate,[balcony]:900.25}});
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-09-08','19:30','active',0,?,'{}','{}')").run(show,pricing(1300));
  const page=()=>readFloor(owner.user,show);
  function add(zone:typeof gc|typeof mr|typeof booth|typeof balcony,code:string,capacity=3){
    const saved=manageFloor(owner.user,{action:'temporary',key:randomUUID(),show,revision:page().revision,
      zone,code,capacity,price:null,note:'',disabled:false});
    return saved.units.find(u=>u.code===code)!.id;
  }
  const g=add(gc,'F1'),m=add(mr,'F2'),one=add(booth,'B1',2),two=add(booth,'B2',1),r=add(balcony,'R1');
  const sale={...draft,show,option:'full',guests:6,allocations:[...allocations,
    {zoneId:mr,paidPax:1,complimentaryPax:2,complimentaryCategory:'tradex'}]};
  const quote=changeStaffSale(manager,sale);
  assert.deepEqual([quote.paidGuests,quote.compGuests,quote.payment],[3,3,400100]);
  const payment={...sale,action:'pay',revision:quote.revision,request:randomUUID()};
  const ref=changeStaffSale(manager,payment).ref!;
  const p=()=>page().parties.find(b=>b.ref===ref)!;
  const party=p().id;
  const editor=randomUUID(),lockId=changeBookingLock(owner,{ref,action:'acquire',editor}).lock!.id;
  const holder=requiredHolder(editor,lockId);
  const terms=()=>verifyStaffSale(party);
  const original=terms(),entry=staffTicketCode(owner,ref,original.tickets[0]);
  const receipts=()=>store.prepare('SELECT * FROM receipts WHERE booking_id=?').all(party);
  const originalReceipts=receipts();
  for(const [zone,table] of [[gc,g],[mr,m]] as const)
    manageFloor(owner.user,{action:'zone-tables',show,revision:page().revision,key:randomUUID(),party,
      version:p().contract!.version,zone,sources:[],tables:[table]},owner.check,holder);
  const input=()=>({show,party,revision:page().revision,editor,lockId,fromZone:gc,tables:[two,one]});
  const choices=()=>zoneChoices(owner,input()).targets[0];
  assert.equal(choices().difference,-40050);
  assert.equal(choices().financial?.after.total,360050);
  assert.equal(choices().financial?.after.unallocated,40050);
  assert.equal(choices().financial?.after.components.ticketAmount,3600.5);
  const review=choices();
  const move={action:'move-zone' as const,show,party,revision:page().revision,key:randomUUID(),fromZone:gc,confirm:true as const,
    target:review.id,tables:review.tables,decision:review.financial!.decision,snapshot:review.financial!.snapshot};
  const save=(command=move)=>manageFloor(owner.user,command,owner.checkFresh,holder);
  assert.throws(()=>zoneChoices(owner,{...input(),fromZone:undefined}));
  assert.throws(()=>zoneChoices(owner,{...input(),tables:[one,m]}));
  assert.throws(()=>save({...move,fromZone:mr}));
  assert.throws(()=>save({...move,decision:'retain-price'}));
  assert.throws(()=>save({...move,snapshot:review.snapshot}));
  assert.throws(()=>zoneChoices(foreign,input()),{status:403});
  assert.throws(()=>manageFloor(manager.user,move,manager.checkFresh,holder));
  store.prepare('UPDATE shows SET pricing=? WHERE id=?').run(pricing(1350),show);
  assert.throws(()=>save(),{status:409});
  store.prepare('UPDATE shows SET pricing=? WHERE id=?').run(pricing(1300),show);
  const prior=page();
  store.exec(`CREATE TRIGGER reject_mixed BEFORE UPDATE ON tables WHEN NEW.id=${two} AND NEW.booking_id IS NOT NULL
    BEGIN SELECT RAISE(ABORT,'last table lost'); END`);
  try{assert.throws(()=>save(),/last table lost/)}finally{store.exec('DROP TRIGGER reject_mixed')}
  assert.deepEqual(page(),prior);
  assert.deepEqual(terms(),original);
  const result=save();
  assert.deepEqual(save(),result);
  assert.deepEqual(p().contract!.zones,[{zone:booth,guests:3,tables:[one,two]},{zone:mr,guests:3,tables:[m]}]);
  assert.deepEqual(terms().distribution.rates,[{zoneId:booth,pricePerPerson:1300},{zoneId:mr,pricePerPerson:1000.5}]);
  assert.deepEqual(terms().tickets,original.tickets);
  assert.deepEqual(receipts(),originalReceipts);
  assert.equal(staffTicketCode(owner,ref,original.tickets[0]),entry);
  const inspection=processAdmission(owner,{action:'inspect',entry,show}).record;
  assert.equal(inspection.balance,0);
  assert.equal(inspection.zone,'Private Booths + Middle Ring');
  assert.deepEqual(inspection.tables,['B1','B2','F2']);
  assert.deepEqual(bookingDistribution(party).counts,{standard:0,media:1,tradex:2});
  assert.deepEqual(financialReport(owner,{search:ref}).report.sales,
    {bookings:1,guests:6,amountPaid:4001,bookingValue:3600.5,outstanding:0});
  assert.equal(changeStaffSale(manager,payment).replay,true);
  const after=terms();
  // Admission owns its transaction. Restore the exact stored text after the simulated corruption.
  const savedDetails=String(store.prepare('SELECT details FROM bookings WHERE id=?').get(party)!.details);
  try{
    store.prepare("UPDATE bookings SET details=json_set(details,'$.guestAllocations[0].complimentaryCategory','tradex') WHERE id=?").run(party);
    assert.throws(terms,{status:409});
    assert.throws(()=>processAdmission(owner,{action:'inspect',entry,show}),{status:409});
  }finally{store.prepare('UPDATE bookings SET details=? WHERE id=?').run(savedDetails,party)}
  assert.deepEqual(terms(),after);
  const offer=zoneChoices(owner,{...input(),tables:undefined,fromZone:booth}).targets.find(t=>t.id===g)!;
  assert.equal(offer.financial?.decision,'charge');
  assert.equal(offer.financial?.after.total,400100);
  save({...move,revision:page().revision,key:randomUUID(),target:g,tables:undefined,fromZone:booth,
    decision:offer.financial!.decision,snapshot:offer.financial!.snapshot});
  assert.deepEqual(terms().distribution.rates,original.distribution.rates);
  assert.deepEqual(receipts(),originalReceipts);

  // Both moves can also retain the agreed rate irrespective of the new section.
  const keep=choices();
  save({...move,revision:page().revision,key:randomUUID(),decision:keep.decision,snapshot:keep.snapshot});
  assert.equal(terms().distribution.rates[0].pricePerPerson,1500.25);
  assert.equal(terms().distribution.pricing.total,4001);
  const restore=zoneChoices(owner,{...input(),tables:undefined,fromZone:booth}).targets.find(t=>t.id===g)!;
  save({...move,revision:page().revision,key:randomUUID(),target:g,tables:undefined,fromZone:booth,
    decision:restore.decision,snapshot:restore.snapshot});
  assert.deepEqual(terms().distribution.rates,original.distribution.rates);
  assert.deepEqual(receipts(),originalReceipts);

  // Move each saved allocation explicitly. No price averaging or automatic
  // distribution across the destination tables is authorised.
  const fresh=choices();
  save({...move,revision:page().revision,key:randomUUID(),snapshot:fresh.financial!.snapshot});
  const second=zoneChoices(owner,{...input(),tables:undefined,fromZone:mr}).targets.find(t=>t.id===r)!;
  assert.deepEqual([second.difference,second.financial?.after.total,second.financial?.after.unallocated],[-10025,350025,50075]);
  save({...move,revision:page().revision,key:randomUUID(),target:r,tables:undefined,fromZone:mr,
    decision:second.financial!.decision,snapshot:second.financial!.snapshot});
  assert.deepEqual(terms().distribution.rates,[{zoneId:booth,pricePerPerson:1300},{zoneId:balcony,pricePerPerson:900.25}]);
  assert.deepEqual(p().contract!.zones,[{zone:booth,guests:3,tables:[one,two]},{zone:balcony,guests:3,tables:[r]}]);
  assert.equal(processAdmission(owner,{action:'inspect',entry,show}).record.zone,'Private Booths + Royal Balcony');
  assert.equal(dailyManifest(owner.user,show)!.rows[0].unassigned,0);
  assert.equal(staffTicketCode(owner,ref,original.tickets[0]),entry);
  assert.deepEqual(receipts(),originalReceipts);
  changeBookingLock(owner,{ref,action:'release',editor,lockId});
  const cancel=manageBooking(owner,{action:'cancellation-preview',ref},true);
  assert.ok('revision' in cancel);
  manageBooking(owner,{action:'cancel',ref,request:randomUUID(),reason:'Test cancellation',revision:cancel.revision},true);
  assert.equal(store.prepare('SELECT 1 FROM tables WHERE booking_id=?').get(party),undefined);
  assert.deepEqual(receipts(),originalReceipts);
  assert.equal(verifyStaffSale(party,true).paid,400100);
  const refund=refundEvidence(owner,ref);
  assert.deepEqual([refund.eligible,refund.paid,refund.review,refund.unallocated],[false,400100,350025,50075]);
});
