-- Extend the existing atomic reconciliation; no payment or booking rows change.
do $migration$
declare definition text; original text;
begin
  select pg_get_functiondef('public.reconcile_booking_financials_and_links_atomic(text,timestamptz,numeric,numeric,text,uuid,uuid,text,text,jsonb)'::regprocedure) into definition;
  original := definition;
  definition := replace(definition,
    'if not public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id) then',
    'if not public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id) and not exists (
      select 1 from public.staff_profiles s
      join public.role_permissions rp on rp.role_id=s.role_id
      join public.permissions p on p.id=rp.permission_id
      where s.id=p_actor_staff_profile_id and s.user_id=p_actor_auth_user_id
        and s.active and p.key=''bookings:reconcile''
    ) then');
  if definition = original then raise exception 'RECONCILIATION_PERMISSION_DEFINITION_CHANGED'; end if;
  original := definition;
  definition := replace(definition,
    'reserved:=(p_operational_components->>''barTabAmount'')::numeric',
    'if p_operational_components ? ''barGratuityAmount'' and (
      jsonb_typeof(p_operational_components->''barGratuityAmount'') is distinct from ''number''
      or (p_operational_components->>''barGratuityAmount'')::numeric<0
      or (p_operational_components->>''barGratuityAmount'')::numeric<>round((p_operational_components->>''barGratuityAmount'')::numeric,2)
      or (p_operational_components->>''barGratuityAmount'')::numeric>(p_operational_components->>''otherAmount'')::numeric
    ) then raise exception ''FINANCIAL_RECONCILIATION_INVALID''; end if;
  reserved:=(p_operational_components->>''barTabAmount'')::numeric');
  if definition = original then raise exception 'RECONCILIATION_COMPONENT_DEFINITION_CHANGED'; end if;
  execute definition;
end $migration$;
