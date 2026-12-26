import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {accountsDesk} from '../lib/accounts';
import {processAdmission} from '../lib/admission';
import {installAuth} from '../lib/auth-store';
import {financialReport,readPayments} from '../lib/calendar-financial';
import {decideLocalCheckout} from '../lib/checkout';
import {db} from '../lib/db';
import {ownOrder,placeGuest,reserveGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {paymentRecord,recordEft} from '../lib/payments';
import {changePromotion,promotionsDesk} from '../lib/promotions-settings';
import {importHistory,reconciliationDesk,sampleHistory} from '../lib/reconciliation';
import {lookup} from '../lib/register';
import {changeStaff} from '../lib/staff';
import {changeStaffSale,staffTicketCode,staffTickets} from '../lib/staff-sale';
import {verifyStaffSale} from '../lib/staff-sale-proof';

process.env.Z2_MEMORY='1';
const store=db(),venue='cape-town';
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
function account(id:string,location?:string){
  const user={id,name:id,role:id==='owner'?'owner' as const:'reviewer' as const};
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'fixture','unused','paired')").run(id,id,user.role);
  if(location)changeStaff(owner,{target:id,version:1,revision:0,role:'venue-manager',venues:[location]});
  return {user,check(){},checkFresh(){}};
}
const owner=account('owner'),foreign=account('foreign','johannesburg'),guest=account('guest');
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const zone='golden-circle';
const mixed=[{zoneId:zone,paidPax:2,complimentaryPax:1,complimentaryCategory:'media'}];
function fixture(show:number,discountValue=10,kind='percentage'){
  const manager=account('manager'+show,venue);
  const date=show===6?'2099-12-31':'2099-07-'+String(show).padStart(2,'0');
  store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30','active',0,?,'{}','{}')")
    .run(show,venue,date,JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{[zone]:1250,'middle-ring':900}}));
  for(const [code,section] of [['401',zone],['301','middle-ring']])
    store.prepare("INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES(?,?,?,6,'available',1,1,0)")
      .run(show,code,section);
  const code='STAFFQA'+show;
  const terms={name:'Fictional',code,discountType:kind,discountValue,usageLimit:1,location:venue,
    showId:show,validFrom:'',validUntil:''};
  const created=changePromotion(owner,{action:'create',...terms});
  const draft={show,allocations:mixed,guests:3,option:'deposit',action:'review',first:'Toni',last:'Example',
    email:'party'+show+'@example.invalid',phone:'+278212345'+String(show).padStart(2,'0'),
    consent:true,ageVersion:ageRestrictionPolicy.version,promoCode:code.toLowerCase()};
  assert.throws(()=>changeStaffSale(manager,draft));
  const active=changePromotion(owner,{action:'activate',...created});
  const usage=()=>promotionsDesk(owner.user).promotions.find(p=>p.id===active.id)!;
  const review=(patch:Record<string,unknown>={})=>{
    const input={...draft,...patch};
    const quote=changeStaffSale(manager,input);
    assert.ok(quote.revision);
    return {quote,pay:{...input,action:'pay',request:randomUUID(),revision:quote.revision}};
  };
  function settle(pay:ReturnType<typeof review>['pay']){
    const result=changeStaffSale(manager,pay);
    assert.ok(result.ref&&!result.replay);
    const ref=result.ref;
    const id=Number(store.prepare('SELECT id FROM bookings WHERE ref=?').get(ref)!.id);
    assert.deepEqual(changeStaffSale(manager,pay),{ref,replay:true});
    return {ref,id};
  }
  return {show,manager,code,draft,terms,active,usage,review,settle};
}
const rows=(table:string,id:number)=>store.prepare('SELECT * FROM '+table+' WHERE booking_id=?').all(id);
const created=(ref:string)=>store.prepare("SELECT * FROM events WHERE target=? AND action='booking.created'").all(ref);
const report=(ref:string)=>financialReport(owner,{search:ref,bookingType:'standard'}).report;
function guestDraft(show:number,code:string):GuestDraft{
  return {kind:'booking',showId:show,venue,zone,guests:3,first:'Dawn',last:'Example',promoCode:code,
    company:'',callback:false,attending:'',requests:'',meals:{},email:'guest'+show+'@example.invalid',phone:'+27821111111',
    consent:true,ageVersion:ageRestrictionPolicy.version};
}

