-- Opt in only new public Standard rows. Existing agreements/attempts are intact.
create or replace function public.protect_standard_payment_evidence()
returns trigger language plpgsql security definer set search_path=public as $$
declare prior jsonb:='{}'; revised jsonb:='{}'; original jsonb; invalid_revised boolean:=false;
begin
  begin
    if new.notes like '__zingara_booking_meta__:%' then revised:=substring(new.notes from 26)::jsonb;end if;
  exception when invalid_text_representation then revised:='{}';invalid_revised:=true;end;
  begin
    if tg_op='UPDATE' and old.notes like '__zingara_booking_meta__:%' then prior:=substring(old.notes from 26)::jsonb;end if;
  exception when invalid_text_representation then prior:='{}';end;
  if (prior ? 'publicPaymentPolicy' or prior ? 'gratuityAcceptance') and
    (invalid_revised or new.notes is null or new.notes not like '__zingara_booking_meta__:%') then
    raise exception 'BOOKING_METADATA_INVALID';end if;
  original:=revised;
  if tg_op='INSERT' then
    revised:=revised-'gratuityAcceptance'-'publicPaymentPolicy';
    if original->>'publicPaymentPolicy'='deposit-only-v1'
      and new.booking_origin='customer_public' and new.booking_source='online'
      and new.corporate_request_id is null and new.payment_status::text<>'comp_vip'
      and new.payment_policy_snapshot is distinct from 'full-payment-only' then
      if revised->>'paymentOption' is distinct from 'deposit' then raise exception 'STANDARD_DEPOSIT_ONLY';end if;
      revised:=revised||jsonb_build_object('publicPaymentPolicy','deposit-only-v1');
    end if;
  else
    if prior ? 'publicPaymentPolicy' then revised:=jsonb_set(revised,'{publicPaymentPolicy}',prior->'publicPaymentPolicy');
    else revised:=revised-'publicPaymentPolicy';end if;
    if current_setting('zingara.operational_component_edit',true) is distinct from new.id::text then
      if prior ? 'gratuityAcceptance' then revised:=jsonb_set(revised,'{gratuityAcceptance}',prior->'gratuityAcceptance');
      else revised:=revised-'gratuityAcceptance';end if;
    end if;
  end if;
  if revised is distinct from original then new.notes:='__zingara_booking_meta__:'||revised::text;end if;
  return new;
end $$;
revoke all on function public.protect_standard_payment_evidence() from public,anon,authenticated;
create trigger protect_standard_payment_evidence before insert or update of notes on public.bookings
  for each row execute function public.protect_standard_payment_evidence();

do $migration$
declare d text; original text;
begin
  d:=pg_get_functiondef('public.prepare_payfast_checkout_attempt_v2(text,numeric,numeric)'::regprocedure);
  if md5(d)<>'93f2a3fe8ed2a1f067de915f84e84b2a' then raise exception 'CHECKOUT_FUNCTION_CHANGED';end if;
  d:=replace(d,'public.prepare_payfast_checkout_attempt_v2(p_booking_reference text, p_amount numeric, p_transaction_fee numeric)',
    'public.prepare_payfast_checkout_attempt_with_policy(p_booking_reference text, p_amount numeric, p_transaction_fee numeric, p_payment_link_id uuid)');
  d:=replace(d,'  v_gross numeric(10,2);','  v_gross numeric(10,2); m jsonb; deposit_due numeric; staff_link boolean;');
  original:=d;
  d:=replace(d,'  v_payment_type := case',$guard$
  m:='{}';
  if v_booking.notes like '__zingara_booking_meta__:%' then
    begin m:=substring(v_booking.notes from 26)::jsonb;exception when invalid_text_representation then m:='{}';end;
  end if;
  if m->>'publicPaymentPolicy'='deposit-only-v1' and v_booking.booking_origin='customer_public'
    and v_booking.booking_source='online' and v_booking.corporate_request_id is null
    and v_booking.payment_policy_snapshot is distinct from 'full-payment-only' then
    staff_link:=false;
    if p_payment_link_id is not null then
      select exists(select 1 from public.booking_payment_links l where l.id=p_payment_link_id
        and l.booking_id=v_booking.id and l.booking_reference=v_booking.booking_reference
        and l.created_by is not null and l.status='active' and l.expires_at>v_now
        and (l.metadata->>'checkoutAmount')::numeric=v_applied
        and (l.metadata->>'amountPaidSnapshot')::numeric=v_booking.amount_paid
        and (l.metadata->>'totalAmountSnapshot')::numeric=v_booking.total_amount) into staff_link;
      if not staff_link then return jsonb_build_object('status','blocked','reason','payment-link-not-valid');end if;
    end if;
    deposit_due:=greatest(least(v_booking.total_amount,550*v_booking.guest_count)-v_booking.amount_paid,0);
    if not staff_link and (deposit_due<=0 or v_applied<>round(deposit_due,2)) then
      return jsonb_build_object('status','blocked','reason','standard-deposit-only','amount_due',deposit_due);
    end if;
  end if;
  v_payment_type := case$guard$);
  if d=original then raise exception 'CHECKOUT_POLICY_INSERTION_MISSING';end if;
  execute d;
