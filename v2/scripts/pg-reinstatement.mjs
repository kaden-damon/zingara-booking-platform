// Release DDL only, in the disposable instance constructed by pg-release.mjs.
// No provider clients, deployment scripts, saved identities or connection strings.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {asRole} from './pg-dispatch.mjs';

const previewSQL='select public.preview_booking_reinstatement(p_booking_reference=>$1) result';
const restoreSQL=`select public.reinstate_released_booking_atomic(
  p_booking_reference=>$1,p_expected_updated_at=>$2,p_idempotency_key=>$3,
  p_actor_staff_profile_id=>$4,p_actor_auth_user_id=>$5,p_user_agent=>'offline-integration') result`;
const corporateSQL=`select public.reinstate_expired_corporate_booking_atomic(
  p_booking_reference=>$1,p_expected_updated_at=>$2,p_idempotency_key=>$3,
  p_actor_staff_profile_id=>$4,p_actor_auth_user_id=>$5,p_user_agent=>'offline-integration',
  p_ticket_code=>'QA-NEW-CORPORATE',p_ticket_url=>null) result`;
const retiredPaymentSQL=`select public.record_expired_corporate_payment_atomic(
  p_booking_reference=>$1,p_expected_updated_at=>$2,p_idempotency_key=>$3,
  p_actor_staff_profile_id=>$4,p_actor_auth_user_id=>$5,p_user_agent=>'offline-integration',
  p_reason=>'Fictional late EFT') result`;
const paymentSQL=`select public.record_manual_eft_payment_fee_aware_atomic(
  p_booking_reference=>$1,p_expected_updated_at=>$2,p_idempotency_key=>$3,
  p_actor_staff_profile_id=>$4,p_actor_auth_user_id=>$5,p_user_agent=>'offline-integration',
  p_received_on=>current_date,p_bank_reference=>'QA-CORPORATE-BANK',p_evidence_note=>'Fictional late EFT',
  p_confirmed=>true,p_amount_received=>1200,p_ticket_code=>'QA-EFT-NOT-ISSUED',p_ticket_url=>null) result`;