test('staff split promo applies to paid seating and authorised extras before deposit, reconciles once and retains the original code',async()=>{
  const {manager,active,terms,code,review,settle,usage}=fixture(1);
  const {pay,quote}=review({extras:{'face-painting-eye':2}});
  assert.deepEqual([quote.paidGuests,quote.compGuests,quote.promoCode,quote.addons,quote.subtotal,quote.discount,
    quote.total,quote.payment,quote.balance,quote.fee],[2,1,code,20000,270000,27000,243000,110000,133000,1000]);
  assert.deepEqual([usage().reserved,usage().redemptionCount],[0,0]);
  for(const patch of [{discount:1},{promoCodeId:active.id},{promoRedemption:terms},{promoCode:''},
    {extras:{'face-painting-eye':1}},{option:'full'}])assert.throws(()=>changeStaffSale(manager,{...pay,...patch}));
  assert.throws(()=>changeStaffSale(foreign,pay),{status:403});
  assert.throws(()=>changeStaffSale(guest,pay),{status:403});
  const {id,ref}=settle(pay);
  assert.throws(()=>changeStaffSale(manager,{...pay,promoCode:'OTHER'}));
  assert.throws(()=>changeStaffSale(manager,{...pay,request:randomUUID()}));
  assert.throws(()=>ownOrder(manager.user.id,ref),{status:404});
  assert.equal(rows('outbox',id).length,0);
  assert.deepEqual([created(ref).length,rows('tickets',id).length,rows('receipts',id).length,rows('checkout_decisions',id).length],[1,3,1,1]);
  const [claim]=rows('promo_redemptions',id);
  assert.deepEqual([claim.code,claim.promo_code_id,claim.revision,claim.location,claim.zone,claim.booking_reference,
    claim.subtotal,claim.discount,claim.state],[code,active.id,active.revision,venue,zone,ref,270000,27000,'confirmed']);
  assert.deepEqual([usage().reserved,usage().redemptionCount,usage().totalDiscountGiven],[0,1,27000]);
  const renamed=changePromotion(owner,{action:'edit',...active,...terms,code:'CHANGEDQA',discountValue:15});
  changePromotion(owner,{action:'disable',...renamed});
  assert.deepEqual(usage().redeemedAs,[code]);
  assert.deepEqual(changeStaffSale(manager,pay),{ref,replay:true});
  const saved=lookup(ref,manager.user)!.booking;
  assert.deepEqual([saved.promoCode,saved.promoState,saved.promoSubtotal,saved.promoDiscount],[code,'confirmed',270000,27000]);
  assert.equal(lookup(ref,foreign.user),undefined);
  assert.equal(verifyStaffSale(id).distribution.pricing.discountAmount,270);
  const {cash,sales,revenue}=report(ref);
  assert.deepEqual(sales,{bookings:1,guests:3,amountPaid:1100,bookingValue:2430,outstanding:1330});
  assert.deepEqual([cash.bookingAppliedReceipts,cash.transactionFees,cash.grossCashReceived],[1100,10,1110]);
  assert.deepEqual(revenue,{bookingFees:0,serviceCharge:0,ticketSubtotal:2500,addons:200,discounts:270});
  const invoice=accountsDesk(owner,{booking:ref}).source!;
  assert.deepEqual([invoice.category,invoice.totalCents,invoice.paid,invoice.outstanding],['ticket_sales',243000,110000,133000]);
  assert.ok(invoice.lines.some(row=>row.mappingCategory==='discounts'));
  assert.ok(!invoice.lines.some(row=>row.mappingCategory==='booking_fee'));
  const csv=sampleHistory(owner,venue);
  assert.ok(!csv.includes(pay.request)&&!csv.includes(code));
  const file=await importHistory(owner,{venue,csv,fictional:true});
  const found=reconciliationDesk(owner,{venue,id:String(file.id)}).rows.filter(row=>row.ref===ref);
  assert.deepEqual(found.map(row=>[row.result,row.applied,row.fee]),[['matched',110000,1000]]);
  const entry=staffTicketCode(manager,ref,staffTickets(manager,ref).tickets[0].id);
  assert.equal(processAdmission(owner,{action:'inspect',show:1,entry}).record.balance,133000);
  const eft={confirmed:true,note:'Fictional bank verification',ref,version:paymentRecord(owner.user,ref).version,
    bank:'Test '+randomUUID(),request:randomUUID(),received:'2025-01-01',amount:'1330.00'};
  recordEft(owner,eft);
  assert.equal(recordEft(owner,eft).replay,true);
  assert.equal(processAdmission(owner,{action:'inspect',show:1,entry}).record.balance,0);
  assert.equal(usage().redemptionCount,1);
  assert.equal(report(ref).sales.amountPaid,2430);
  assert.equal(rows('outbox',id).length,0);
});