end $migration$;

create or replace function public.prepare_payfast_checkout_attempt_v2(
  p_booking_reference text,p_amount numeric,p_transaction_fee numeric
) returns jsonb language plpgsql security definer set search_path=public as $$
begin
  return public.prepare_payfast_checkout_attempt_with_policy(p_booking_reference,p_amount,p_transaction_fee,null);
end $$;
revoke all on function public.prepare_payfast_checkout_attempt_with_policy(text,numeric,numeric,uuid) from public,anon,authenticated;
grant execute on function public.prepare_payfast_checkout_attempt_with_policy(text,numeric,numeric,uuid) to service_role;
revoke all on function public.prepare_payfast_checkout_attempt_v2(text,numeric,numeric) from public,anon,authenticated;
grant execute on function public.prepare_payfast_checkout_attempt_v2(text,numeric,numeric) to service_role;

-- Extend the existing component editor/Timeline; acceptance imposes no charge.
do $migration$
declare d text; original text;
begin
  d:=pg_get_functiondef('public.reconcile_booking_financials_and_links_atomic(text,timestamptz,numeric,numeric,text,uuid,uuid,text,text,jsonb)'::regprocedure);
  if md5(d)<>'211f58c7074306c0fafd3add31465102' then raise exception 'FINANCIAL_EDITOR_CHANGED';end if;
  d:=replace(d,'  preserved_basis jsonb;','  preserved_basis jsonb; guest_acceptance boolean;');
  original:=d;
  d:=replace(d,'  if jsonb_typeof(p_operational_components) is distinct from ''object'' then',$guard$
  if p_operational_components ? '_guestGratuityAccepted' then
    if jsonb_typeof(p_operational_components->'_guestGratuityAccepted') is distinct from 'boolean'
      or b.booking_origin not in('customer_public','admin_staff') or b.booking_source not in('online','admin')
      or b.corporate_request_id is not null or b.payment_status::text='comp_vip' then
      raise exception 'GRATUITY_ACCEPTANCE_INVALID';end if;
    guest_acceptance:=(p_operational_components->>'_guestGratuityAccepted')::boolean;
    p_operational_components:=p_operational_components-'_guestGratuityAccepted';
  end if;
  if jsonb_typeof(p_operational_components) is distinct from 'object' then$guard$);
  if d=original then raise exception 'CONSENT_VALIDATION_INSERTION_MISSING';end if;
  original:=d;
  d:=replace(d,$needle$  if c.id is not null then
    m:=jsonb_set(m,'{operationalFinancialAgreement,buyoutComposition}'$needle$,$guard$
  if guest_acceptance is not null then
    m:=jsonb_set(m,'{gratuityAcceptance}',jsonb_build_object('accepted',guest_acceptance,
      'showGratuityAmount',(p_operational_components->>'gratuityAmount')::numeric,'totalAmount',p_total_amount,
      'recordedAt',now_at,'staffProfileId',p_actor_staff_profile_id));
  end if;
  if c.id is not null then
    m:=jsonb_set(m,'{operationalFinancialAgreement,buyoutComposition}'$guard$);
  if d=original then raise exception 'CONSENT_METADATA_INSERTION_MISSING';end if;
  d:=replace(d,'''addons'',old_m->''addons'',''addons_total'',old_addon_total',
    '''gratuityAcceptance'',old_m->''gratuityAcceptance'',''addons'',old_m->''addons'',''addons_total'',old_addon_total');
  d:=replace(d,'''addons'',m->''addons'',''addons_total'',coalesce(addon_total,b.addons_total)',
    '''gratuityAcceptance'',m->''gratuityAcceptance'',''addons'',m->''addons'',''addons_total'',coalesce(addon_total,b.addons_total)');
  execute d;
end $migration$;
