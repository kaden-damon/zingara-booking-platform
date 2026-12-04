do $$
declare definition text; needle text;
begin
  definition:=pg_get_functiondef('public.create_corporate_buyout_atomic(uuid,uuid,uuid,uuid,integer,integer,numeric,integer,timestamptz,timestamptz,timestamptz,jsonb,text,text,text[],uuid,uuid,text,text,text[],text,text)'::regprocedure);
  needle:='v_show.status::text=''blackout'' and public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id)';
  if position(needle in definition)=0 then raise exception 'BUYOUT_OWNER_FUNCTION_DRIFT';end if;
  definition:=replace(definition,needle,$patch$v_show.status::text='blackout' and (
      public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id)
      or exists(select 1 from public.platform_owner_bindings o where o.staff_profile_id=p_actor_staff_profile_id
        and o.auth_user_id=p_actor_auth_user_id and o.authority='platform-owner'))$patch$);
  execute definition;
end $$;

-- Each newly verified completion is distinct; note edits never send another email.
create or replace function public.queue_staff_issue_resolution()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_event_key text;
begin
  if new.status <> 'completed' or old.status = 'completed' then
    if old.metadata ? 'verifiedResolution' then
      new.metadata:=jsonb_set(coalesce(new.metadata,'{}'),'{verifiedResolution}',old.metadata->'verifiedResolution');
      new.completed_at:=old.completed_at;
    end if;
    return new;
  end if;
  if coalesce(new.metadata->'resolutionVerification'->>'verified','false') <> 'true'
    or not exists(select 1 from public.staff_profiles s join public.roles r on r.id=s.role_id
      where s.id::text=new.metadata->'resolutionVerification'->>'staffProfileId'
        and s.active and r.name in('Super Admin','Venue Manager','super-admin','venue-manager')) then
    raise exception 'Verify the fix before completing this issue.';
  end if;
  if length(btrim(coalesce(new.resolution_notes,''))) not between 1 and 300
    or cardinality(regexp_split_to_array(btrim(new.resolution_notes),'[.!?]+[[:space:]]+'))>2
    or new.resolution_notes ~* '(https?:|\m(HTTP|SQL|API|RPC|commit|deployment)\M|stack trace|root cause)' then
    raise exception 'Use no more than two short, simple sentences for the reporter.';
  end if;
  new.completed_at:=clock_timestamp();
  if new.created_at>new.completed_at then raise exception 'The report date is later than the resolution.';end if;
  v_event_key:=new.id::text;
  if old.metadata ? 'verifiedResolution' then
    new.metadata:=jsonb_set(coalesce(new.metadata,'{}'),'{resolutionHistory}',
      coalesce(old.metadata->'resolutionHistory','[]')||jsonb_build_array(old.metadata->'verifiedResolution'));
    v_event_key:=new.id::text||':'||gen_random_uuid()::text;
  end if;
  new.metadata:=jsonb_set(coalesce(new.metadata,'{}'),'{verifiedResolution}',jsonb_build_object(
    'createdAt',new.created_at,'completedAt',new.completed_at,'title',new.title,
    'notes',new.resolution_notes,'reporterStaffId',new.reporter_staff_id,
    'verifiedBy',new.metadata->'resolutionVerification'->>'staffProfileId',
    'technicalContext',new.metadata->'technicalContext','notificationEventKey',v_event_key));
  insert into public.staff_email_notification_deliveries(notification_key,event_key,status,to_staff_profile_ids)
  values('staff-issue-resolution',v_event_key,'pending',case when new.reporter_staff_id is null then '{}'::uuid[]else array[new.reporter_staff_id]end)
  on conflict(notification_key,event_key)do nothing;
  return new;
end $$;
revoke all on function public.queue_staff_issue_resolution() from public,anon,authenticated;
