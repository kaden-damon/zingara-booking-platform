// Rollback-only comparison against pg-release's disposable admin fixture.
// No standalone entry point, deployment, provider client, URL or database input.
// The original route's fresh identity, password, provider verification, agreement
// and activation checks remain mandatory upstream of the service-only RPC.
import assert from 'node:assert/strict';
import {require as load} from 'tsx/cjs/api';
import {assertFixture} from './pg-release.mjs';
import {mappedCreditPayment} from './pg-credit-candidate.mjs';

const {approvedRefundStaffProfileIds}=load('../../src/lib/refundAuthorization.ts',import.meta.url);
const {adminRoleLabels}=load('../../src/lib/zingaraAccess.ts',import.meta.url);
const ids=Object.values(approvedRefundStaffProfileIds);
assert.equal(new Set(ids).size,5);
assert.ok(ids.every(id=>/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)));
assert.equal(adminRoleLabels['super-admin'],'Super Admin');

// Generate in memory from the same loaded routine. Refuse a changed anchor,
// retain its signature, security attributes, access controls and other logic.
export function replaceOnce(source,oldText,newText){
  assert.equal(source.split(oldText).length,2,'Expected one release SQL anchor');
  return source.replace(oldText,()=>newText);
}
export function candidate(source,fixFloor){
  let ddl=replaceOnce(source,'v_booking.id,\n    p_actor_staff_profile_id,\n    v_booking.booking_status,',
    'v_booking.id,\n    p_actor_auth_user_id,\n    v_booking.booking_status,');
  ddl=replaceOnce(ddl,'begin\n  select *\n    into v_refund',`begin
  -- Re-read the exact active profile and its authenticated user while locked.
  -- The caller's labels and scope must never be used as authority or attribution.
  select staff.full_name, role.name, staff.venue_scope
    into p_actor_name,p_actor_role,p_actor_location_scope
    from public.staff_profiles staff
    join public.roles role on role.id=staff.role_id
    join auth.users account on account.id=staff.user_id
   where staff.id=p_actor_staff_profile_id and account.id=p_actor_auth_user_id
     and staff.active and lower(trim(role.name))='super admin'
     and staff.id in (${ids.map(id=>"'"+id+"'::uuid").join(',')})
   for share of staff,role,account;
  if not found then raise exception 'REFUND_AUTHORITY_REQUIRED'; end if;

  select *
    into v_refund`);
  ddl=replaceOnce(ddl,"if v_refund.refund_status = 'accepted' then",`if not exists (
    select 1 from public.bookings booking join public.shows performance on performance.id=booking.show_id
     where booking.id=v_refund.booking_id
       and ('all'=any(p_actor_location_scope) or
         replace(lower(trim(performance.venue)),' ','-')=any(p_actor_location_scope))
  ) then raise exception 'SHOW_OUTSIDE_STAFF_SCOPE'; end if;

  if v_refund.refund_status = 'accepted' then`);
  ddl=replaceOnce(ddl,'or v_refund.refund_amount <= 0 then',`or v_refund.refund_amount <= 0
     or v_refund.booking_reference is distinct from v_booking.booking_reference
     or v_refund.provider is distinct from 'payfast' or v_payment.method is distinct from 'payfast'
     or v_payment.payment_status not in ('deposit_paid','fully_paid')
     or v_booking.payment_status not in ('deposit_paid','fully_paid')
     or v_payment.amount <= 0 or v_payment.amount is distinct from v_booking.amount_paid
     or v_refund.refund_amount is distinct from coalesce(v_payment.provider_gross_amount,v_payment.amount)
     or v_refund.refund_amount <> v_payment.amount + coalesce(v_payment.transaction_fee_amount,0)
     or exists (select 1 from public.payments other where other.booking_id=v_booking.id
       and other.id<>v_payment.id and other.payment_status in ('deposit_paid','fully_paid')) then`);
  if(fixFloor){
    ddl=replaceOnce(ddl,'set balance_outstanding = 0,','set table_id = null, balance_outstanding = 0,');
    ddl=replaceOnce(ddl,"'amount', v_payment.amount,","'amount', v_payment.amount, 'table_id', v_booking.table_id,");
    ddl=replaceOnce(ddl,"'amount', v_refund.refund_amount,","'amount', v_refund.refund_amount, 'table_id', null,");
    ddl=replaceOnce(ddl,"'booking_status', 'refund_amount']","'booking_status', 'refund_amount', 'table_id']");
  }
  return ddl;
}

