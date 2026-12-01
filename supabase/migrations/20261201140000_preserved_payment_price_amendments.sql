-- Preserve genuine receipts when named Box Office staff reduce an agreed price.
-- Only the existing component-validated operational path may retain overpayment.
do $$
declare d text; needle text;
begin
  d:=pg_get_functiondef('public.reconcile_booking_financials_atomic(text,timestamptz,numeric,numeric,text,uuid,uuid,text,text)'::regprocedure);
  needle:='or round(p_amount_paid, 2) > round(p_total_amount, 2)';
  if position(needle in d)=0 then raise exception 'PRICE_AMENDMENT_FUNCTION_DRIFT';end if;
  d:=replace(d,needle,'');
  needle:='  if v_booking.archived_at is not null';
  if position(needle in d)=0 then raise exception 'PRICE_AMENDMENT_FUNCTION_DRIFT';end if;
  d:=replace(d,needle,$patch$  if round(p_amount_paid,2)>round(p_total_amount,2) and not (
    public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id)
    and current_setting('zingara.operational_component_edit',true) is not distinct from v_booking.id::text
    and p_amount_paid=v_booking.amount_paid) then
    raise exception 'FINANCIAL_RECONCILIATION_INVALID';end if;

  if v_booking.archived_at is not null$patch$);
  d:=replace(d,'v_new_balance := round(p_total_amount - p_amount_paid, 2);',
    'v_new_balance := greatest(round(p_total_amount - p_amount_paid, 2),0);');
  d:=replace(d,'''balance_outstanding'', v_new_balance,',
    '''unallocated_payment_amount'',greatest(round(p_amount_paid-p_total_amount,2),0),''balance_outstanding'', v_new_balance,');
  execute d;

  d:=pg_get_functiondef('public.reconcile_booking_financials_and_links_atomic(text,timestamptz,numeric,numeric,text,uuid,uuid,text,text,jsonb)'::regprocedure);
  if position('''balanceDue'',p_total_amount-b.amount_paid' in d)=0 then raise exception 'PRICE_AMENDMENT_COMPONENT_DRIFT';end if;
  d:=replace(d,'p_total_amount-b.amount_paid','greatest(p_total_amount-b.amount_paid,0)');
  d:=replace(d,'when b.amount_paid=p_total_amount then','when b.amount_paid>=p_total_amount then');
  d:=replace(d,'''totalPrice'',p_total_amount,''amountPaid'',b.amount_paid,',
    '''unallocatedPaymentAmount'',greatest(b.amount_paid-p_total_amount,0),''totalPrice'',p_total_amount,''amountPaid'',b.amount_paid,');
  d:=replace(d,'''components'',p_operational_components,''valueAllocation''',
    '''unallocated_payment_amount'',greatest(b.amount_paid-p_total_amount,0),''components'',p_operational_components,''valueAllocation''');
  execute d;
end $$;
