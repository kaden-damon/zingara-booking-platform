-- Correct manual entry mistakes through the existing authorised component editor.
-- Original receipt evidence remains immutable; the audit retains every old value.
do $$
declare d text; needle text;
begin
  d:=pg_get_functiondef('public.reconcile_booking_financials_and_links_atomic(text,timestamptz,numeric,numeric,text,uuid,uuid,text,text,jsonb)'::regprocedure);
  needle:='buyout_net numeric; buyout_base numeric; buyout_vat numeric;';
  if position(needle in d)=0 then raise exception 'MANUAL_CORRECTION_FUNCTION_DRIFT';end if;
  d:=replace(d,needle,needle||' receipt public.payments%rowtype; receipt_count integer; receipt_sum numeric; correction numeric;');
  needle:='if p_amount_paid is distinct from b.amount_paid then raise exception ''AMOUNT_PAID_BELOW_IMMUTABLE_EVIDENCE''; end if;';
  if position(needle in d)=0 then raise exception 'MANUAL_CORRECTION_FUNCTION_DRIFT';end if;
  d:=replace(d,needle,$patch$
  if p_amount_paid is null or p_amount_paid<0 or p_amount_paid<>round(p_amount_paid,2)
    or p_amount_paid>b.amount_paid then raise exception 'MANUAL_PAYMENT_CORRECTION_NOT_ALLOWED';end if;
  if p_amount_paid<b.amount_paid then
    -- Lock the successful receipts before identifying the single manual entry.
    perform 1 from public.payments where booking_id=b.id for update;
    select count(*),coalesce(sum(amount),0) into receipt_count,receipt_sum from public.payments
      where booking_id=b.id and payment_status::text in ('deposit_paid','fully_paid')
      and method in ('manual','manual_eft') and provider_transaction_id is null and provider_gross_amount is null;
    if receipt_count<>1 or (select coalesce(sum(amount),0) from public.payments
      where booking_id=b.id and payment_status::text in ('deposit_paid','fully_paid'))<>b.amount_paid then
      raise exception 'MANUAL_PAYMENT_CORRECTION_NOT_ALLOWED';end if;
    select * into receipt from public.payments where booking_id=b.id
      and payment_status::text in ('deposit_paid','fully_paid') and method in ('manual','manual_eft')
      and provider_transaction_id is null and provider_gross_amount is null for update;
    correction:=b.amount_paid-p_amount_paid;
    if correction>receipt.amount or exists(select 1 from public.manual_payment_reversals where payment_id=receipt.id)
      or exists(select 1 from public.payment_reallocations where payment_id=receipt.id)
      or exists(select 1 from public.payment_refunds where booking_id=b.id
        and refund_status::text not in ('failed','cancelled','rejected')) then
      raise exception 'MANUAL_PAYMENT_CORRECTION_NOT_ALLOWED';end if;
  end if;
  $patch$);
  d:=replace(d,'if reserved>b.amount_paid then','if reserved>p_amount_paid then');
  needle:='  now_at:=clock_timestamp();';
  if position(needle in d)=0 then raise exception 'MANUAL_CORRECTION_FUNCTION_DRIFT';end if;
  d:=replace(d,needle,$patch$  now_at:=clock_timestamp();
  if correction>0 then
    update public.payments set amount=receipt.amount-correction,
      payment_status=case when receipt.amount=correction then 'cancelled'::public.payment_status else receipt.payment_status end
      where id=receipt.id;
    insert into public.audit_events(action,actor_auth_user_id,actor_staff_profile_id,actor_name,actor_role,actor_location_scope,
      entity_id,entity_reference,entity_type,outcome,reason,request_id,source_area,user_agent,before_values,after_values,changed_fields)
    select 'booking.manual-payment-corrected',s.user_id,s.id,s.full_name,r.name,s.venue_scope,b.id::text,b.booking_reference,
      'booking','success',trim(p_reason),p_request_id,'Bookings',p_user_agent,
      jsonb_build_object('payment',to_jsonb(receipt),'amount_paid',b.amount_paid,
        'original_evidence',(select to_jsonb(e) from public.manual_eft_payment_evidence e where e.payment_id=receipt.id)),
      jsonb_build_object('payment_id',receipt.id,'payment_amount',receipt.amount-correction,'amount_paid',p_amount_paid,
        'correction_amount',correction,'refund_amount',0,'bar_credit_amount',0,'original_evidence_preserved',true),
      array['payment.amount','amount_paid'] from public.staff_profiles s join public.roles r on r.id=s.role_id
      where s.id=p_actor_staff_profile_id;
  end if;
  $patch$);
  -- Use the corrected authoritative aggregate in the existing metadata/allocation.
  d:=replace(d,'greatest(p_total_amount-b.amount_paid,0)','greatest(p_total_amount-p_amount_paid,0)');
  d:=replace(d,'greatest(b.amount_paid-p_total_amount,0)','greatest(p_amount_paid-p_total_amount,0)');
  d:=replace(d,'''amountPaid'',b.amount_paid','''amountPaid'',p_amount_paid');
  d:=replace(d,'when b.amount_paid=0 then','when p_amount_paid=0 then');
  d:=replace(d,'when b.amount_paid>=p_total_amount then','when p_amount_paid>=p_total_amount then');
  d:=replace(d,'''total_amount'',p_total_amount,''amount_paid'',b.amount_paid','''total_amount'',p_total_amount,''amount_paid'',p_amount_paid');
  execute d;
end $$;
