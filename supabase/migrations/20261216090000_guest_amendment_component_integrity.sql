-- Preserve saved ticket obligations, not external provider charges or stale gratuity.
-- No historical booking, receipt, seating or issued document is rewritten here.
do $migration$
declare d text; marker text;
begin
  d:=pg_get_functiondef('public.booking_guest_reduction_basis(uuid)'::regprocedure);
  if md5(d)<>'7337cb9760820cec62f602ec0abdd934' then raise exception 'GUEST_BASIS_DEFINITION_DRIFT'; end if;
  marker:='  if op and m ? ''operationalFinancialAgreement'' and not(m ? ''valueAllocation'') then';
  if position(marker in d)=0 then raise exception 'GUEST_BASIS_PATCH_DRIFT'; end if;
  d:=replace(d,marker,$patch$
  -- A reconciled native ticket obligation proves that the provider fee was external.
  -- Explicit agreements/retained allocations and genuinely embedded fees take priority.
  if not(m ? 'valueAllocation' or m ? 'operationalFinancialAgreement')
     and b.booking_origin in ('admin_staff','customer_public')
     and b.booking_source in ('admin','online')
     and jsonb_typeof(m#>'{pricingProvenance,agreedPricePerPerson}')='number'
     and (m#>>'{pricingProvenance,agreedPricePerPerson}')::numeric>0
     and round((m#>>'{pricingProvenance,agreedPricePerPerson}')::numeric*b.guest_count
       +b.service_fee+coalesce(b.addons_total,0)-coalesce(b.discount_amount,0),2)=b.total_amount then
    other:=coalesce(b.addons_total,0);
    ticket:=b.total_amount-gratuity-other;
  end if;
  if op and m ? 'operationalFinancialAgreement' and not(m ? 'valueAllocation') then$patch$);
  execute d;

  d:=pg_get_functiondef('public.reconcile_booking_guest_reduction_policy_atomic(text,timestamptz,integer,text,jsonb,text,uuid,uuid,text,text)'::regprocedure);
  if md5(d)<>'2a79136f47012e6af5c059d22e95b0af' then raise exception 'GUEST_REDUCTION_DEFINITION_DRIFT'; end if;
  d:=replace(d,'b.subtotal_amount-released_unpaid-unpaid_gratuity-balance_allocation',
    'new_total+coalesce(b.discount_amount,0)-remaining_gratuity');
  d:=replace(d,'new_total-remaining_gratuity','new_total+coalesce(b.discount_amount,0)-remaining_gratuity');
  d:=replace(d,$old$  if early and b.amount_paid=0 and b.booking_origin<>'data_import' then
    m:=m||jsonb_build_object$old$,$new$  if true then
    m:=m||jsonb_build_object$new$);
  d:=replace(d,$old$service_fee=case when early and b.amount_paid=0 and b.booking_origin<>'data_import'
      then remaining_gratuity else service_fee end$old$,'service_fee=remaining_gratuity');
  d:=replace(d,$old$'service_fee',case when early and b.amount_paid=0 and b.booking_origin<>'data_import' then remaining_gratuity else b.service_fee end$old$,
    $new$'service_fee',remaining_gratuity$new$);
  execute d;

  d:=pg_get_functiondef('public.reconcile_booking_guest_count_financials_atomic(text,timestamptz,integer,text,uuid,uuid,text,text,numeric)'::regprocedure);
  if md5(d)<>'feccf9d9b661433a8d26a9cab4b1d071' then raise exception 'GUEST_INCREASE_DEFINITION_DRIFT'; end if;
  marker:='  if v_added_guests > 0 then';
  if position(marker in d)=0 then raise exception 'GUEST_INCREASE_PATCH_DRIFT'; end if;
  d:=replace(d,marker,$patch$
  if v_added_guests > 0 then
    v_new_service_fee:=coalesce((v_metadata#>>'{valueAllocation,ticketGratuityAmount}')::numeric,
      (v_metadata#>>'{operationalFinancialAgreement,gratuityAmount}')::numeric,v_booking.service_fee);$patch$);
  d:=replace(d,'if v_booking.service_fee > 0 and (v_pricing_source=',
    'if v_new_service_fee > 0 and (v_pricing_source=');
  d:=replace(d,'v_booking.service_fee/nullif(coalesce(', 'v_new_service_fee/nullif(coalesce(');
  d:=replace(d,'v_new_service_fee := round(v_booking.service_fee + v_additional_gratuity,2);',
    'v_new_service_fee := round(v_new_service_fee + v_additional_gratuity,2);');
  d:=replace(d,'v_new_subtotal := round(v_booking.subtotal_amount + v_additional_amount - v_additional_gratuity, 2);',
    'v_new_subtotal := round(v_new_total+coalesce(v_booking.discount_amount,0)-v_new_service_fee,2);');
  execute d;
end $migration$;
