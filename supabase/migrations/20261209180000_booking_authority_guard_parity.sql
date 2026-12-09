-- Preserve ACLs and all financial evidence; fail closed on an unexpected installed definition.
do $patch$
declare definition text;
begin
  select pg_get_functiondef('public.record_manual_eft_payment_atomic(text,timestamp with time zone,numeric,date,text,text,boolean,text,text,text,uuid,uuid,text)'::regprocedure) into definition;
  if md5(definition) <> 'd5964bb82d89941c4005f7d5dbcf1f89' then raise exception 'Unexpected installed definition: record_manual_eft_payment_atomic'; end if;
  definition:=replace(definition,$old$permission.key = 'bookings:reconcile';$old$,$new$(permission.key = 'bookings:reconcile' or (permission.key='bookings:manage' and public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id)));$new$);
  execute definition;
end $patch$;

do $patch$
declare definition text;
begin
  select pg_get_functiondef('public.reconcile_unpaid_native_guest_reduction_atomic(text,timestamp with time zone,integer,text,uuid,uuid,text,text)'::regprocedure) into definition;
  if md5(definition) <> '190fadc7a40336d50adbeb9f8ba76434' then raise exception 'Unexpected installed definition: reconcile_unpaid_native_guest_reduction_atomic'; end if;
  definition:=replace(definition,$old$permission.key = 'bookings:reconcile';$old$,$new$(permission.key = 'bookings:reconcile' or (permission.key='bookings:manage' and public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id)));$new$);
  execute definition;
end $patch$;

do $patch$
declare definition text;
begin
  select pg_get_functiondef('public.reconcile_booking_financials_atomic(text,timestamp with time zone,numeric,numeric,text,uuid,uuid,text,text)'::regprocedure) into definition;
  if md5(definition) <> '82575d8c713627d23f739da5b0f1cf15' then raise exception 'Unexpected installed definition: reconcile_booking_financials_atomic'; end if;
  definition:=replace(definition,$old$v_new_subtotal := round(
    v_booking.subtotal_amount + (p_total_amount - v_booking.total_amount),
    2
  );$old$,$new$v_new_subtotal := case when current_setting('zingara.operational_component_edit',true)=v_booking.id::text
    and nullif(current_setting('zingara.operational_component_subtotal',true),'') is not null
    then round(current_setting('zingara.operational_component_subtotal',true)::numeric,2)
    else round(v_booking.subtotal_amount+(p_total_amount-v_booking.total_amount),2) end;$new$);
  execute definition;
end $patch$;

