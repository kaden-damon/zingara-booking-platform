-- Nomza's existing active identity was confirmed by Kaden on 3 December 2026.
-- Extend the existing binding only; retain authentication and permission checks.
do $$
declare
  definition text;
  existing_id text := '''dfa04423-eaa2-4ff0-8e57-5d8631e276ae''';
begin
  definition := pg_get_functiondef('public.has_booking_operational_authority(uuid,uuid)'::regprocedure);
  if position('f9cdfe03-ccb8-4c19-9ce8-5f6d52407f60' in definition) > 0 then
    return;
  end if;
  if position(existing_id in definition) = 0 then
    raise exception 'OPERATIONAL_IDENTITY_BINDING_DRIFT';
  end if;
  execute replace(definition, existing_id,
    existing_id || ',''f9cdfe03-ccb8-4c19-9ce8-5f6d52407f60''');
end $$;
