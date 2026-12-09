-- Only the existing, explicitly authorised Financials component editor may
-- override historical catalogue prices. Add-on amendments retain their guard.
do $migration$
declare definition text; original text;
begin
  definition := pg_get_functiondef('public.reconcile_booking_financials_and_links_atomic(text,timestamptz,numeric,numeric,text,uuid,uuid,text,text,jsonb)'::regprocedure);
  if md5(definition) <> '3fc95ba49f44fa79c1149e2f4cdc8c58' then
    raise exception 'AGREED_COMPONENT_DEFINITION_CHANGED';
  end if;
  original := definition;
  definition := replace(definition,
    'or (p_operational_components->>''otherAmount'')::numeric<coalesce(b.addons_total,0)',
    'or ((p_operational_components->>''otherAmount'')::numeric<coalesce(b.addons_total,0)
      and not coalesce((p_operational_components->''_agreedFinancialEdit''=''true''::jsonb
        and addon_meta is null and (
          public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id)
          or exists(select 1 from public.staff_profiles s
            join public.role_permissions rp on rp.role_id=s.role_id
            join public.permissions p on p.id=rp.permission_id
            where s.id=p_actor_staff_profile_id and s.user_id=p_actor_auth_user_id
              and s.active and p.key=''bookings:reconcile'')
        )),false))');
  if definition = original then raise exception 'AGREED_COMPONENT_GUARD_NOT_FOUND'; end if;
  original := definition;
  definition := replace(definition,
    'and refund_status::text in (''processing'',''reconciliation_required'')) then
    raise exception ''FINANCIAL_RECONCILIATION_INVALID'';',
    'and refund_status::text in (''processing'',''reconciliation_required'')) then
    raise exception ''FINANCIAL_REFUND_IN_PROGRESS'';');
  if definition = original then raise exception 'AGREED_COMPONENT_REFUND_GUARD_NOT_FOUND'; end if;
  original := definition;
  definition := replace(definition,
    'if reserved>p_amount_paid then raise exception ''RETAINED_VALUE_ALLOCATION_MISMATCH''; end if;',
    'if reserved>p_amount_paid then raise exception ''RETAINED_VALUE_ALLOCATION_MISMATCH''; end if;
  p_operational_components:=p_operational_components-''_agreedFinancialEdit'';');
  if definition = original then raise exception 'AGREED_COMPONENT_RESERVED_GUARD_NOT_FOUND'; end if;
  original := definition;
  definition := replace(definition,
    '(p_operational_components->>''gratuityForfeitedAmount'')::numeric=0 and reserved=0 then',
    '(p_operational_components->>''gratuityForfeitedAmount'')::numeric=0 and reserved=0
    and (p_operational_components->>''otherAmount'')::numeric>=coalesce(b.addons_total,0) then');
  if definition = original then raise exception 'AGREED_COMPONENT_ALLOCATION_GUARD_NOT_FOUND'; end if;
  execute definition;
end $migration$;
