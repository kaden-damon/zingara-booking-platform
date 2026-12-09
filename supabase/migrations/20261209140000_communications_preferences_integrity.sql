-- No delivery rows, activation dates, templates or campaign approvals are reset.
alter table public.staff_email_subscriptions
  drop constraint staff_email_subscriptions_key_check,
  add constraint staff_email_subscriptions_key_check check (notification_key in (
    'daily-booking-review','secret-guest-list','new-waitlist-enquiry',
    'daily-waitlist-reminder','staff-issue-resolution','daily-review-summary',
    'management-standard-booking-reviews','management-corporate-booking-reviews'
  ));

alter table public.review_management_alert_deliveries
  drop constraint review_management_alert_deliveries_status_check,
  add constraint review_management_alert_deliveries_status_check
    check (status in ('claimed','sent','failed','suppressed'));
create or replace function public.complete_review_management_alert(p_review_id uuid, p_status text, p_error_message text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('sent','failed','suppressed') then raise exception 'Invalid review alert delivery status.'; end if;
  update public.review_management_alert_deliveries set status=p_status,completed_at=now(),
    error_message=case when p_status <> 'sent' then left(p_error_message,1000) else null end,updated_at=now()
    where review_id=p_review_id and status='claimed';
end $$;
revoke all on function public.complete_review_management_alert(uuid,text,text) from public,anon,authenticated;
grant execute on function public.complete_review_management_alert(uuid,text,text) to service_role;

do $$
declare owner_id uuid; old_values jsonb;
begin
  select id into strict owner_id from public.staff_profiles
    where id='e8598359-54a0-4e1f-a635-1ec8ae02cb78' and active
      and lower(email)='kaden@kaden.co.za';
  select coalesce(jsonb_agg(to_jsonb(s)), '[]') into old_values
    from public.staff_email_subscriptions s where staff_profile_id=owner_id;
  insert into public.staff_email_subscriptions(staff_profile_id,notification_key,enabled,updated_by)
    select owner_id,key,false,owner_id from unnest(array[
      'management-standard-booking-reviews','management-corporate-booking-reviews',
      'daily-review-summary']) key
    on conflict(staff_profile_id,notification_key) do update
      set enabled=false,updated_at=clock_timestamp(),updated_by=owner_id;
  insert into public.audit_events(action,actor_staff_profile_id,actor_name,
    actor_location_scope,entity_id,entity_reference,entity_type,outcome,
    before_values,after_values,changed_fields,reason,source_area)
    values('staff.email-management-copies.disabled',owner_id,'Codex / Kaden-authorised maintenance',
      '{}',owner_id,'kaden@kaden.co.za','staff','success',
      jsonb_build_object('subscriptions',old_values),
      jsonb_build_object('managementStandard',false,'managementCorporate',false,'dailyReviewSummary',false),
      array['email_preferences'],'Kaden requested unwanted daily review copies OFF; other staff and schedules unchanged.',
      'Communications');
end $$;