test('a fully discounted mixed sale has one platform entry, no charge, fee, statement or invoice and exact ticket rights',()=>{
  const {manager,active,review,settle,usage}=fixture(2,100);
  const {pay,quote}=review({extras:{'face-painting-eye':1}});
  assert.deepEqual([quote.subtotal,quote.discount,quote.total,quote.payment,quote.balance,quote.fee],[260000,260000,0,0,0,0]);
  const {id,ref}=settle(pay);
  changePromotion(owner,{action:'disable',...active});
  assert.deepEqual(changeStaffSale(manager,pay),{ref,replay:true});
  assert.deepEqual([usage().redemptionCount,usage().totalDiscountGiven],[1,260000]);
  assert.deepEqual(rows('receipts',id).map(r=>[r.amount,r.fee,r.status]),[[0,0,'fully_paid']]);
  for(const table of ['checkout_holds','checkout_decisions','outbox'])assert.equal(rows(table,id).length,0);
  assert.deepEqual(readPayments([{id:String(id),amountPaid:0}]).map(p=>[p.method,p.amount,p.transactionFeeAmount,p.providerGrossAmount]),
    [['platform',0,0,0]]);
  const {cash,sales,revenue}=report(ref);
  assert.deepEqual([sales.bookings,sales.guests,sales.amountPaid,sales.bookingValue,sales.outstanding],[1,3,0,0,0]);
  assert.deepEqual([cash.transactionFees,cash.grossCashReceived,revenue.ticketSubtotal,revenue.addons,revenue.discounts],[0,0,2500,100,2600]);
  assert.equal(paymentRecord(owner.user,ref).eligible,false);
  assert.ok(!sampleHistory(owner,venue).includes(ref));
  assert.throws(()=>accountsDesk(owner,{booking:ref}),{status:409});
  assert.throws(()=>staffTickets(foreign,ref),{status:403});
  const tickets=staffTickets(manager,ref).tickets;
  assert.equal(tickets.length,3);
  const entry=staffTicketCode(manager,ref,tickets[0].id);
  const {record}=processAdmission(owner,{action:'inspect',show:2,entry});
  assert.equal(record.balance,0);
  const admit={action:'admit',show:2,entry,version:record.version,selection:record.matched,request:randomUUID()};
  assert.equal(processAdmission(owner,admit).admitted,1);
  assert.throws(()=>processAdmission(owner,{...admit,request:randomUUID()}),{status:409});
  assert.equal(staffTickets(manager,ref).tickets.filter(t=>t.valid).length,2);
});

