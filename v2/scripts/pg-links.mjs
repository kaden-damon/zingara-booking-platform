// Offline SQL boundary only. A fictional provider confirmation is injected
// after the point where the deployed route must verify the original callback.
// No payment URL, token, signature or provider connection is created.
import assert from 'node:assert/strict';
import {asRole} from './pg-dispatch.mjs';

async function row(pg,sql,args=[]) {
  const {rows}=await pg.query(sql,args);
  assert.equal(rows.length,1);
  return rows[0];
}
const deny=(promise,message)=>assert.rejects(promise,e=>e.code==='P0001'&&e.message===message);

export async function verifyLinks(pg,{staff,customer}) {
  const operator=staff[5];
  const show=await row(pg,`insert into shows(name,venue,date,time)
    values ('QA payment links','Cape Town',current_date+94,'19:00') returning id`);
  const terms={paymentOption:'deposit',publicPaymentPolicy:'deposit-only-v1',
    depositPercentage:25,pricePerPerson:600,totalPrice:1200,partySize:2,zoneId:'golden-circle',
    pricingProvenance:{paymentModel:'deposit',source:'standard-zone',depositPerPerson:550,agreedPricePerPerson:600}};
  const seed=(ref,metadata=terms,policy=null)=>row(pg,`insert into bookings(
    booking_origin,booking_source,customer_id,show_id,booking_reference,guest_count,booking_status,
    payment_status,section,subtotal_amount,total_amount,amount_paid,balance_outstanding,notes,payment_policy_snapshot)
    values ('customer_public','online',$1,$2,$3,2,'pending_payment','pending_payment',
      'Golden Circle',1200,1200,0,1200,$4,$5) returning id,booking_reference ref,updated_at::text revision,notes`,
  [customer,show.id,ref,'__zingara_booking_meta__:'+JSON.stringify(metadata),policy]);
  const booking=await seed('QA-LINK');
  const sql={
    deposit:`select create_booking_guest_deposit_link_atomic(p_booking_reference=>$1,p_expected_updated_at=>$2,
      p_guest_count=>$3,p_token_hash=>$4,p_metadata=>'{}',p_expires_at=>now()+interval '7 days',
      p_actor_staff_profile_id=>$5,p_actor_auth_user_id=>$6) result`,
    balance:`select create_booking_balance_payment_link_fee_aware_atomic(p_booking_reference=>$1,
      p_token_hash=>$2,p_metadata=>'{}',p_expires_at=>now()+interval '7 days',
      p_created_by=>$3,p_booking_fee_amount=>0) result`,
    prepare:`select prepare_payfast_checkout_attempt_with_policy(p_booking_reference=>$1,p_amount=>$2,
      p_transaction_fee=>$3,p_payment_link_id=>$4) result`,
    confirm:`select confirm_payfast_payment_core_v2(p_booking_reference=>$1,p_provider_transaction_id=>$2,
      p_amount=>$3,p_payment_status=>$4,p_payment_type=>$5,p_payment_notes=>'QA fictional',
      p_booking_notes=>$6,p_amount_paid=>$7,p_balance_outstanding=>$8,p_checkout_payment_id=>$9) result`,
  };
  const invoke=async (action,args,role='service_role')=>
    (await asRole(pg,role,tx=>row(tx,sql[action],args))).result;
  for (const [action,arity] of Object.entries({deposit:6,balance:3,prepare:4,confirm:9})) {
    for (const role of ['anon','authenticated']) {
      await assert.rejects(invoke(action,Array(arity).fill(null),role),{code:'42501'});
    }
  }
  let serial=0;
  const fixtureHash=()=>String(++serial).padStart(64,'0');
  const deposit=(b,user=operator,count=1)=>invoke('deposit',[b.ref,b.revision,count,fixtureHash(),user.id,user.auth]);
  const balance=()=>invoke('balance',[booking.ref,fixtureHash(),operator.auth]);
  const prepare=(amount,link=null,fee=10)=>invoke('prepare',[booking.ref,amount,fee,link]);
  const status=async link=>(await row(pg,'select status from booking_payment_links where id=$1',[link.link_id])).status;

  await deny(deposit(booking,staff[10]),'DEPOSIT_LINK_PERMISSION_REQUIRED');
  await deny(deposit(booking,staff[11]),'DEPOSIT_LINK_PERMISSION_REQUIRED');
  await deny(deposit({...booking,revision:'2000-01-01T00:00:00Z'}),'BOOKING_REVISION_CHANGED');
  await deny(deposit(booking,operator,3),'DEPOSIT_GUEST_COUNT_INVALID');
  await deny(deposit(await seed('QA-LINK-FULL',terms,'full-payment-only')),'DEPOSIT_LINK_NOT_ALLOWED');
  await deny(deposit(await seed('QA-LINK-NO-RATE',{})),'SAVED_DEPOSIT_RATE_REQUIRED');
  const percent=await seed('QA-LINK-PERCENT',{...terms,pricingProvenance:{}});
  assert.equal((await deposit(percent)).amount,150);
  assert.equal((await prepare(1200)).reason,'standard-deposit-only');
  await deny(prepare(1100,null,0),'PayFast transaction fee must be 10.00');
  const first=await balance();
  assert.equal(first.amount,1200);
  await deny(balance(),'ACTIVE_BALANCE_LINK_EXISTS');
  const selected=await deposit(booking);
  assert.equal(selected.amount,550);
  assert.equal(await status(first),'revoked');
  await deny(deposit(booking),'ACTIVE_DEPOSIT_LINK_EXISTS');
  for (const [amount,id] of [[1200,first.link_id],[551,selected.link_id]]) {
    assert.equal((await prepare(amount,id)).reason,'payment-link-not-valid');
  }
  const pending=await prepare(550,selected.link_id);
  assert.equal(pending.status,'ready');
  assert.equal(pending.provider_gross_amount,560);
  const totals=()=>row(pg,`select b.amount_paid::float8 paid,b.balance_outstanding::float8 due,b.payment_status state,
    (select count(*) from payments where booking_id=b.id) attempts from bookings b where id=$1`,[booking.id]);
  const initial={paid:0,due:1200,state:'pending_payment',attempts:1};
  assert.deepEqual(await totals(),initial);
  const credit=(attempt,amount,settled=false)=>invoke('confirm',[
    booking.ref,settled?'QA-confirm-2':'QA-confirm-1',amount,settled?'fully_paid':'deposit_paid',
    settled?'balance':'deposit',booking.notes,settled?1200:amount,settled?0:1200-amount,attempt.payment_id,
  ]);
  await deny(credit(pending,551),'PayFast checkout attempt does not match the payment confirmation');
  assert.deepEqual(await totals(),initial);
  for (const expected of ['processed','already_confirmed']) {
    const receipt=await credit(pending,550);
    assert.equal(receipt.status,expected);
    assert.ok(receipt.payment_id===pending.payment_id);
    assert.deepEqual(await totals(),{paid:550,due:650,state:'deposit_paid',attempts:1});
  }
  assert.equal(await status(selected),'used');
  assert.equal((await prepare(550,selected.link_id)).reason,'payment-link-not-valid');
  const current=await row(pg,'select booking_reference ref,updated_at::text revision from bookings where id=$1',[booking.id]);
  const capped=await deposit(current,operator,2);
  assert.equal(capped.amount,650);
  const remainder=await balance();
  assert.equal(remainder.amount,650);
  assert.equal(await status(capped),'revoked');
  const second=await prepare(650,remainder.link_id);
  assert.equal(second.provider_gross_amount,660);
  assert.equal((await credit(second,650,true)).status,'processed');
  assert.equal(await status(remainder),'used');
  assert.deepEqual(await totals(),{paid:1200,due:0,state:'fully_paid',attempts:2});
  assert.deepEqual(await row(pg,`select sum(amount)::float8 applied,sum(transaction_fee_amount)::float8 fee,
    sum(provider_gross_amount)::float8 gross from payments where booking_id=$1`,[booking.id]),
  {applied:1200,fee:20,gross:1220});
  await deny(balance(),'PAYMENT_LINK_NOT_ALLOWED');
  assert.equal((await prepare(550)).reason,'booking-not-payable');
  return {deniedDirectLinkCalls:8,linkSettlementLegs:2,duplicateConfirmations:1};
}
