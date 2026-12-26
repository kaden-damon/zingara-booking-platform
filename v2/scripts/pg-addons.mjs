// The route's reconciler check and the database's authority for a protected
// add-on edit are separate. Exercise both against the unmodified release.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {require as load} from 'tsx/cjs/api';
import {assertFixture} from './pg-release.mjs';
import {asRole,call} from './pg-dispatch.mjs';

const src=file=>load('../../src/lib/'+file+'.ts',import.meta.url);
const {rolePermissions,adminRoleLabels}=src('zingaraAccess');
const {canAmendBookingFinancials,hasBookingOperationalAuthority,operationalFinancialFields}=src('bookingOperationalAuthority');
const {loadGuestReductionBasis}=src('guestReductionServer');
const {normalizeInternalBookingAddons,getBookingAddonTotal,getBookingBarAddonTotal,
  calculateBookingAddonFinancialUpdate,getOperationalAddonAgreement,getOperationalFinancialProjection}=src('bookingAddons');
const {enforceDietaryAddonOrdering}=src('dietaryAddonOrdering');
const {getDietaryRequirementsProjection}=src('bookingMetadataDraft');

export async function verifyAddonChanges(pg,fixture,{one,seed,rejects,metadata,balance,evidence,assertActor}) {
  assertFixture(pg);
  // Synthetic manager with both actual role grants but no named binding.
  const role='box-office-manager',grants=rolePermissions[role];
  const {id}=await one(pg,'insert into roles(name) values($1) returning id',[adminRoleLabels[role]]);
  const permissions=await pg.query(`insert into role_permissions(role_id,permission_id)
    select $1,id from permissions where key=any($2::text[]) returning permission_id`,[id,grants]);
  assert.equal(permissions.rows.length,2);
  const auth=randomUUID();
  await pg.query('insert into auth.users(id) values($1)',[auth]);
  const manager=await one(pg,`insert into staff_profiles(user_id,active,role_id,full_name,email,venue_scope)
    values($1,true,$2,'Fixture manager','addon-manager@example.invalid','{cape-town}')
    returning id,user_id auth,user_id,active`,[auth,id]);
  const named=await one(pg,`select id,user_id auth,user_id,active from staff_profiles
    where id=$1 and active and 'cape-town'=any(venue_scope)`,[fixture.staff[0].id]);
  assert.ok(grants.includes('bookings:manage')&&grants.includes('bookings:reconcile'));
  assert.ok(canAmendBookingFinancials(manager,grants)&&!hasBookingOperationalAuthority(manager));
  assert.ok(hasBookingOperationalAuthority(named));
  const show=await one(pg,`insert into shows(name,venue,date,time)
    values ('QA add-ons','cape-town',current_date+102,'19:00') returning id,date::text,time::text`);
  const local={...fixture,show:show.id};
  const client={
    async rpc(name,params){
      assert.equal(name,'booking_guest_reduction_basis');
      const keys=Object.keys(params);
      assert.deepEqual(keys,keys.length===1?['p_booking_id']:['p_booking_id','p_actor_staff_profile_id','p_actor_auth_user_id']);
      const sql=keys.length===1?'select booking_guest_reduction_basis($1) data':
        'select booking_guest_reduction_basis($1,$2,$3) data';
      return asRole(pg,'service_role',tx=>one(tx,sql,Object.values(params)));
    },
  };
  const normal=[{id:'face-painting-eye',quantity:2}];
  const prepare=async (booking,actor,requested=normal)=>{
    const saved=await one(pg,`select updated_at::text revision,amount_paid::float8 paid,guest_count guests,
      service_fee::float8 fee,discount_amount::float8 discount,total_amount::float8 total,subtotal_amount::float8 subtotal,
      addons_total::float8 extras,substring(notes from 26)::jsonb->'addons' prior from bookings where id=$1`,[booking.id]);
    const basis=await loadGuestReductionBasis(client,booking.id,actor);
    const existingAddons=saved.prior??[];
    const requestedAddons=normalizeInternalBookingAddons(requested,{allowCustomPricing:canAmendBookingFinancials(
      actor,actor===manager?grants:['bookings:manage']),location:'cape-town',existingAddons});
    const {addons}=enforceDietaryAddonOrdering({date:show.date,time:show.time,existingAddons,requestedAddons});
    const next=getBookingAddonTotal(addons);
    const financials=calculateBookingAddonFinancialUpdate({amountPaid:saved.paid,currentServiceFee:saved.fee,
      currentTotalAmount:saved.total,newAddonsTotal:next,oldAddonsTotal:saved.extras,partySize:saved.guests,
      subtotalAmount:saved.subtotal});
    const components=getOperationalAddonAgreement({basis,addonDelta:next-saved.extras,
      barTabDelta:getBookingBarAddonTotal(addons)-getBookingBarAddonTotal(existingAddons),
      gratuityDelta:financials.serviceFee-saved.fee,complimentary:false,amountPaid:saved.paid,discountAmount:saved.discount});
    const total=components?Math.round(operationalFinancialFields.reduce(
      (sum,key)=>sum+components[key]*(key==='discountAmount'?-1:1),0)*100)/100:saved.total;
    const operationalNotes='Dietary: Fixture preference';
    return {...metadata({...booking,revision:saved.revision},actor),
      p_reason:'Authorised Box Office add-on adjustment. Existing receipts preserved.',
      p_amount_paid:saved.paid,p_total_amount:total,p_operational_components:{...components,
        _preserveFinancials:!components,_bookingMetadata:{addons,operationalNotes,attendingGuestName:null,
          dietaryRequirements:getDietaryRequirementsProjection(operationalNotes)}}};
  };
  const priced=await seed(pg,local,'QA-ADD-PRICE','deposit');
  const historical=await seed(pg,local,'QA-ADD-IMPORT','import');
  const submit=request=>call(pg,'operational',request);
  const deny=(request,code)=>rejects(pg,()=>submit(request),code);
  for(const order of [priced,historical]){
    const ordinary=await prepare(order,manager);
    assert.equal(ordinary.p_operational_components._preserveFinancials,order===historical);
    assert.equal(ordinary.p_total_amount,order===historical?1200:1400);
    await deny(ordinary,'RECONCILIATION_PERMISSION_REQUIRED');
  }
  const price=await prepare(priced,named);
  const keep=await prepare(historical,named);
  assert.equal(price.p_operational_components._preserveFinancials,false);
  assert.equal(keep.p_operational_components._preserveFinancials,true);
  // A matching grand total is insufficient when an item is moved into a
  // different component, or a preserved import is turned into a new charge.
  await deny({...price,p_operational_components:{...price.p_operational_components,
    otherAmount:199.99,ticketAmount:1200.01}},'ADDON_FINANCIAL_DELTA_MISMATCH');
  await deny({...keep,p_total_amount:1200.01},'FINANCIAL_RECONCILIATION_INVALID');
  await deny({...price,p_total_amount:1200,p_operational_components:{_preserveFinancials:true,
    _bookingMetadata:price.p_operational_components._bookingMetadata}},'FINANCIAL_RECONCILIATION_INVALID');
  const read=async (booking,request,action)=>{
    await assertActor(pg,request,action);
    const saved=await one(pg,`select b.addons_total::float8 extras,substring(b.notes from 26)::jsonb meta,
      b.dietary_requirements dietary,e.before_values previous,e.after_values changed,
      (select count(*) from payments where booking_id=b.id) receipts,
      (select count(*) from payment_refunds where booking_id=b.id) refunds
      from bookings b join audit_events e on e.entity_id=b.id::text and e.action=$2 and e.request_id=$3
      where b.id=$1`,[booking.id,action,request.p_request_id]);
    const addons=request.p_operational_components._bookingMetadata.addons;
    assert.equal(saved.receipts,1);
    assert.equal(saved.refunds,0);
    assert.equal(saved.dietary,'Fixture preference');
    assert.equal(saved.meta.addonsTotal,saved.extras);
    assert.deepEqual(saved.meta.addons,addons);
    assert.deepEqual(saved.changed.addons,addons);
    assert.equal(saved.changed.total_amount,request.p_total_amount);
    assert.equal(saved.changed.amount_paid,request.p_amount_paid);
    return saved;
  };
  const original=await evidence(pg,priced);
  await submit(price);
  const added=await read(priced,price,'booking.commercial-exception');
  assert.deepEqual([added.previous.addons_total,added.changed.addons_total,added.extras],[0,200,200]);
  const projection=getOperationalFinancialProjection(added.meta,1400);
  assert.deepEqual([projection.ticketAmount,projection.addonsAmount,projection.bookingFeeAmount,
    projection.gratuityAmount,projection.catalogueMatches],[1200,200,0,0,true]);
  await deny(price,'BOOKING_REVISION_CHANGED');
  assert.ok(JSON.stringify(original)===JSON.stringify(await evidence(pg,priced)));
  assert.deepEqual(await balance(pg,priced),{guests:2,state:'deposit_paid',subtotal:'1400.00',
    total:'1400.00',paid:'1100.00',due:'300.00',link:'revoked'});
  const prior=await evidence(pg,historical);
  await submit(keep);
  const kept=await read(historical,keep,'booking.addons-updated');
  assert.ok(kept.meta.financialAmountsPreserved&&kept.changed.financials_preserved);
  assert.equal(kept.extras,0);
  assert.equal(getBookingAddonTotal(kept.meta.addons),200);
  assert.ok(!kept.meta.operationalFinancialAgreement&&!kept.meta.valueAllocation);
  assert.ok(JSON.stringify(prior)===JSON.stringify(await evidence(pg,historical)));
  assert.deepEqual(await balance(pg,historical),{guests:2,state:'fully_paid',subtotal:'1200.00',
    total:'1200.00',paid:'1200.00',due:'0.00',link:'active'});
  // Removing a paid item keeps the paid principal in review, without a refund.
  const paid=await seed(pg,local,'QA-ADD-PAID');
  const addons=normalizeInternalBookingAddons([{id:'face-painting-eye',quantity:1}],
    {allowCustomPricing:false,location:'cape-town'});
  const data={paymentOption:'full',partySize:2,pricePerPerson:550,totalPrice:1200,addons,addonsTotal:100,
    pricingProvenance:{agreedPricePerPerson:550,paymentModel:'full',feePolicyVersion:'payment-method-v2'}};
  await pg.query('update bookings set addons_total=100,notes=$2 where id=$1',
    [paid.id,'__zingara_booking_meta__:'+JSON.stringify(data)]);
  const receipt=await evidence(pg,paid);
  const remove=await prepare(paid,named,[]);
  assert.equal(remove.p_operational_components.refundReviewAmount,100);
  assert.equal(remove.p_total_amount,1200);
  await submit(remove);
  const removed=await read(paid,remove,'booking.commercial-exception');
  assert.deepEqual(removed.previous.addons,addons);
  assert.equal(removed.extras,0);
  const allocation=removed.meta.valueAllocation;
  assert.deepEqual([allocation.ticketAmount,allocation.refundReviewAmount,allocation.manualResolutionRequired,
    allocation.totalRetainedValue],[1100,100,true,1200]);
  assert.ok(JSON.stringify(receipt)===JSON.stringify(await evidence(pg,paid)));
  assert.deepEqual(await balance(pg,paid),{guests:2,state:'fully_paid',subtotal:'1200.00',
    total:'1200.00',paid:'1200.00',due:'0.00',link:'revoked'});
  return {addonOrdinaryManagerDenied:2,addonPriced:1,addonPreserved:1,addonPaidReview:1};
}