test('one limit covers guest holds and staff settlement. An expired hold releases the use and a stale quote cannot claim it twice',()=>{
  const {show,code,draft,manager,review,settle,usage}=fixture(3);
  const publicDraft=guestDraft(show,code);
  const previous=review().pay;
  const key=randomUUID(),quote=reviewGuest(publicDraft);
  reserveGuest(guest.user.id,publicDraft,key,quote.version,true);
  assert.deepEqual([usage().reserved,usage().redemptionCount],[1,0]);
  assert.throws(()=>changeStaffSale(manager,previous));
  assert.throws(()=>changeStaffSale(manager,draft));
  decideLocalCheckout(guest.user.id,key,'failed');
  assert.deepEqual([usage().reserved,usage().redemptionCount],[0,0]);
  const held=review().pay,other=review().pay;
  const {id}=settle(held);
  assert.throws(()=>changeStaffSale(manager,other));
  assert.throws(()=>reviewGuest(publicDraft));
  assert.throws(()=>reserveGuest(guest.user.id,publicDraft,randomUUID(),quote.version,true));
  assert.deepEqual(store.prepare('SELECT state FROM promo_redemptions WHERE code=? ORDER BY booking_id').all(code).map(r=>r.state),['expired','confirmed']);
  assert.deepEqual([usage().reserved,usage().redemptionCount,rows('receipts',id).length],[0,1,1]);
});

test('promo edits, stale review, revoked actors and a late redemption failure cannot partially settle',()=>{
  const {show,active,terms,draft,manager,review,settle,usage}=fixture(4);
  assert.throws(()=>promotionsDesk(manager.user),{status:403});
  assert.throws(()=>changeStaffSale(manager,{...draft,show:3}));
  assert.throws(()=>changeStaffSale(manager,{...draft,allocations:[{...mixed[0],paidPax:0,complimentaryPax:3}]}));
  const old=review().pay;
  changePromotion(owner,{action:'edit',...active,...terms,name:'Updated terms'});
  assert.throws(()=>changeStaffSale(manager,old),{status:409});
  const current=review().pay;
  const unchanged=()=>{
    assert.deepEqual([usage().reserved,usage().redemptionCount],[0,0]);
    assert.equal(store.prepare('SELECT count(*) n FROM bookings WHERE show_id=?').get(show)?.n,0);
  };
  let checks=0;
  assert.throws(()=>changeStaffSale({...manager,checkFresh(){if(++checks===2)throw Error('revoked')}},current),/revoked/);
  unchanged();
  store.exec("CREATE TRIGGER fail_redemption BEFORE UPDATE OF state ON promo_redemptions WHEN new.state='confirmed' BEGIN SELECT RAISE(ABORT,'interrupted claim'); END;");
  try{assert.throws(()=>changeStaffSale(manager,current),/interrupted claim/)}
  finally{store.exec('DROP TRIGGER fail_redemption')}
  unchanged();
  settle(current);
  assert.equal(usage().redemptionCount,1);
});

