-- Reuse approved booking identities and the same active contacts as the picker.
do $$
declare definition text; needle text;
begin
  definition:=pg_get_functiondef('public.create_corporate_buyout_atomic(uuid,uuid,uuid,uuid,integer,integer,numeric,integer,timestamptz,timestamptz,timestamptz,jsonb,text,text,text[],uuid,uuid,text,text,text[],text,text)'::regprocedure);
  needle:='  if nullif(trim(p_idempotency_key), '''') is null then';
  if position(needle in definition)=0 then raise exception 'BUYOUT_CREATION_FUNCTION_DRIFT';end if;
  definition:=replace(definition,needle,$patch$  if not exists (
    select 1 from public.staff_profiles s where s.id=p_actor_staff_profile_id
      and s.user_id=p_actor_auth_user_id and s.active
      and exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id
        where rp.role_id=s.role_id and p.key='bookings:manage')
      and (public.has_booking_operational_authority(s.id,s.user_id)
        or exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id
          where rp.role_id=s.role_id and p.key='settings:manage'))
  ) then raise exception 'BUYOUT_CREATION_PERMISSION_REQUIRED';end if;
  if nullif(trim(p_idempotency_key), '') is null then$patch$);
  needle:='    and company_id = p_company_id';
  if position(needle in definition)=0 then raise exception 'BUYOUT_CREATION_FUNCTION_DRIFT';end if;
  definition:=replace(definition,needle,$patch$    and exists(select 1 from public.customer_company_associations a
      where a.customer_id=p_contact_customer_id and a.company_id=p_company_id and a.removed_at is null)$patch$);
  needle:='if v_show.status::text <> ''active'' then raise exception ''BUYOUT_SHOW_NOT_OPEN''; end if;';
  if position(needle in definition)=0 then raise exception 'BUYOUT_CREATION_FUNCTION_DRIFT';end if;
  definition:=replace(definition,needle,$patch$if v_show.status::text <> 'active' and not (
    v_show.status::text='blackout' and public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id)
  ) then raise exception 'BUYOUT_SHOW_NOT_OPEN';end if;$patch$);
  execute definition;
end $$;
