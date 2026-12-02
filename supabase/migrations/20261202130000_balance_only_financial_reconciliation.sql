-- Same price and receipts may still need an audited correction to a stale balance.
do $$
declare d text; needle text;
begin
  d:=pg_get_functiondef('public.reconcile_booking_financials_atomic(text,timestamptz,numeric,numeric,text,uuid,uuid,text,text)'::regprocedure);
  needle:='and round(v_booking.amount_paid, 2) = round(p_amount_paid, 2)';
  if position(needle in d)=0 then raise exception 'BALANCE_RECONCILIATION_FUNCTION_DRIFT';end if;
  d:=replace(d,needle,needle||chr(10)||'     and v_booking.balance_outstanding is not distinct from v_new_balance
     and v_booking.payment_status is not distinct from v_new_payment_status');
  execute d;
end $$;
