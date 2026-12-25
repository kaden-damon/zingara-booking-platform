-- Independent preview authority; original statuses and financial records unchanged.
begin;
create table public.verification_preview_access (
  staff_profile_id uuid primary key references public.staff_profiles(id),
  granted_by uuid references public.staff_profiles(id),
  granted_at timestamptz not null default now()
);
insert into public.verification_preview_access(staff_profile_id,granted_by)
select staff_profile_id,granted_by from public.scam_case_access;
alter table public.verification_preview_access enable row level security;
revoke all on public.verification_preview_access from public,anon,authenticated;
grant select,insert,delete on public.verification_preview_access to service_role;
alter table public.scam_reports add column reviewed_at timestamptz,
  add column reviewed_by uuid references public.staff_profiles(id);

create function public.scam_dataset_access(p_actor uuid,p_user uuid,p_dataset text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from staff_profiles s where s.id=p_actor and s.user_id=p_user and s.active and (
    (p_dataset='preview' and exists(select 1 from verification_preview_access a where a.staff_profile_id=s.id))
    or (p_dataset='live' and exists(select 1 from scam_case_access a where a.staff_profile_id=s.id))
    or (p_dataset in ('preview','live') and exists(select 1 from platform_owner_bindings b
      where b.staff_profile_id=s.id and b.auth_user_id=p_user and b.authority='platform-owner'))
  ));