export async function verifyReinstatement(pg,base,helpers){
  const {one,seed,assignment,rejects,snapshot}=helpers;
  const show=await one(pg,`insert into shows(name,venue,date,time)
    values ('QA reinstatement','Cape Town',current_date+95,'19:00') returning id`);
  const fixture={...base,show:show.id};
  const actor=base.staff[10]; // ordinary bookings:manage, not operational amendment authority
  const service=(sql,args)=>asRole(pg,'service_role',async tx=>(await one(tx,sql,args)).result);
  const denied=async(sql,args)=>{
    for(const role of ['anon','authenticated'])
      await assert.rejects(asRole(pg,role,tx=>tx.query(sql,args)),{code:'42501'});
  };
  const preview=b=>service(previewSQL,[b.ref]);
  const args=(b,key,staff=actor)=>[b.ref,b.revision,key,staff.id,staff.auth];
  const revision=async b=>{
    const {revision}=await one(pg,'select updated_at::text revision from bookings where id=$1',[b.id]);
    b.revision=revision;
  };
  const money=b=>one(pg,`select b.payment_status::text state,b.total_amount total,
    b.amount_paid paid,b.balance_outstanding due,
    (select jsonb_agg(to_jsonb(p) order by p.id)::text from payments p where p.booking_id=b.id) receipts,
    (select count(*) from payment_refunds r where r.booking_id=b.id) refunds
    from bookings b where b.id=$1`,[b.id]);
  const tickets=async b=>(await one(pg,`select jsonb_agg(jsonb_build_array(
    id,ticket_code,qr_payload,issued_at,ticket_status) order by id)::text saved from tickets where booking_id=$1`,[b.id])).saved;
  const cancel=async b=>{
    const result=await service(`select cancel_managed_booking_atomic(
      p_booking_reference=>$1,p_expected_updated_at=>$2,p_action_origin=>'guest-self-service',
      p_reason=>'Fictional cancellation',p_policy=>'{"refundState":"manual-refund-required"}'::jsonb,
      p_request_id=>$3) result`,[b.ref,b.revision,randomUUID()]);
    assert.equal(result.idempotent,false);
    await revision(b);
  };
  async function replay(send){
    const saved=await snapshot(pg);
    assert.equal((await send()).idempotent,true);
    assert.ok(saved===await snapshot(pg),'Replay changed retained evidence');
  }
  const b=await seed(pg,fixture,'QA-REINSTATE-DEPOSIT','deposit');
  await assignment(pg,fixture,b);
  await pg.query(`insert into tickets(booking_id,ticket_code,qr_payload,ticket_status)
    values ($1,'QA-OTHER','QA-OTHER','valid'),($1,'QA-VOID','QA-VOID','void')`,[b.id]);
  const original=await money(b),identities=await tickets(b);
  const key=randomUUID();
  const request=()=>service(restoreSQL,args(b,key));
  await denied(previewSQL,[b.ref]);
  await denied(restoreSQL,args(b,key));
  await denied(corporateSQL,args(b,key));
  await denied(paymentSQL,args(b,key));
  await rejects(pg,request,'BOOKING_REINSTATEMENT_ALREADY_ACTIVE');
  const stale=args(b,key);
  await cancel(b);
  await rejects(pg,()=>service(restoreSQL,stale),'BOOKING_REVISION_CHANGED');
  await rejects(pg,()=>service(restoreSQL,args(b,'')),'BOOKING_REINSTATEMENT_INPUT_INVALID');
  for(const staff of [base.staff[11],{...actor,auth:base.staff[3].auth}])
    await rejects(pg,()=>service(restoreSQL,args(b,key,staff)),'BOOKING_REINSTATEMENT_PERMISSION_REQUIRED');
  await pg.query('update staff_profiles set active=false where id=$1',[actor.id]);
  await rejects(pg,request,'BOOKING_REINSTATEMENT_PERMISSION_REQUIRED');
  await pg.query("update staff_profiles set active=true,venue_scope='{johannesburg}' where id=$1",[actor.id]);
  await rejects(pg,request,'SHOW_OUTSIDE_STAFF_SCOPE');
  await pg.query("update staff_profiles set venue_scope='{cape-town}' where id=$1",[actor.id]);
  const snapshotBefore=await snapshot(pg);
  const ready=await preview(b);
  assert.ok(snapshotBefore===await snapshot(pg),'Preview wrote to the database');
  assert.deepEqual([ready.code,ready.reinstatement_type,ready.payment_satisfied,ready.floor_assignment_required,
    ready.existing_ticket_count,ready.amount_paid,ready.balance_outstanding],['READY','released_booking',true,true,3,1100,100]);
  assert.equal(ready.allocations.length,1);
  const allocation=ready.allocations[0];
  assert.deepEqual([allocation.zone_id,allocation.pax,allocation.deficit],['golden-circle',2,0]);

  // A different confirmed party consumes all remaining inventory after preview.
  const fill=await seed(pg,fixture,'QA-CAPACITY','complimentary');
  await pg.query('update bookings set guest_count=$1 where id=$2',[allocation.available_before,fill.id]);
  const blocked=await preview(b);
  assert.equal(blocked.code,'CAPACITY_BLOCKED');
  assert.equal(blocked.allocations[0].deficit,2);
  const ceiling=allocation.effective_capacity;
  await rejects(pg,request,'BOOKING_REINSTATEMENT_CAPACITY_EXCEEDED|golden-circle|2|'+ceiling+'|'+ceiling+'|2');
  await pg.query("update bookings set booking_status='cancelled' where id=$1",[fill.id]);

  const restored=await request();
  assert.deepEqual([restored.status,restored.idempotent,restored.booking_status,restored.payment_status,
    restored.existing_tickets_reactivated,restored.floor_assignment_required],['processed',false,'confirmed','deposit_paid',2,true]);
  assert.ok(identities===await tickets(b),'Reinstatement replaced or altered ticket identities');
  assert.ok(JSON.stringify(original)===JSON.stringify(await money(b)),'Receipts or totals changed');
  const check=await one(pg,`select b.table_id is null unassigned,
    not exists(select 1 from show_tables t where t.booking_id=b.id) released,
    (select status from booking_payment_links where booking_id=b.id) link,
    (select count(*) from audit_events where entity_id=b.id::text and action='booking.reinstated'
      and request_id=$2 and actor_auth_user_id=$3 and actor_staff_profile_id=$4
      and before_values->>'booking_status'='cancelled' and after_values->>'booking_status'='confirmed') audits,
    (select count(*) from booking_lifecycle_events where booking_id=b.id and changed_by=$3
      and from_status='cancelled' and to_status='confirmed') lifecycle from bookings b where b.id=$1`,
    [b.id,key,actor.auth,actor.id]);
  assert.deepEqual(check,{unassigned:true,released:true,link:'revoked',audits:1,lifecycle:1});
  await replay(request);
  await revision(b);
  await rejects(pg,()=>service(restoreSQL,args(b,randomUUID())),'BOOKING_REINSTATEMENT_ALREADY_ACTIVE');

  // Test unpaid/non-qualifying cancellation, refund and missing audit evidence
  // separately. Archive and cancellation are not themselves payment evidence.
  const paid=await seed(pg,fixture,'QA-REINSTATE-PAID');
  const before=await money(paid);
  const pass=await tickets(paid);
  await cancel(paid);
  const paidArgs=args(paid,randomUUID());
  const paidResult=await service(restoreSQL,paidArgs);
  assert.deepEqual([paidResult.payment_status,paidResult.existing_tickets_reactivated],['fully_paid',1]);
  assert.ok(JSON.stringify(before)===JSON.stringify(await money(paid))&&pass===await tickets(paid));
  await replay(()=>service(restoreSQL,paidArgs));
  await revision(paid);
  await cancel(paid);
  await pg.query(`insert into payment_refunds(booking_id,payment_id,booking_reference,provider_payment_id,
    refund_amount,refund_status,completed_at,refund_reason)
    select booking_id,id,$1,provider_transaction_id,amount,'accepted',now(),'QA completed refund'
    from payments where booking_id=$2`,[paid.ref,paid.id]);
  assert.equal((await preview(paid)).code,'NOT_ELIGIBLE');
  await rejects(pg,()=>service(restoreSQL,args(paid,randomUUID())),'BOOKING_REINSTATEMENT_NOT_ELIGIBLE');
  const orphan=await seed(pg,fixture,'QA-REINSTATE-ORPHAN');
  await pg.query("update bookings set booking_status='cancelled' where id=$1",[orphan.id]);
  await revision(orphan);
  assert.equal((await preview(orphan)).code,'NOT_ELIGIBLE');
  await rejects(pg,()=>service(restoreSQL,args(orphan,randomUUID())),'BOOKING_REINSTATEMENT_NOT_ELIGIBLE');
  const missing=await seed(pg,fixture,'QA-REINSTATE-MISSING');
  await cancel(missing);
  await pg.query("update payments set payment_status='cancelled' where booking_id=$1",[missing.id]);
  assert.equal((await preview(missing)).code,'PAYMENT_REQUIRED');
  await rejects(pg,()=>service(restoreSQL,args(missing,randomUUID())),'BOOKING_REINSTATEMENT_PAYMENT_REQUIRED');

  // Expiry of a genuine empty hold and the separate failed checkout archive.
  for(const expired of [false,true]){
    const hold=await seed(pg,fixture,expired?'QA-EXPIRY':'QA-FAILURE','unpaid');
    await pg.query("update bookings set public_checkout_expires_at=now()-interval '1 minute' where id=$1",[hold.id]);
    const release=await service('select expire_public_booking_hold($1,$2) result',
      [hold.id,expired?'expired':'validated-payfast-failure']);
    assert.equal(release.expired,true);
    await revision(hold);
    const outcome=await preview(hold);
    const command=()=>service(restoreSQL,args(hold,key));
    if(!expired){
      assert.equal(outcome.code,'NOT_ELIGIBLE');
      await rejects(pg,command,'BOOKING_REINSTATEMENT_NOT_ELIGIBLE');
      continue;
    }
    assert.deepEqual([outcome.reinstatement_type,outcome.code,outcome.payment_satisfied],['public_checkout_expiry','READY',false]);
    const reinstated=await command();
    assert.deepEqual([reinstated.booking_status,reinstated.unpaid_public_checkout_override,
      reinstated.existing_tickets_reactivated],['confirmed',true,0]);
    await replay(command);
    assert.deepEqual(await money(hold),{state:'pending_payment',total:'1200.00',paid:'0.00',due:'1200.00',receipts:null,refunds:0});
    assert.equal(await tickets(hold),null);
  }

  // A historical Corporate expiry record is pre-existing test evidence. Never
  // invoke an automatic-expiry job. Record a late EFT separately from restoring.
  const corporate=await seed(pg,fixture,'QA-CORPORATE-EXPIRY','corporate-expiry');
  await pg.query("update bookings set corporate_payment_expired_at=now(),booking_status='cancelled' where id=$1",[corporate.id]);
  await pg.query(`insert into audit_events(action,entity_id,entity_type,entity_reference,outcome,source_area)
    values ('corporate.payment_deadline.expired',$1,'booking',$2,'success','QA historical fixture')`,[corporate.id,corporate.ref]);
  await revision(corporate);
  const unpaid=await preview(corporate);
  assert.deepEqual([unpaid.code,unpaid.reinstatement_type],['PAYMENT_REQUIRED','corporate_expiry']);
  await rejects(pg,()=>service(corporateSQL,args(corporate,key)),'CORPORATE_REINSTATEMENT_PAYMENT_REQUIRED');
  await assert.rejects(service(retiredPaymentSQL,args(corporate,key)),{code:'42501'});
  await rejects(pg,()=>service(paymentSQL,args(corporate,key)),'MANUAL_EFT_PERMISSION_REQUIRED');
  const eft=args(corporate,randomUUID(),base.staff[11]);
  const recorded=await service(paymentSQL,eft);
  assert.deepEqual([recorded.booking_status,recorded.payment_status,recorded.tickets_updated],['cancelled','fully_paid',0]);
  assert.equal(await tickets(corporate),null);
  await replay(()=>service(paymentSQL,eft));
  const paidCorporate=await money(corporate);
  await revision(corporate);
  assert.equal((await preview(corporate)).code,'READY');
  const reactivation=args(corporate,randomUUID());
  const result=await service(corporateSQL,reactivation);
  assert.deepEqual([result.booking_status,result.tickets_updated,result.floor_assignment_required],['confirmed',1,true]);
  await replay(()=>service(corporateSQL,reactivation));
  assert.ok(JSON.stringify(paidCorporate)===JSON.stringify(await money(corporate)));
  const status=await one(pg,`select t.ticket_status::text ticket,l.status link from tickets t
    join booking_payment_links l on l.booking_id=t.booking_id where t.booking_id=$1`,[corporate.id]);
  assert.deepEqual(status,{ticket:'valid',link:'revoked'});
  return {releasedPaidReinstatements:2,unpaidHoldOverrides:1,corporateLateEfts:1,
    corporateReinstatements:1,reinstatementOrEftReplays:5,capacityRaceRejected:1};
}
