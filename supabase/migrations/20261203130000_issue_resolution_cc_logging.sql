-- Retain the existing resolution claim and duplicate protection; record its CC.
-- Explicit owner-only historical copies must never reclaim failed/uncertain sends.
do $$
declare definition text; needle text;
begin
  definition := pg_get_functiondef('public.claim_staff_email_notification_delivery(text,text,uuid[],uuid[])'::regprocedure);
  needle := 'cc_staff_profile_ids=''{}'',updated_at=clock_timestamp()';
  if position(needle in definition)=0 then raise exception 'ISSUE_RESOLUTION_CC_CLAIM_DRIFT'; end if;
  definition := replace(definition, needle,
    'cc_staff_profile_ids=coalesce(p_cc_staff_profile_ids,''{}''),updated_at=clock_timestamp()');
  needle := '  if p_notification_key = ''staff-issue-resolution'' then';
  if position(needle in definition)=0 then raise exception 'ISSUE_RESOLUTION_CLAIM_DRIFT'; end if;
  definition := replace(definition, needle, $copy$
  if p_notification_key = 'staff-issue-resolution-owner-copy' then
    insert into public.staff_email_notification_deliveries(notification_key,event_key,status,to_staff_profile_ids,cc_staff_profile_ids)
    values(p_notification_key,p_event_key,'processing',coalesce(p_to_staff_profile_ids,'{}'),'{}')
    on conflict(notification_key,event_key) do nothing returning id into v_id;
    return v_id;
  end if;
$copy$ || needle);
  execute definition;
end $$;
