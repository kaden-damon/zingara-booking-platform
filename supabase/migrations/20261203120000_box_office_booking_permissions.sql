-- Approved staff retain their existing roles. Operational booking authority is
-- identity-bound, not a grant of role-wide accounting or refund permissions.
do $$
declare
  definition text;
  signature text;
  needle text;
begin
  definition := pg_get_functiondef('public.has_booking_operational_authority(uuid,uuid)'::regprocedure);
  if position('2e182e3f-0e4d-4843-89ff-fe2539d05c96' in definition) = 0 then
    if position('''f9cdfe03-ccb8-4c19-9ce8-5f6d52407f60''' in definition) = 0 then
      raise exception 'OPERATIONAL_IDENTITY_BINDING_DRIFT';
    end if;
    definition := replace(definition, '''f9cdfe03-ccb8-4c19-9ce8-5f6d52407f60''',
      '''f9cdfe03-ccb8-4c19-9ce8-5f6d52407f60'',''2e182e3f-0e4d-4843-89ff-fe2539d05c96''');
  end if;
  if position('p.key=''bookings:reconcile''' in definition) = 0 then
    raise exception 'OPERATIONAL_PERMISSION_BINDING_DRIFT';
  end if;
  execute replace(definition, 'p.key=''bookings:reconcile''', 'p.key=''bookings:manage''');

  foreach signature in array array[
    'reconcile_booking_financials_atomic(text,timestamptz,numeric,numeric,text,uuid,uuid,text,text)',
    'reconcile_booking_guest_count_atomic(text,timestamptz,integer,text,uuid,uuid,text,text)',
    'reconcile_booking_guest_count_financials_atomic(text,timestamptz,integer,text,uuid,uuid,text,text)',
    'reconcile_booking_guest_count_financials_atomic(text,timestamptz,integer,text,uuid,uuid,text,text,numeric)',
    'reconcile_corporate_booking_guest_count_atomic(text,timestamptz,integer,text,uuid,uuid,text,text)',
    'reconcile_imported_booking_financials_atomic(text,timestamptz,numeric,numeric,text,numeric,numeric,text,uuid,uuid,text,text)',
    'reconcile_imported_booking_financials_atomic(text,timestamptz,numeric,numeric,text,numeric,numeric,text,uuid,uuid,text,text,numeric)',
    'reconcile_legacy_booking_guest_count_financials_atomic(text,timestamptz,integer,text,text,numeric,uuid,uuid,text,text)',
    'reconcile_booking_guest_reduction_policy_atomic(text,timestamptz,integer,text,jsonb,text,uuid,uuid,text,text)'
  ] loop
    definition := pg_get_functiondef(('public.' || signature)::regprocedure);
    needle := case when position('permission.key = ''bookings:reconcile''' in definition) > 0
      then 'permission.key = ''bookings:reconcile''' else 'permission.key=''bookings:reconcile''' end;
    if position(needle in definition) = 0 then
      raise exception 'BOOKING_OPERATIONAL_PERMISSION_DRIFT: %', signature;
    end if;
    execute replace(definition, needle, '(' || needle ||
      ' or (permission.key=''bookings:manage'' and public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id)))');
  end loop;
end $$;
