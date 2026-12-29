import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {getBookingAddonCatalogue,getPublicDietaryAddonCatalogue} from '@/lib/bookingAddons';
import {getDietaryAddonOrderingState,dietaryAddonCutoffMessage as originalCutoff} from '@/lib/dietaryAddonOrdering';
const dietaryAddonCutoffMessage=originalCutoff.replace('performance','show');
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {db,atomic} from '../lib/db';
import {changeStaffSale,staffTickets} from '../lib/staff-sale';
import {staffExtraChoices,staffExtraInput,staffSaleExtras,verifyStaffExtras} from '../lib/staff-sale-extras';
import {verifyStaffSale} from '../lib/staff-sale-proof';
import {captureDietaryConfirmation,heldDietary,recoverDietaryClaims} from '../lib/communications-dietary';
import {accountsDesk} from '../lib/accounts';
import {financialReport} from '../lib/calendar-financial';
import {processAdmission} from '../lib/admission';
import {manageBooking} from '../lib/management';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const actor=(id:string)=>({user:{id,name:id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=actor('owner'),staff=actor('staff');
for(const {user} of [owner,staff])
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(user.id,user.name,user.role);
changeStaff(owner,{target:staff.user.id,version:1,revision:0,role:'box-office',venues:['cape-town']});
const settings=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)
  Object.assign(settings.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(settings));
const performance={venue:'cape-town',date:'2099-06-01',time:'19:30'} as const;
const deadline=getDietaryAddonOrderingState(performance).cutoffAt!;
for(let show=1;show<=5;show++)
  store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30','active',0,'{}','{}','{}')")
    .run(show,show===2?'johannesburg':'cape-town',show===2?'2099-12-31':'2099-06-0'+show);
const allocations=[{zoneId:'golden-circle',paidPax:2,complimentaryPax:1,complimentaryCategory:'media'},
  {zoneId:'middle-ring',paidPax:2,complimentaryPax:1,complimentaryCategory:'tradex'}];
const extras={'dietary-kosher':1,'face-painting-eye':2,'dietary-nut-allergy':1,'dietary-strictly-halaal':2};
const draft=(show:number)=>({action:'review',show,allocations,guests:6,option:'deposit',first:'Mara',last:'Example',
  email:'guest'+show+'@example.invalid',phone:'+2782123456'+show,consent:true,ageVersion:ageRestrictionPolicy.version});
function quote(show:number,items:Record<string,number>=extras){
  const input={...draft(show),extras:items};
  const review=changeStaffSale(owner,input);
  assert.ok(review.revision);
  return {review,pay:{...input,action:'pay',request:randomUUID(),revision:review.revision}};
}
const booking=(ref:string)=>store.prepare('SELECT * FROM bookings WHERE ref=?').get(ref)!;
const held=(id:number)=>heldDietary(owner.user,id+':booking-confirmed').find(r=>r.event===id+':booking-confirmed');

test('staff catalogue preserves both venues, server prices, release quantities and the inclusive 72-hour meal boundary',t=>{
  t.mock.timers.enable({apis:['Date'],now:deadline});
  assert.equal(getPublicDietaryAddonCatalogue('cape-town').length,0);
  for(const venue of ['cape-town','johannesburg'] as const){
    const show={...performance,venue};
    const choices=staffExtraChoices(show);
    assert.deepEqual(choices.map(c=>c.id),getBookingAddonCatalogue(venue).map(c=>c.id));
    assert.ok(!choices.some(c=>c.unavailable||c.id==='corporate-bar-tab'));
    const {amount,items}=staffSaleExtras(show,extras);
    assert.equal(amount,120000);
    assert.equal(items.find(a=>a.id==='dietary-kosher')!.unitPrice,500);
    assert.deepEqual(verifyStaffExtras(items,amount,amount,1200),items);
    assert.equal(staffSaleExtras(show,{'vip-bar':10000}).amount,0);
    assert.deepEqual(staffSaleExtras(show,Object.fromEntries(Object.entries(extras).reverse())),{amount,items});
  }
  assert.deepEqual(staffExtraInput(undefined),{});
  const saved=staffSaleExtras(performance,extras);
  t.mock.timers.tick(1);
  assert.deepEqual(staffExtraChoices(performance).filter(c=>c.unavailable).map(c=>c.id),['dietary-strictly-halaal','dietary-kosher']);
  assert.throws(()=>staffSaleExtras(performance,extras),{status:409,message:dietaryAddonCutoffMessage});
  assert.equal(staffSaleExtras(performance,{'dietary-halaal-friendly':3,'tarot-reading':1}).amount,45000);
  assert.deepEqual(verifyStaffExtras(saved.items,120000,120000,1200),saved.items);
});

test('malformed or unavailable lines, price overrides, corporate and all-COMP requests are rejected without creating a sale',()=>{
  for(const input of [[],null,5,'5',{'dietary-kosher':'1'},{'vip-bar':0},{'vip-bar':1.5},{'vip-bar':-1},
    {'vip-bar':10001},{'vip-bar':NaN},{'vip-bar':Infinity},{'dietary-kosher':{price:0,quantity:1}},
    {'tarot-reading':1,unitPrice:15},{'arrival-drinks':1},{'corporate-bar-tab':1},{'custom':1},
    JSON.parse('{"__proto__":1}')])
    assert.throws(()=>changeStaffSale(owner,{...draft(1),extras:input}),{status:400});
  assert.throws(()=>changeStaffSale(owner,{...draft(1),extras,allocations:[
    {zoneId:'golden-circle',paidPax:0,complimentaryPax:6,complimentaryCategory:'standard'}]}));
  assert.throws(()=>changeStaffSale(staff,{...draft(2),extras}),{status:403});
  const {items,amount}=staffSaleExtras(performance,extras);
  for(const patch of [{quantity:0},{unitPrice:0},{price:0},{kind:'custom'},{catalogueUnitPrice:1},{description:'override'}])
    assert.throws(()=>verifyStaffExtras([{...items[0],...patch},...items.slice(1)],amount,amount,1200),{status:409});
  assert.throws(()=>verifyStaffExtras(items,amount+1,amount,1200),{status:409});
  assert.throws(()=>verifyStaffExtras(items,amount,amount,1200.01),{status:409});
  assert.equal(store.prepare('SELECT count(*) n FROM bookings').get()?.n,0);
});

test('paid plus COMP staff totals persist once, reconcile in Accounts and admission, and hold one proof-bound dietary notice',()=>{
  const native=changeStaffSale(owner,draft(1));
  const {review,pay}=quote(1);
  assert.equal(review.addons,120000);
  assert.equal(review.total,native.total!+120000);
  assert.equal(review.total,review.payment!+review.balance!);
  assert.equal(review.paidGuests,4);assert.equal(review.compGuests,2);
  assert.ok(review.balance!>0);
  assert.throws(()=>changeStaffSale(owner,{...pay,extras:{...extras,'dietary-vegan':1}}),{status:409});
  const {ref}=changeStaffSale(owner,pay);
  assert.ok(ref);
  assert.deepEqual(changeStaffSale(owner,pay),{ref,replay:true});
  const b=booking(ref),id=Number(b.id);
  assert.equal(b.addons,120000);
  assert.equal(b.subtotal,review.total);
  assert.equal(b.gratuity,0);
  assert.deepEqual(JSON.parse(String(b.details)).addons,staffSaleExtras(performance,extras).items);
  assert.equal(verifyStaffSale(id).distribution.pricing.addonsTotal,1200);
  assert.equal(staffTickets(staff,ref).tickets.length,6);
  assert.equal(processAdmission(owner,{show:1,entry:ref,action:'inspect'}).record.balance,review.balance);
  const financial=financialReport(owner,{search:ref}).report;
  assert.equal(financial.revenue.addons,1200);
  assert.equal(financial.revenue.serviceCharge,0);
  assert.equal(financial.revenue.ticketSubtotal,native.total!/100);
  assert.equal(accountsDesk(owner,{booking:ref}).source?.totalCents,review.total);
  assert.throws(()=>heldDietary(staff.user),{status:403});
  const notice=held(id)!;
  assert.equal(notice.venue,'cape-town');
  assert.match(notice.body!.message,/Confirmed change: Strictly Halaal \+2, Kosher \+1/);
  assert.match(notice.body!.message,/Nut Allergy: 1/);
  assert.doesNotMatch(notice.body!.message,/Face Painting/);
  atomic(()=>captureDietaryConfirmation(id));
  const row=store.prepare("SELECT detail,audience FROM staff_operational_notices WHERE topic='dietary-order' AND event=?").get(notice.event)!;
  assert.equal(row.audience,'[]');
  assert.deepEqual(Object.keys(JSON.parse(String(row.detail))).sort(),['booking','proof']);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='notification.dietary-held'").get(ref)?.n,1);
  for(const update of ["details=json_set(details,'$.addons[0].name','Wrong')","addons=0","imported=1",
    "source='online'","details=json_set(details,'$.addons[1].price',1)"]){
    assert.throws(()=>atomic(()=>{
      store.prepare('UPDATE bookings SET '+update+' WHERE id=?').run(id);
      assert.equal(held(id)?.body,null,update);
      assert.throws(()=>verifyStaffSale(id),{status:409});
      throw Error('rollback');
    }),/rollback/);
  }
  const preview=manageBooking(owner,{action:'cancellation-preview',ref},true);
  assert.ok('revision' in preview);
  manageBooking(owner,{action:'cancel',revision:preview.revision,ref,request:randomUUID(),reason:'Fictional cancellation'},true);
  assert.equal(held(id)?.body,null);
  assert.equal(verifyStaffSale(id,true).distribution.pricing.addonsTotal,1200);
});

test('NYE full settlement, no priced COMP seats, and complimentary catalogue lines retain distinct immutable evidence',()=>{
  const {review,pay}=quote(2,{'tarot-reading':2,'dietary-vegan':1});
  assert.equal(review.addons,90000);
  assert.equal(review.fullOnly,true);
  assert.equal(review.payment,review.total);
  assert.equal(review.balance,0);
  const {ref}=changeStaffSale(owner,pay);
  assert.ok(ref);
  const id=Number(booking(ref).id);
  assert.equal(verifyStaffSale(id).ticketCount,6);
  assert.equal(held(id),undefined);
  const free=quote(3,{'vip-bar':1,'dietary-vegan':2});
  assert.equal(free.review.addons,0);
  const sale=changeStaffSale(owner,free.pay);
  const b=booking(sale.ref!);
  assert.equal(JSON.parse(String(b.details)).addons.length,2);
  store.prepare("UPDATE bookings SET details=json_set(details,'$.addons[0].quantity',2) WHERE id=?").run(b.id);
  assert.throws(()=>verifyStaffSale(Number(b.id)),{status:409});
});

test('a delayed payment must revalidate meal cutoffs while settled retry and interrupted dietary capture remain safe',t=>{
  const last=getDietaryAddonOrderingState({...performance,date:'2099-06-04'}).cutoffAt!;
  t.mock.timers.enable({apis:['Date'],now:last});
  const expired=quote(4);
  t.mock.timers.tick(1);
  assert.throws(()=>changeStaffSale(owner,expired.pay),{status:409,message:dietaryAddonCutoffMessage});
  assert.equal(store.prepare("SELECT 1 FROM bookings WHERE show_id=4").get(),undefined);
  const retry=quote(5);
  store.exec(`CREATE TEMP TRIGGER paused_dietary BEFORE INSERT ON staff_operational_notices
    WHEN NEW.topic='dietary-order' BEGIN SELECT RAISE(ABORT,'Queue temporarily unavailable'); END`);
  const {ref}=changeStaffSale(owner,retry.pay);
  assert.ok(ref);
  const id=Number(booking(ref).id);
  assert.equal(held(id),undefined);
  store.exec('DROP TRIGGER paused_dietary');
  t.mock.timers.tick(86400000);
  assert.deepEqual(changeStaffSale(owner,retry.pay),{ref,replay:true});
  atomic(()=>recoverDietaryClaims());
  atomic(()=>recoverDietaryClaims());
  assert.match(held(id)?.body?.message??'',/Strictly Halaal: 2/);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='notification.dietary-held'").get(ref)?.n,1);
  assert.equal(store.prepare('SELECT count(*) n FROM receipts WHERE booking_id=?').get(id)?.n,1);
});
