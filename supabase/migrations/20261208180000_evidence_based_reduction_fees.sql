-- Do not turn the legacy fee fallback or an earlier attendance-only amendment
-- into financial evidence. Existing explicit commercial agreements take priority.
do $migration$
declare d text; needle text;
begin
  d:=pg_get_functiondef('public.booking_guest_reduction_basis(uuid)'::regprocedure);
  needle:='case when b.total_amount > 0 then 10 else 0 end';
  if position(needle in d)=0 then raise exception 'REDUCTION_FEE_BASIS_DRIFT'; end if;
  d:=replace(d,needle,$replacement$case
      when m->>'corporatePaymentBasis' in ('invoice-outstanding','invoice-paid')
        or m#>>'{pricingProvenance,paymentMethod}'='eft'
        or m#>>'{pricingProvenance,feePolicyVersion}'='payment-method-v2' then 0
      when b.total_amount > 0 then 10 else 0 end$replacement$);
  needle:='if ticket <= 0 or least(gratuity,bar,other) < 0';
  if position(needle in d)=0 then raise exception 'REDUCTION_COMPONENT_BASIS_DRIFT'; end if;
  d:=replace(d,needle,$replacement$
  if not (m ? 'valueAllocation' or m ? 'operationalFinancialAgreement')
     and jsonb_typeof(m#>'{pricingProvenance,agreedPricePerPerson}')='number'
     and round((m#>>'{pricingProvenance,agreedPricePerPerson}')::numeric*b.guest_count,2)<>ticket
     and exists(select 1 from public.audit_events history
       where history.entity_reference=b.booking_reference
         and history.action='booking.corporate-guest-count-reconciliation'
         and history.after_values->>'pricing_source'='corporate-fixed-total'
         and (history.after_values->>'guest_count')::integer<(history.before_values->>'guest_count')::integer)
     then
    blocked:=coalesce(blocked,'The historical guest count and price differ. Update the agreed financial breakdown in Edit Agreed Price before allocating cancelled tickets.');
  end if;
  if ticket <= 0 or least(gratuity,bar,other) < 0$replacement$);
  execute d;
end $migration$;
