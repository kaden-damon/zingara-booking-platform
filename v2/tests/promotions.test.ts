import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {getDiscountAmount} from '@/lib/pricing';
import {installAuth} from '../lib/auth-store';
import {atomic,db} from '../lib/db';
import {changePromotion,promotionsDesk} from '../lib/promotions-settings';
import {validatedPromo,limitPromo,promotionsInstalled,reservePromo,expirePromo,authorisePromo} from '../lib/promotions';
import {placeGuest,reserveGuest,reviewGuest,resumeGuest} from '../lib/guest';
import {decideLocalCheckout} from '../lib/checkout';
import {changeCustomer,customerDetail} from '../lib/customers';
import {verifyTicketBooking} from '../lib/admission';
import type {GuestDraft} from '../lib/guest-types';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const owner={user:{id:'owner',name:'Owner',role:'owner' as const},check(){},checkFresh(){}};
const staff={...owner,user:{id:'staff',name:'Staff',role:'reviewer' as const}};
const cfg=structuredClone(defaultVenueSettings);
Object.assign(cfg.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','test',?)").run(JSON.stringify(cfg));
const create=store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30','active',0,'{}','{}','{}')");
create.run(1,'cape-town','2099-04-01');
create.run(2,'johannesburg','2099-04-02');
create.run(3,'cape-town','2099-04-03');
const input={action:'create',code:'  qa-store  ',name:'Internal test only',discountType:'fixed',discountValue:51.37,
  usageLimit:null,location:'cape-town',showId:1,validFrom:'',validUntil:''};
const lookup=(id:string)=>promotionsDesk(owner.user).promotions.find(p=>p.id===id)!;
const quote=(code:string,show=1,subtotal=3000,zone='golden-circle')=>validatedPromo(code,show,zone,subtotal);
const current=(id:string)=>({id,revision:lookup(id).revision});
const invalid={status:'invalid',discountAmount:0};
const draft=(promoCode:string):GuestDraft=>({kind:'booking',venue:'cape-town',showId:1,zone:'golden-circle',guests:3,
  first:'Fictional',last:'Buyer',email:'buyer@example.invalid',phone:'+27820001234',ageVersion:ageRestrictionPolicy.version,
  company:'',callback:false,attending:'',requests:'',meals:{},consent:true,promoCode});

test('no promo catalogue is seeded. Creation is disabled, owner-only and distinct from immutable activation',()=>{
  assert.deepEqual(promotionsDesk(owner.user).promotions,[]);
  assert.deepEqual(quote(input.code),invalid);
  assert.equal(promotionsInstalled(),false);
  assert.throws(()=>promotionsDesk(staff.user),{status:403});
  for(const actor of [staff,{...owner,user:{...owner.user,id:'other'}}])
    assert.throws(()=>changePromotion(actor,input),{status:403});
  assert.throws(()=>changePromotion(owner,{...input,active:true}),{status:400});
  let checks=0;
  const revoked=()=>({...owner,checkFresh(){if(++checks===2)throw Error('Proof expired')}});
  assert.throws(()=>changePromotion(revoked(),input),/expired/);
  assert.equal(promotionsInstalled(),false);
  const saved=changePromotion(owner,input);
  assert.equal(lookup(saved.id).code,'QA-STORE');
  assert.equal(lookup(saved.id).status,'Disabled');
  assert.deepEqual(quote(input.code),invalid);
  assert.throws(()=>changePromotion(owner,{...input,code:'QA-STORE'}),{status:409});
  assert.throws(()=>store.exec('UPDATE promo_codes SET active=1'),/Explicit/);
  const action={...saved,action:'activate'};
  checks=0;
  assert.throws(()=>changePromotion(revoked(),action),/expired/);
  assert.equal(lookup(saved.id).revision,saved.revision);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='promo.enabled'").get()?.n,0);
  const activated=changePromotion(owner,action);
  assert.throws(()=>changePromotion(owner,action),{status:409});
  assert.equal(lookup(saved.id).status,'Active');
  const record=quote(input.code);
  assert.ok(record.status==='valid');
  assert.equal(record.promoCodeId,saved.id);
  assert.equal(record.revision,activated.revision);
  assert.equal(record.discountAmount,51.37);
  assert.equal(record.description,'Promo code applied.');
  assert.equal(quote('QA-STORE',1,39).discountAmount,39);
  const event=store.prepare('SELECT * FROM events WHERE id=?').get(activated.revision)!;
  assert.deepEqual([event.action,event.actor,event.target],['promo.enabled','owner',saved.id]);
  assert.throws(()=>store.exec("DELETE FROM events WHERE action='promo.enabled'"),/cannot be deleted/);
  assert.throws(()=>store.exec('DELETE FROM promo_codes'),/retained/);
});
test('venue and performance match exactly. Unknown, disabled, exhausted, expired or scheduled codes reveal no rules',()=>{
  const saved=promotionsDesk(owner.user).promotions[0];
  for(const code of ['','QA-%','QA-STORE_','OTHER'])assert.deepEqual(quote(code),invalid);
  for(const show of [2,3,99])assert.deepEqual(quote(saved.code,show),invalid);
  assert.deepEqual(quote(saved.code,1,100,'invalid'),invalid);
  for(const n of [0,NaN,Infinity,0.001])assert.deepEqual(quote(saved.code,1,n),invalid);
  for(const patch of [{showId:2},{showId:99},{location:'other'},{discountType:'invalid'},{discountValue:0},
    {discountValue:10.025},{discountType:'percentage',discountValue:100.01},{usageLimit:-1},{usageLimit:1.2},
    {usageLimit:0},{validFrom:'2026-02-30T12:34'},{validFrom:'2099-04-04T12:00',validUntil:'2099-04-03T12:00'},
    {code:' '.repeat(3)},{code:'a'.repeat(81)},{name:''}]){
    assert.throws(()=>changePromotion(owner,{...input,...patch,action:'edit',...current(saved.id)}),{status:400});
  }
  const edit=(patch:object)=>changePromotion(owner,{...input,...patch,action:'edit',...current(saved.id)});
  edit({validFrom:'2099-01-01T01:30'});
  const p=lookup(saved.id);
  assert.equal(p.status,'Scheduled');
  assert.equal(p.validFrom,'2099-01-01T01:30');
  assert.equal(store.prepare('SELECT valid_from FROM promo_codes WHERE id=?').get(saved.id)?.valid_from,'2098-12-31T23:30:00.000Z');
  assert.deepEqual(quote(saved.code),invalid);
  edit({validUntil:'2005-01-01T01:30'});
  assert.equal(lookup(saved.id).status,'Expired');
  assert.deepEqual(quote(saved.code),invalid);
  const percent={discountType:'percentage' as const,discountValue:12.55};
  const active=edit({...percent,showId:null});
  assert.deepEqual(quote(saved.code,2),invalid);
  assert.equal(quote(saved.code,3,2750.39).discountAmount,getDiscountAmount(percent,2750.39));
  changePromotion(owner,{...active,action:'disable'});
  edit({showId:null,location:null});
  assert.equal(lookup(saved.id).status,'Disabled');
  assert.deepEqual(quote(saved.code),invalid);
});
test('failed or edited holds release only after a recorded checkout decision. Consumption and discount retain the original code',()=>{
  const original={...input,code:'QA-LIFECYCLE',usageLimit:2};
  const saved=changePromotion(owner,original),code=original.code;
  const active=changePromotion(owner,{action:'activate',...saved});
  const d=draft(code),key=randomUUID(),version=reviewGuest(d).version;
  const ref=reserveGuest('buyer',d,key,version,true);
  const id=Number(store.prepare('SELECT id FROM bookings WHERE ref=?').get(ref)!.id);
  assert.equal(lookup(saved.id).reserved,1);
  assert.equal(lookup(saved.id).totalDiscountGiven,0);
  assert.throws(()=>reservePromo(id,code,active.revision),{status:409});
  assert.throws(()=>atomic(()=>expirePromo(id)),{status:409});
  assert.throws(()=>store.exec("UPDATE promo_redemptions SET state='expired'"),/Invalid/);
  assert.throws(()=>store.exec("UPDATE promo_redemptions SET discount=0"),/immutable/);
  store.exec("UPDATE bookings SET details=json_set(details,'$.promoRedemption.revision',0)");
  assert.throws(()=>atomic(()=>authorisePromo(id)),{status:409});
  store.prepare("UPDATE bookings SET details=json_set(details,'$.promoRedemption.revision',?) WHERE id=?").run(active.revision,id);
  const revised={...original,discountValue:25.55,action:'edit'};
  const updated=changePromotion(owner,{...revised,...active});
  assert.throws(()=>decideLocalCheckout('buyer',key,'approved'),{status:409});
  decideLocalCheckout('buyer',key,'cancelled');
  assert.equal(lookup(saved.id).reserved,0);
  const fresh=reviewGuest(d);
  const order=placeGuest('buyer',d,randomUUID(),fresh.version,true);
  assert.equal(order.discount,2555);
  const next=randomUUID();
  reserveGuest('buyer',d,next,reviewGuest(d).version,true);
  assert.equal(lookup(saved.id).status,'Usage Exhausted');
  assert.deepEqual(quote(code),invalid);
  assert.throws(()=>changePromotion(owner,{...revised,...updated,usageLimit:1}),{status:409});
  decideLocalCheckout('buyer',next,'approved');
  changePromotion(owner,{...revised,...updated,code:'QA-RENAMED',discountValue:100});
  assert.equal(resumeGuest('buyer',next).discount,2555);
  const after=lookup(saved.id);
  assert.equal(after.status,'Usage Exhausted');
  assert.deepEqual([after.redemptionCount,after.reserved,after.totalDiscountGiven,after.redeemedAs],[2,0,5110,[code]]);
  assert.throws(()=>store.exec("UPDATE promo_redemptions SET state='reserved'"),/Invalid/);
  assert.throws(()=>store.exec('DELETE FROM promo_redemptions'),/retained/);
});
test('zero-value admission survives an authorised customer merge but rejects an unproved purchaser change',()=>{
  const code='QA-CUSTOMER';
  const saved=changePromotion(owner,{...input,code,discountType:'percentage',discountValue:100});
  changePromotion(owner,{action:'activate',...saved});
  const customer={...draft(code),first:'Lake',last:'Smith',email:'lake@example.invalid',phone:'+27820009876'};
  const purchase=()=>{
    const order=placeGuest('same-buyer',customer,randomUUID(),reviewGuest(customer).version,true);
    const record=store.prepare('SELECT id,customer_id FROM bookings WHERE ref=?').get(order.ref)!;
    return {ref:order.ref,id:Number(record.id),customer:Number(record.customer_id)};
  };
  const first=purchase(),second=purchase();
  const before=store.prepare('SELECT * FROM promo_redemptions WHERE booking_id=?').get(second.id);
  const replace=store.prepare('UPDATE bookings SET customer_id=? WHERE id=?');
  replace.run(first.customer,second.id);
  assert.throws(()=>verifyTicketBooking(second.ref,1),{status:409});
  replace.run(second.customer,second.id);
  const profile=customerDetail(owner.user,'customers',first.customer);
  const match=profile.matches.find(m=>m.id===second.customer);
  assert.ok(match?.signature);
  changeCustomer(owner,{action:'merge',tab:'customers',id:first.customer,revision:0,duplicate:second.customer,
    request:randomUUID(),signature:match.signature,reason:'Confirmed same fictional buyer.'});
  assert.deepEqual(store.prepare('SELECT * FROM promo_redemptions WHERE booking_id=?').get(second.id),before);
  verifyTicketBooking(second.ref,1);
  replace.run(second.customer,second.id);
  assert.throws(()=>verifyTicketBooking(second.ref,1),{status:409});
  replace.run(first.customer,second.id);
  verifyTicketBooking(second.ref,1);
});
test('public validation budget does not reveal a submitted code and persists independently of a rejected quote',()=>{
  for(let n=0;n<15;n++)limitPromo('visitor');
  assert.throws(()=>limitPromo('visitor'),{status:429});
  limitPromo('other-visitor');
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='auth.rate-limit'").get()?.n,1);
  assert.ok(!JSON.stringify(store.prepare('SELECT * FROM auth_limits').all()).includes('visitor'));
});