test('tampered original redemption evidence cannot authorize admission, replay, finance or a document',()=>{
  const {manager,review,settle}=fixture(5,100);
  const {pay}=review();
  const {id,ref}=settle(pay);
  const ticket=verifyStaffSale(id).tickets[0];
  const saved=store.prepare('SELECT details FROM bookings WHERE id=?').get(id)!;
  const update=store.prepare('UPDATE bookings SET details=? WHERE id=?');
  for(const patch of [{code:'OTHER'},{revision:-1},{promoCodeId:randomUUID()},{discountAmount:0},{subtotalAmount:1},null]){
    const details=JSON.parse(String(saved.details));
    if(patch)Object.assign(details.promoRedemption,patch);
    else delete details.promoRedemption;
    update.run(JSON.stringify(details),id);
    try{
      assert.throws(()=>verifyStaffSale(id),{status:409});
      assert.throws(()=>accountsDesk(owner,{booking:ref}),{status:409});
      assert.throws(()=>changeStaffSale(manager,pay),{status:409});
      assert.throws(()=>staffTicketCode(manager,ref,ticket),{status:409});
      assert.throws(()=>report(ref),{status:409});
      assert.throws(()=>processAdmission(owner,{action:'inspect',show:5,entry:ref}));
    }finally{update.run(saved.details,id)}
  }
  assert.throws(()=>store.prepare('UPDATE promo_redemptions SET discount=1 WHERE booking_id=?').run(id),/immutable/i);
  assert.throws(()=>store.prepare('DELETE FROM promo_redemptions WHERE booking_id=?').run(id),/retained/i);
  store.prepare('UPDATE receipts SET fee=1 WHERE booking_id=?').run(id);
  try{assert.throws(()=>verifyStaffSale(id),{status:409})}
  finally{store.prepare('UPDATE receipts SET fee=0 WHERE booking_id=?').run(id)}
  assert.equal(verifyStaffSale(id).ticketCount,3);
  assert.deepEqual(store.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('fixed discount uses both paid zones and NYE still requires full payment',()=>{
  const {review,settle}=fixture(6,150.25,'fixed');
  const allocations=[{...mixed[0],paidPax:1},{zoneId:'middle-ring',paidPax:1,complimentaryPax:0}];
  const {quote,pay}=review({allocations});
  assert.deepEqual([quote.fullOnly,quote.subtotal,quote.discount,quote.payment,quote.total,quote.balance,quote.fee],
    [true,215000,15025,199975,199975,0,1000]);
  const {id}=settle(pay);
  assert.deepEqual(verifyStaffSale(id).seating,[{zoneId:zone,pax:2},{zoneId:'middle-ring',pax:1}]);
});

test('expired, future and other-venue codes cannot be used. Revoked staff cannot pay or replay even with a current request',()=>{
  const {show,manager,review,draft,active,terms,usage,settle}=fixture(7,60);
  const prior=review().pay;
  let current=active;
  for(const restriction of [{validUntil:'2005-01-01T01:30'},{validFrom:'2099-01-01T01:30'},
    {showId:null,location:'johannesburg'}]){
    current=changePromotion(owner,{action:'edit',...current,...terms,...restriction});
    assert.throws(()=>changeStaffSale(manager,prior),{status:409});
    assert.throws(()=>changeStaffSale(manager,draft),{status:409});
  }
  assert.equal(usage().redemptionCount,0);
  assert.equal(store.prepare("SELECT count(*) n FROM bookings WHERE show_id=?").get(show)?.n,0);
  changePromotion(owner,{action:'edit',...current,...terms});
  const allocation=[{zoneId:zone,paidPax:3,complimentaryPax:0}];
  const pending=review({allocations:allocation}).pay;
  const target=manager.user.id;
  const revoke=(revision:number)=>changeStaff(owner,{target,version:1,revision,role:'',venues:[]});
  revoke(1);
  assert.throws(()=>changeStaffSale(manager,pending),{status:403});
  assert.equal(usage().redemptionCount,0);
  changeStaff(owner,{target,version:1,revision:2,role:'venue-manager',venues:[venue]});
  const {pay,quote}=review({allocations:allocation});
  // The R1,650 nominal deposit is capped at the R1,500 discounted value.
  assert.deepEqual([quote.subtotal,quote.discount,quote.total,quote.payment,quote.fee,quote.balance],
    [375000,225000,150000,150000,1000,0]);
  const {ref}=settle(pay);
  revoke(3);
  assert.throws(()=>changeStaffSale(manager,pay),{status:403});
  assert.throws(()=>staffTickets(manager,ref),{status:403});
  assert.equal(usage().redemptionCount,1);
  assert.equal(staffTickets(owner,ref).tickets.length,3);
});

test('public completion wins the last use after staff review. A different actor cannot attach staff evidence to it',()=>{
  const {show,code,review,manager,usage}=fixture(8);
  const {pay}=review();
  const draft=guestDraft(show,code);
  const {ref}=placeGuest(guest.user.id,draft,randomUUID(),reviewGuest(draft).version,true);
  const id=Number(store.prepare('SELECT id FROM bookings WHERE ref=?').get(ref)!.id);
  assert.throws(()=>changeStaffSale(manager,pay),{status:409});
  assert.throws(()=>verifyStaffSale(id),{status:409});
  assert.equal(store.prepare('SELECT count(*) n FROM bookings WHERE show_id=?').get(show)?.n,1);
  assert.equal(rows('promo_redemptions',id).length,1);
  assert.deepEqual([usage().reserved,usage().redemptionCount,usage().totalDiscountGiven],[0,1,37500]);
});