do $patch$
declare definition text;
begin
  select pg_get_functiondef('public.reconcile_booking_financials_and_links_atomic(text,timestamp with time zone,numeric,numeric,text,uuid,uuid,text,text,jsonb)'::regprocedure) into definition;
  if md5(definition) <> '0b86710d2fd193e87f51b0964e70c4ca' then raise exception 'Unexpected installed definition: reconcile_booking_financials_and_links_atomic'; end if;
  definition:=replace(definition,$old$    b.addons_total:=addon_total;$old$,$new$    preserved_basis:=public.booking_guest_reduction_basis(b.id,p_actor_staff_profile_id,p_actor_auth_user_id);
    if (preserved_basis->>'blockedReason' is not null
        and preserved_basis->>'contractComponentsKnown' is distinct from 'true'
        and preserved_basis->>'blockedReason' is distinct from 'Mixed seating prices require authorised Accounts review.'
        and not(b.payment_status::text='comp_vip' and b.total_amount=0 and b.amount_paid=0)) or
      round((p_operational_components->>'otherAmount')::numeric+(p_operational_components->>'barTabAmount')::numeric,2)
        is distinct from round((preserved_basis->>'otherAmount')::numeric+(preserved_basis->>'barTabAmount')::numeric+addon_total-old_addon_total,2)
      then raise exception 'ADDON_FINANCIAL_DELTA_MISMATCH'; end if;
    b.addons_total:=addon_total;$new$);
  definition:=replace(definition,$old$and not coalesce((p_operational_components->'_agreedFinancialEdit'='true'::jsonb$old$,$new$and addon_meta is null
      and not coalesce((p_operational_components->'_agreedFinancialEdit'='true'::jsonb$new$);
  definition:=replace(definition,$old$  perform set_config('zingara.operational_component_edit',b.id::text,true);$old$,$new$  perform set_config('zingara.operational_component_edit',b.id::text,true);
  perform set_config('zingara.operational_component_subtotal',case when p_operational_components is null then ''
    else (p_total_amount+(p_operational_components->>'discountAmount')::numeric-(p_operational_components->>'gratuityAmount')::numeric)::text end,true);$new$);
  definition:=replace(definition,$old$perform set_config('zingara.operational_component_edit','',true);$old$,$new$perform set_config('zingara.operational_component_edit','',true);
  perform set_config('zingara.operational_component_subtotal','',true);$new$);
  execute definition;
end $patch$;

do $patch$
declare definition text;
begin
  select pg_get_functiondef('public.booking_guest_reduction_basis(uuid)'::regprocedure) into definition;
  if md5(definition) <> 'dc8303ccab9511d746b10654d0ba7658' then raise exception 'Unexpected installed definition: booking_guest_reduction_basis'; end if;
  definition:=replace(definition,$old$b.amount_paid > b.total_amount$old$,$new$(b.amount_paid > b.total_amount and not(op and m ? 'operationalFinancialAgreement'))$new$);
  definition:=replace(definition,$old$b.balance_outstanding is distinct from b.total_amount-b.amount_paid$old$,$new$b.balance_outstanding is distinct from greatest(b.total_amount-b.amount_paid,0)$new$);
  definition:=replace(definition,$old$b.payment_status::text='fully_paid' and b.amount_paid<>b.total_amount$old$,$new$b.payment_status::text='fully_paid' and b.amount_paid<b.total_amount$new$);
  definition:=replace(definition,$old$'barTabAmount',bar,'otherAmount',other,$old$,$new$'barTabAmount',bar,'otherAmount',other,'barGratuityAmount',coalesce((m#>>'{valueAllocation,barGratuityAmount}')::numeric,(m#>>'{operationalFinancialAgreement,barGratuityAmount}')::numeric,e.bar_gratuity_amount,0),$new$);
  execute definition;
end $patch$;

do $patch$
declare definition text;
begin
  select pg_get_functiondef('public.reconcile_booking_guest_count_financials_atomic(text,timestamp with time zone,integer,text,uuid,uuid,text,text)'::regprocedure) into definition;
  if md5(definition) <> '90be3525f1057eed3e33c3e906958d4d' then raise exception 'Unexpected installed definition: reconcile_booking_guest_count_financials_atomic'; end if;
  definition:=replace(definition,$old$v_new_balance := round(v_booking.balance_outstanding + v_additional_amount, 2);$old$,$new$v_new_balance := greatest(round(v_new_total-v_booking.amount_paid,2),0);$new$);
  execute definition;
end $patch$;

do $patch$
declare definition text;
begin
  select pg_get_functiondef('public.reconcile_booking_guest_count_financials_atomic(text,timestamp with time zone,integer,text,uuid,uuid,text,text,numeric)'::regprocedure) into definition;
  if md5(definition) <> 'f71525df56c5e11891a1e84fc94199de' then raise exception 'Unexpected installed definition: reconcile_booking_guest_count_financials_atomic'; end if;
  definition:=replace(definition,$old$v_new_balance := round(v_booking.balance_outstanding + v_additional_amount, 2);$old$,$new$v_new_balance := greatest(round(v_new_total-v_booking.amount_paid,2),0);$new$);
  definition:=replace(definition,$old$and v_booking.amount_paid<=v_booking.total_amount
        and v_booking.balance_outstanding=v_booking.total_amount-v_booking.amount_paid;$old$,$new$and v_booking.balance_outstanding=greatest(v_booking.total_amount-v_booking.amount_paid,0);$new$);
  execute definition;
end $patch$;
