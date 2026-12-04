-- Restore the existing agreed-total editor without inventing historical components.
do $$
declare definition text; needle text;
begin
  definition:=pg_get_functiondef('public.reconcile_booking_financials_and_links_atomic(text,timestamptz,numeric,numeric,text,uuid,uuid,text,text,jsonb)'::regprocedure);
  needle:='if not imported_correction or p_total_amount is distinct from b.total_amount then';
  if position(needle in definition)=0 then raise exception 'IMPORTED_PRICE_CORRECTION_FUNCTION_DRIFT';end if;
  definition:=replace(definition,needle,$patch$if b.booking_origin is distinct from 'data_import'
      or (p_amount_paid is distinct from b.amount_paid and not imported_correction)
      or (p_total_amount is distinct from b.total_amount and
        public.booking_guest_reduction_basis(b.id,p_actor_staff_profile_id,p_actor_auth_user_id)->>'preserveFinancials' is distinct from 'true') then$patch$);
  needle:='''imported_payment_corrected'',true';
  if position(needle in definition)=0 then raise exception 'IMPORTED_PRICE_CORRECTION_FUNCTION_DRIFT';end if;
  definition:=replace(definition,needle,'''imported_payment_corrected'',imported_correction');
  execute definition;
end $$;