$$;
revoke all on function public.scam_dataset_access(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.scam_dataset_access(uuid,uuid,text) to service_role;

create function public.verification_staff_access(p_actor uuid,p_user uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object('canPreview',scam_dataset_access(p_actor,p_user,'preview'),
    'canManageLive',scam_dataset_access(p_actor,p_user,'live'));
$$;
revoke all on function public.verification_staff_access(uuid,uuid) from public,anon,authenticated;
grant execute on function public.verification_staff_access(uuid,uuid) to service_role;

create function public.configure_verification_preview_access(p_actor uuid,p_user uuid,p_target uuid,p_grant boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from staff_profiles s join platform_owner_bindings b on b.staff_profile_id=s.id
    where s.id=p_actor and s.user_id=p_user and s.active and b.auth_user_id=p_user and b.authority='platform-owner') then raise exception 'OWNER_REQUIRED'; end if;
  if p_target=p_actor and not p_grant then raise exception 'OWNER_ACCESS_PROTECTED'; end if;
  if p_grant is null or not exists(select 1 from staff_profiles where id=p_target and active) then raise exception 'ACTIVE_STAFF_REQUIRED'; end if;
  if p_grant then insert into verification_preview_access(staff_profile_id,granted_by) values(p_target,p_actor) on conflict do nothing;
  else delete from verification_preview_access where staff_profile_id=p_target; end if;
  insert into verification_module_activity(actor_id,action,detail)
    values(p_actor,'preview-access-changed',jsonb_build_object('target',p_target,'granted',p_grant));
end; $$;
revoke all on function public.configure_verification_preview_access(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.configure_verification_preview_access(uuid,uuid,uuid,boolean) to service_role;

create or replace function public.update_scam_report_atomic(p_report uuid,p_actor uuid,p_user uuid,p_revision integer,p_status text,p_note text,p_hold boolean)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare current_case public.scam_reports%rowtype; result public.scam_reports%rowtype;
begin
  select * into current_case from scam_reports where id=p_report for update;
  if not found then raise exception 'CASE_NOT_FOUND'; end if;
  if not scam_dataset_access(p_actor,p_user,current_case.dataset) then raise exception 'FRAUD_CASE_ACCESS_REQUIRED'; end if;
  if current_case.revision<>p_revision then raise exception 'STALE_CASE_REVISION'; end if;
  update scam_reports set status=p_status,legal_hold=p_hold,revision=revision+1,updated_at=now(),
    closed_at=case when p_status='closed' or current_case.reviewed_at is not null then coalesce(closed_at,now()) else null end
    where id=p_report returning * into result;
  insert into scam_report_activity(report_id,actor_id,action,note,before_values,after_values)
    values(p_report,p_actor,'case-updated',coalesce(p_note,''),
      jsonb_build_object('status',current_case.status,'legalHold',current_case.legal_hold),
      jsonb_build_object('status',result.status,'legalHold',result.legal_hold));
  return to_jsonb(result);
end; $$;

create function public.review_scam_report_atomic(p_report uuid,p_actor uuid,p_user uuid,p_revision integer,p_note text,p_hold boolean,p_mark_reviewed boolean)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare current_case public.scam_reports%rowtype; result public.scam_reports%rowtype;
begin
  select * into current_case from scam_reports where id=p_report for update;
  if not found then raise exception 'CASE_NOT_FOUND'; end if;
  if not scam_dataset_access(p_actor,p_user,current_case.dataset) then raise exception 'FRAUD_CASE_ACCESS_REQUIRED'; end if;
  perform update_scam_report_atomic(p_report,p_actor,p_user,p_revision,current_case.status,p_note,p_hold);
  if p_mark_reviewed and current_case.reviewed_at is null and current_case.status<>'closed' then
    update scam_reports set reviewed_at=now(),reviewed_by=p_actor,closed_at=coalesce(closed_at,now()) where id=p_report;
    insert into scam_report_activity(report_id,actor_id,action,after_values)
      values(p_report,p_actor,'report-reviewed',jsonb_build_object('reviewed',true));
  end if;
  select * into result from scam_reports where id=p_report;
  return to_jsonb(result);
end; $$;
revoke all on function public.review_scam_report_atomic(uuid,uuid,uuid,integer,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.review_scam_report_atomic(uuid,uuid,uuid,integer,text,boolean,boolean) to service_role;

-- Change only the preview-authority predicate in the existing idempotent intake.
do $$
declare definition text;
begin
  definition:=pg_get_functiondef('public.submit_scam_report(uuid,text,text,text,uuid,jsonb)'::regprocedure);
  if position('from scam_case_access a' in definition)=0 then raise exception 'Unexpected scam intake definition'; end if;
  execute replace(definition,'from scam_case_access a','from verification_preview_access a');
end; $$;

-- Explicit fictional receipt evidence; no genuine booking or payment is changed.
update public.booking_verification_preview_records set record=jsonb_set(record,'{paymentEvidenceVerified}',
  to_jsonb((record->'booking'->>'amount_paid')::numeric>0 and not (record->>'paymentReview')::boolean
    and record->'booking'->>'payment_status'<>'refunded'));

create or replace function public.search_scam_reports(p_actor uuid,p_user uuid,p_dataset text,p_search text,p_status text,p_page integer)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb; total bigint;
begin
  if not scam_dataset_access(p_actor,p_user,p_dataset) then raise exception 'FRAUD_CASE_ACCESS_REQUIRED'; end if;
  if p_dataset not in ('live','preview') or length(p_search)>200 or p_page<1 or p_page>100000 then raise exception 'INVALID_FILTER'; end if;
  select count(*) into total from scam_reports r where r.dataset=p_dataset
    and (p_status='' or (p_status='new' and r.reviewed_at is null and r.status<>'closed')
      or (p_status='reviewed' and (r.reviewed_at is not null or r.status='closed'))
      or (p_status not in ('new','reviewed') and r.status=p_status))
    and (p_search='' or strpos(lower(concat_ws(' ',r.reference,r.website,r.reported_phone,r.reported_email,r.contact_name,r.contact_email,r.payment_method,r.description)),lower(p_search))>0);
  select coalesce(jsonb_agg(to_jsonb(page)),'[]') into result from (
    select r.id,r.reference,r.status,r.reviewed_at,r.reviewed_by,r.created_at,r.contact_name,r.website_host,r.reported_phone,r.reported_email,r.payment_method,r.legal_hold,
      (select count(*) from scam_reports related where related.dataset=r.dataset and related.id<>r.id and (
        (r.website_host<>'' and related.website_host=r.website_host) or (r.phone_key<>'' and related.phone_key=r.phone_key)
        or (r.reported_email<>'' and related.reported_email=r.reported_email))) related_count
    from scam_reports r where r.dataset=p_dataset
      and (p_status='' or (p_status='new' and r.reviewed_at is null and r.status<>'closed')
        or (p_status='reviewed' and (r.reviewed_at is not null or r.status='closed'))
        or (p_status not in ('new','reviewed') and r.status=p_status))
      and (p_search='' or strpos(lower(concat_ws(' ',r.reference,r.website,r.reported_phone,r.reported_email,r.contact_name,r.contact_email,r.payment_method,r.description)),lower(p_search))>0)
    order by r.created_at desc,r.id desc limit 10 offset (p_page-1)*10
  ) page;
  return jsonb_build_object('rows',result,'total',total,'page',p_page,'pageSize',10);
end; $$;
commit;