const routine=`select pg_get_functiondef(oid) body,proacl::text grants,prosecdef definer,proconfig config
  from pg_proc where pronamespace='public'::regnamespace and proname='reconcile_payfast_refund_atomic'`;

// Read-only projection at the old consumer boundary. Keep the real fields
// distinct; a processing timestamp is never proof of settlement.
const projection=`select ${mappedCreditPayment} from public.payments where booking_id=$1`;

export async function verifyRefundCandidate(pg,{sql,args,booking,other,one,snapshot,checkCredits}){
  assertFixture(pg);
  const original=await one(pg,routine);
  const before=await snapshot(pg);
  const [refund,profile,user,request]=args;
  const roles=async()=>JSON.stringify((await pg.query(`select id,role_id,active,venue_scope from staff_profiles
    where id in ($1,$2) order by id`,[profile,other.id])).rows);
  const originalRoles=await roles();
  const source=await one(pg,`select id,amount,method,payment_status,provider_transaction_id,
    processed_at,created_at,transaction_fee_amount fee,provider_gross_amount gross
    from payments where booking_id=$1`,[booking.id]);
  const mapped=await one(pg,projection,[booking.id]);
  assert.ok(mapped.id===source.id&&mapped.transaction_id===source.provider_transaction_id);
  assert.deepEqual([mapped.amount,mapped.payment_method,mapped.payment_status,mapped.paid_at,mapped.created_at],
    [source.amount,source.method,source.payment_status,source.processed_at,source.created_at]);
  let credits;
  await pg.transaction(async tx=>{
    const actorDenied='REFUND_AUTHORITY_REQUIRED';
    async function invoke(role,params=args){
      assert.ok(['service_role','authenticated','anon'].includes(role));
      await tx.exec('set local role '+role);
      const value=await one(tx,sql,params);
      await tx.exec('set constraints all immediate; reset role');
      return value.result;
    }
    async function denied(code,params=args,role='service_role'){
      const prior=await snapshot(tx);
      await tx.exec('savepoint refund_check');
      let error;
      try{await invoke(role,params)}catch(e){error=e}
      await tx.exec('rollback to savepoint refund_check; release savepoint refund_check');
      assert.ok(code==='42501'?error?.code===code:error?.code==='P0001'&&error.message===code,
        'Expected refund guard '+code);
      assert.ok(prior===await snapshot(tx),'Rejected refund changed evidence');
    }
    await tx.exec(candidate(original.body,false));
    const role=await one(tx,`select r.id from roles r join staff_profiles s on s.role_id=r.id
      where r.name='Super Admin' and s.id=$1 and s.user_id=$2 and s.active`,[profile,user]);
    // Fixture role changes affect only these synthetic accounts and are undone
    // with the function changes. A named reconciler alone has no refund right.
    await tx.query('update staff_profiles set role_id=(select role_id from staff_profiles where id=$2) where id=$1',
      [profile,other.id]);
    await denied(actorDenied);
    await tx.query('update staff_profiles set role_id=$1 where id in ($2,$3)',[role.id,profile,other.id]);
    await denied(actorDenied,[refund,other.id,other.auth,request]);
    await denied(actorDenied,[refund,profile,other.auth,request]);
    await denied(actorDenied,[refund,profile,null,request]);
    await tx.query('update staff_profiles set active=false where id=$1',[profile]);
    await denied(actorDenied);
    await tx.query("update staff_profiles set active=true,venue_scope='{johannesburg}' where id=$1",[profile]);
    await denied('SHOW_OUTSIDE_STAFF_SCOPE');
    await tx.query("update staff_profiles set venue_scope='{cape-town}' where id=$1",[profile]);

    // A profile-only fix still releases the table with a stale booking pointer.
    // Force the deferred integrity check before testing the complete correction.
    await denied('TABLE_ASSIGNMENT_INTEGRITY_VIOLATION|stale-booking-pointer|unknown');
    await tx.exec(candidate(original.body,true));
    const patched=await one(tx,routine);
    assert.ok(patched.grants===original.grants&&patched.definer&&patched.body!==original.body);
    assert.deepEqual(patched.config,original.config);
    for(const client of ['anon','authenticated'])await denied('42501',args,client);
    await tx.query('update payment_refunds set refund_amount=1200 where id=$1',[refund]);
    await denied('REFUND_RELATIONSHIP_INVALID');
    await tx.query('update payment_refunds set refund_amount=1210 where id=$1',[refund]);
    await tx.exec('savepoint second_leg');
    await tx.query(`insert into payments(booking_id,payment_status,payment_type,amount,provider_transaction_id,
      provider_gross_amount,transaction_fee_amount,method) values($1,'fully_paid','balance',10,'QA-extra-leg',20,10,'payfast')`,
      [booking.id]);
    await denied('REFUND_RELATIONSHIP_INVALID');
    await tx.exec('rollback to savepoint second_leg; release savepoint second_leg');
    const pass=await one(tx,'select id,ticket_code,qr_payload from tickets where booking_id=$1',[booking.id]);
    const table=await one(tx,'select table_id from bookings where id=$1',[booking.id]);
    assert.ok(table.table_id);
    const result=await invoke('service_role');
    assert.equal(result.status,'reconciled');
    assert.ok(result.ticket_ids.length===1&&result.ticket_ids[0]===pass.id);
    const evidence=await one(tx,`select b.booking_status booking,b.payment_status payment,b.amount_paid paid,
      b.balance_outstanding due,b.table_id is null unassigned,t.ticket_status ticket,
      t.ticket_code=$2 and t.qr_payload=$3 same_ticket,p.payment_type,p.payment_status receipt,
      p.amount,p.transaction_fee_amount fee,p.provider_gross_amount gross,p.provider_transaction_id=$4 same_provider,
      r.refund_amount refunded,r.refund_status outcome,r.completed_at is not null completed,
      (select count(*) from show_tables s where s.booking_id=b.id) claims,
      (select status from show_tables s where s.id=$8) released,
      (select count(*) from booking_lifecycle_events l where l.booking_id=b.id and l.to_status='refunded'
        and l.changed_by=$5) lifecycle,
      (select count(*) from audit_events e where e.entity_id=b.id::text and e.request_id=$6
        and e.action='booking.refund' and e.actor_staff_profile_id=$7 and e.actor_auth_user_id=$5
        and e.actor_role='Super Admin' and e.actor_name='Fixture Accounts'
        and (e.before_values->>'table_id')::uuid=$8 and e.after_values->'table_id'='null'::jsonb
        and 'table_id'=any(e.changed_fields)
        and (e.before_values->>'amount')::numeric=1200 and (e.after_values->>'amount')::numeric=1210) audits
      from bookings b join payments p on p.booking_id=b.id join tickets t on t.booking_id=b.id
      join payment_refunds r on r.payment_id=p.id where b.id=$1`,
      [booking.id,pass.ticket_code,pass.qr_payload,source.provider_transaction_id,user,request,profile,table.table_id]);
    assert.deepEqual(evidence,{booking:'refunded',payment:'refunded',paid:'1200.00',due:'0.00',unassigned:true,
      ticket:'refunded',same_ticket:true,payment_type:'refund',receipt:'refunded',amount:'1200.00',
      fee:'10.00',gross:'1210.00',same_provider:true,refunded:'1210.00',outcome:'accepted',completed:true,
      claims:0,released:'available',lifecycle:1,audits:1});
    const committed=await snapshot(tx);
    const link=await one(tx,'select id from booking_payment_links where booking_id=$1',[booking.id]);
    await tx.exec('set local role service_role');
    const attempt=await one(tx,'select public.prepare_payfast_checkout_attempt_with_policy($1,1200,10,$2) result',
      [booking.ref,link.id]);
    await tx.exec('reset role');
    assert.deepEqual(attempt.result,{status:'blocked',reason:'booking-not-payable',booking_status:'refunded',payment_status:'refunded'});
    assert.equal((await invoke('service_role')).status,'already_reconciled');
    assert.ok(committed===await snapshot(tx),'Duplicate refund changed retained evidence');
    await denied(actorDenied,[refund,profile,other.auth,request]);
    credits=await checkCredits(tx);
    assert.ok(committed===await snapshot(tx),'Credit comparison changed the accepted refund fixture');
    await tx.rollback();
  });
  assert.ok(before===await snapshot(pg),'Rollback-only test leaked accounting changes');
  assert.ok(originalRoles===await roles(),'Rollback-only test leaked authority changes');
  assert.ok(JSON.stringify(await one(pg,routine))===JSON.stringify(original),'Release routine was not restored');
  return {refundFloorMismatch:'stale-booking-pointer',candidateRefunds:1,candidateReplays:1,
    candidateRolledBack:true,creditPaymentFieldsMapped:3,...credits};
}
