-- Imported receipt correction replaces the authoritative aggregate, never adds cash.
do $$
declare d text; needle text;
begin
  d:=pg_get_functiondef('public.reconcile_booking_financials_and_links_atomic(text,timestamptz,numeric,numeric,text,uuid,uuid,text,text,jsonb)'::regprocedure);
  needle:='receipt_sum numeric; correction numeric;';
  if position(needle in d)=0 then raise exception 'IMPORTED_CORRECTION_FUNCTION_DRIFT';end if;
  d:=replace(d,needle,needle||' imported_correction boolean:=false; imported_evidence jsonb;');
  needle:='  if p_amount_paid is null or p_amount_paid<0';
  if position(needle in d)=0 then raise exception 'IMPORTED_CORRECTION_FUNCTION_DRIFT';end if;
  d:=replace(d,needle,$patch$
  if b.booking_origin='data_import' and p_amount_paid is distinct from b.amount_paid then
    perform 1 from public.payments where booking_id=b.id for update;
    select jsonb_agg(to_jsonb(e)) into imported_evidence from public.legacy_booking_payment_evidence e where booking_id=b.id;
    select coalesce(sum(amount),0) into receipt_sum from public.payments where booking_id=b.id
      and payment_status::text in ('deposit_paid','fully_paid');
    if imported_evidence is null or p_amount_paid<receipt_sum
      or exists(select 1 from public.payments where booking_id=b.id and payment_status::text in ('deposit_paid','fully_paid')
        and (method not in ('manual','manual_eft') or method is null or provider_transaction_id is not null or provider_gross_amount is not null))
      or exists(select 1 from public.payment_refunds where booking_id=b.id and refund_status::text not in ('failed','cancelled','rejected'))
      or exists(select 1 from public.manual_payment_reversals where booking_id=b.id)
      or exists(select 1 from public.payment_reallocations where from_booking_id=b.id or to_booking_id=b.id) then
      raise exception 'MANUAL_PAYMENT_CORRECTION_NOT_ALLOWED';end if;
    imported_correction:=true;
  end if;
  if p_amount_paid is null or p_amount_paid<0$patch$);
  d:=replace(d,'or p_amount_paid>b.amount_paid then','or (p_amount_paid>b.amount_paid and not imported_correction) then');
  d:=replace(d,'if p_amount_paid<b.amount_paid then','if p_amount_paid<b.amount_paid and not imported_correction then');
  -- A payment-only correction must not require reconstructing unknown old prices.
  needle:='  select * into c from public.corporate_buyouts where booking_id=b.id for update;';
  if position(needle in d)=0 then raise exception 'IMPORTED_CORRECTION_FUNCTION_DRIFT';end if;
  d:=replace(d,needle,'  if p_operational_components is not null then'||chr(10)||needle);
  needle:='  perform set_config(''zingara.operational_component_edit'',b.id::text,true);';
  if position(needle in d)=0 then raise exception 'IMPORTED_CORRECTION_FUNCTION_DRIFT';end if;
  d:=replace(d,needle,$patch$  else
    if not imported_correction or p_total_amount is distinct from b.total_amount then
      raise exception 'MANUAL_PAYMENT_CORRECTION_NOT_ALLOWED';end if;
    m:=case when b.notes like '__zingara_booking_meta__:%' then substring(b.notes from length('__zingara_booking_meta__:')+1)::jsonb else '{}'::jsonb end;
    if coalesce((m#>>'{valueAllocation,policyApplied}')::boolean,false) then
      raise exception 'MANUAL_PAYMENT_CORRECTION_NOT_ALLOWED';end if;
    old_m:=m;
  end if;
  perform set_config('zingara.operational_component_edit',b.id::text,true);$patch$);
  needle:='  now_at:=clock_timestamp();';
  if position(needle in d)=0 then raise exception 'IMPORTED_CORRECTION_FUNCTION_DRIFT';end if;
  d:=replace(d,needle,$patch$  now_at:=clock_timestamp();
  if imported_correction then
    m:=jsonb_set(m,'{importedPaymentCorrection}',jsonb_build_object('recordedTotalPaid',p_amount_paid,
      'previousRecordedPaid',b.amount_paid,'replacesImportedTotal',true,'recordedAt',now_at,'staffProfileId',p_actor_staff_profile_id));
    insert into public.audit_events(action,actor_auth_user_id,actor_staff_profile_id,actor_name,actor_role,actor_location_scope,
      entity_id,entity_reference,entity_type,outcome,reason,request_id,source_area,user_agent,before_values,after_values,changed_fields)
    select 'booking.imported-payment-corrected',s.user_id,s.id,s.full_name,r.name,s.venue_scope,b.id::text,b.booking_reference,
      'booking','success',trim(p_reason),p_request_id,'Bookings',p_user_agent,
      jsonb_build_object('amount_paid',b.amount_paid,'imported_evidence',imported_evidence,
        'receipts',(select jsonb_agg(to_jsonb(p))from public.payments p where booking_id=b.id)),
      jsonb_build_object('amount_paid',p_amount_paid,'replaces_imported_total',true,'refund_amount',0,'bar_credit_amount',0,
        'original_evidence_preserved',true),array['amount_paid']
      from public.staff_profiles s join public.roles r on r.id=s.role_id where s.id=p_actor_staff_profile_id;
  end if;
  if p_operational_components is null then
    select substring(notes from length('__zingara_booking_meta__:')+1)::jsonb||jsonb_build_object(
      'importedPaymentCorrection',m->'importedPaymentCorrection','unallocatedPaymentAmount',greatest(p_amount_paid-p_total_amount,0)) into m from public.bookings where id=b.id;
    update public.bookings set notes='__zingara_booking_meta__:'||m::text,updated_at=now_at where id=b.id;
    perform set_config('zingara.operational_component_edit','',true);
    return result||jsonb_build_object('updated_at',now_at,'imported_payment_corrected',true);
  end if;
  $patch$);
  execute d;
end $$;
