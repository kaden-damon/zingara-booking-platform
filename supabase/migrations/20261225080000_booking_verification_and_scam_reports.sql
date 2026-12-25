-- Approval-gated feature. No booking/payment/ticket data is changed.
begin;
create table public.verification_module_settings (
  id boolean primary key default true check(id),
  public_enabled boolean not null default false,
  retention_approved boolean not null default false,
  retention_months integer not null default 12 check(retention_months=12),
  notification_templates_approved boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.verification_module_settings(id) values(true);
alter table public.management_email_notification_routes drop constraint management_email_notification_routes_key_check;
alter table public.management_email_notification_routes add constraint management_email_notification_routes_key_check check(notification_key in (
 'attendance-confirmations','corporate-enquiry','new-review-alert','invoice-request-reminders','secret-guest-list','new-waitlist-enquiry','daily-waitlist-reminder','scam-report'));
insert into public.management_email_notification_routes(notification_key,enabled,to_staff_profile_ids,cc_staff_profile_ids)
values('scam-report',false,array['a021d26b-3a16-46b5-b184-6f33e58d1884'::uuid,'3ac09b59-fc3f-4c6d-9bb3-8dd47a077188'::uuid],array['e8598359-54a0-4e1f-a635-1ec8ae02cb78'::uuid]);
-- Fictional, independently stored preview records. Never insert test bookings in bookings.
create table public.booking_verification_preview_records (
  id uuid primary key,
  fixture_key text not null unique,
  record jsonb not null
);
create table public.booking_verification_challenges (
  id uuid primary key,
  booking_id uuid references public.bookings(id),
  preview_booking_id uuid references public.booking_verification_preview_records(id),
  reviewer_id uuid references public.staff_profiles(id),
  contact_hash text not null,
  code_hash text not null,
  expires_at timestamptz not null default now() + interval '10 minutes',
  attempts integer not null default 0 check(attempts between 0 and 8),
  consumed_at timestamptz,
  delivery_status text not null default 'sending' check(delivery_status in ('sending','sent','failed')),
  created_at timestamptz not null default now(),
  check((booking_id is not null and preview_booking_id is null and reviewer_id is null) or
    (booking_id is null and preview_booking_id is not null and reviewer_id is not null))
);
create index on public.booking_verification_challenges(expires_at);
create table public.booking_verification_sessions (
  token_hash text primary key,
  booking_id uuid references public.bookings(id),
  preview_booking_id uuid references public.booking_verification_preview_records(id),
  reviewer_id uuid references public.staff_profiles(id),
  contact_hash text not null,
  expires_at timestamptz not null default now() + interval '30 minutes',
  check((booking_id is not null and preview_booking_id is null and reviewer_id is null) or
    (booking_id is null and preview_booking_id is not null and reviewer_id is not null))
);
create index on public.booking_verification_sessions(expires_at);

create function public.consume_booking_verification_code(p_id uuid,p_hash text,p_contact text,p_session_hash text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare challenge public.booking_verification_challenges%rowtype;
begin
  select * into challenge from booking_verification_challenges where id=p_id for update;
  if not found or challenge.expires_at<=now() or challenge.consumed_at is not null or challenge.attempts>=8 then return false; end if;
  update booking_verification_challenges set attempts=attempts+1 where id=p_id;
  if challenge.code_hash<>p_hash or challenge.contact_hash<>p_contact then return false; end if;
  update booking_verification_challenges set consumed_at=now() where id=p_id;
  insert into booking_verification_sessions(token_hash,booking_id,preview_booking_id,reviewer_id,contact_hash)
    values(p_session_hash,challenge.booking_id,challenge.preview_booking_id,challenge.reviewer_id,p_contact);
  return true;
end; $$;
revoke all on function public.consume_booking_verification_code(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.consume_booking_verification_code(uuid,text,text,text) to service_role;
create function public.cleanup_booking_verification_security()
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare challenges integer; sessions integer;
begin
  delete from booking_verification_sessions where expires_at<now()-interval '24 hours'; get diagnostics sessions=row_count;
  delete from booking_verification_challenges where expires_at<now()-interval '24 hours'; get diagnostics challenges=row_count;
  return jsonb_build_object('challenges',challenges,'sessions',sessions);
end; $$;
revoke all on function public.cleanup_booking_verification_security() from public,anon,authenticated;
grant execute on function public.cleanup_booking_verification_security() to service_role;

create table public.scam_case_access (
  staff_profile_id uuid primary key references public.staff_profiles(id),
  granted_at timestamptz not null default now(),
  granted_by uuid references public.staff_profiles(id)
);
insert into public.scam_case_access(staff_profile_id) values
 ('e8598359-54a0-4e1f-a635-1ec8ae02cb78'),('3ac09b59-fc3f-4c6d-9bb3-8dd47a077188');
create table public.scam_reports (
  report_number bigint generated always as identity unique,
  id uuid primary key default gen_random_uuid(),
  reference text generated always as ('SCAM-'||case when report_number<1000000 then lpad(report_number::text,6,'0') else report_number::text end) stored unique,
  submission_key uuid not null unique,
  submission_fingerprint text not null,
  dataset text not null check(dataset in ('live','preview')),
  preview_actor uuid references public.staff_profiles(id),
  upload_token_hash text not null,
  upload_expires_at timestamptz not null default now()+interval '30 minutes',
  status text not null default 'new' check(status in ('new','reviewing','awaiting-information','closed')),
  contact_email text not null,
  contact_name text not null default '',
  description text not null check(length(description) between 1 and 3000),
  website text not null default '',
  website_host text not null default '',
  reported_phone text not null default '',
  phone_key text not null default '',
  reported_email text not null default '',
  amount_paid numeric(12,2) check(amount_paid>=0),
  payment_method text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  legal_hold boolean not null default false,
  revision integer not null default 1,
  check((dataset='live' and preview_actor is null) or (dataset='preview' and preview_actor is not null))
);
create index on public.scam_reports(created_at desc,id);
create index on public.scam_reports(status,created_at desc);
create index on public.scam_reports(website_host) where website_host<>'';
create index on public.scam_reports(phone_key) where phone_key<>'';
create index on public.scam_reports(reported_email) where reported_email<>'';
create table public.scam_report_activity (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.scam_reports(id),
  actor_id uuid references public.staff_profiles(id),
  action text not null,
  note text not null default '' check(length(note)<=3000),
  before_values jsonb,
  after_values jsonb,
  created_at timestamptz not null default now()
);
create index on public.scam_report_activity(report_id,created_at,id);
create table public.scam_report_evidence (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.scam_reports(id),
  storage_path text not null unique,
  preview_path text not null unique,
  original_filename text not null,
  content_type text not null check(content_type in ('image/png','image/jpeg','image/webp')),
  byte_size integer not null check(byte_size>0 and byte_size<=5242880),
  sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'quarantined' check(status in ('quarantined','ready','rejected')),
  created_at timestamptz not null default now(),
  unique(report_id,sha256)
);

create function public.update_scam_report_atomic(p_report uuid,p_actor uuid,p_user uuid,p_revision integer,p_status text,p_note text,p_hold boolean)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare current_case public.scam_reports%rowtype; result public.scam_reports%rowtype;
begin
  if not exists(select 1 from scam_case_access a join staff_profiles s on s.id=a.staff_profile_id
    where s.id=p_actor and s.user_id=p_user and s.active) then raise exception 'FRAUD_CASE_ACCESS_REQUIRED'; end if;
  select * into current_case from scam_reports where id=p_report for update;
  if not found then raise exception 'CASE_NOT_FOUND'; end if;
  if current_case.revision<>p_revision then raise exception 'STALE_CASE_REVISION'; end if;
  update scam_reports set status=p_status,legal_hold=p_hold,revision=revision+1,updated_at=now(),
    closed_at=case when p_status='closed' then coalesce(closed_at,now()) else null end
    where id=p_report returning * into result;
  insert into scam_report_activity(report_id,actor_id,action,note,before_values,after_values)
    values(p_report,p_actor,'case-updated',coalesce(p_note,''),
      jsonb_build_object('status',current_case.status,'legalHold',current_case.legal_hold),
      jsonb_build_object('status',result.status,'legalHold',result.legal_hold));
  return to_jsonb(result);
end; $$;
revoke all on function public.update_scam_report_atomic(uuid,uuid,uuid,integer,text,text,boolean) from public,anon,authenticated;
grant execute on function public.update_scam_report_atomic(uuid,uuid,uuid,integer,text,text,boolean) to service_role;

create function public.submit_scam_report(p_key uuid,p_fingerprint text,p_upload_hash text,p_dataset text,p_actor uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.scam_reports%rowtype;
begin
  if p_dataset='preview' and not exists(select 1 from scam_case_access a join staff_profiles s on s.id=a.staff_profile_id where s.id=p_actor and s.active)
    then raise exception 'FRAUD_CASE_ACCESS_REQUIRED'; end if;
  insert into scam_reports(submission_key,submission_fingerprint,upload_token_hash,dataset,preview_actor,contact_email,contact_name,description,
    website,website_host,reported_phone,phone_key,reported_email,amount_paid,payment_method)
  values(p_key,p_fingerprint,p_upload_hash,p_dataset,p_actor,p_input->>'contactEmail',p_input->>'contactName',p_input->>'description',
    p_input->>'website',p_input->>'websiteHost',p_input->>'reportedPhone',p_input->>'phoneKey',p_input->>'reportedEmail',
    nullif(p_input->>'amountPaid','')::numeric,p_input->>'paymentMethod') on conflict(submission_key) do nothing returning * into r;
  if found then insert into scam_report_activity(report_id,actor_id,action) values(r.id,p_actor,'report-submitted');
  else select * into r from scam_reports where submission_key=p_key;
    if r.submission_fingerprint<>p_fingerprint or r.dataset<>p_dataset or r.preview_actor is distinct from p_actor
      then raise exception 'SUBMISSION_CHANGED'; end if;
  end if;
  return jsonb_build_object('id',r.id,'reference',r.reference);
end; $$;
revoke all on function public.submit_scam_report(uuid,text,text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.submit_scam_report(uuid,text,text,text,uuid,jsonb) to service_role;

create function public.reserve_scam_evidence(p_report uuid,p_token text,p_id uuid,p_name text,p_type text,p_size integer,p_sha text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.scam_reports%rowtype; e public.scam_report_evidence%rowtype;
begin
  select * into r from scam_reports where id=p_report for update;
  if not found or r.upload_token_hash<>p_token or r.upload_expires_at<=now() then raise exception 'UPLOAD_EXPIRED'; end if;
  select * into e from scam_report_evidence where report_id=p_report and sha256=p_sha;
  if found then return to_jsonb(e); end if;
  if (select count(*) from scam_report_evidence where report_id=p_report)>=5 then raise exception 'EVIDENCE_LIMIT'; end if;
  insert into scam_report_evidence(id,report_id,storage_path,preview_path,original_filename,content_type,byte_size,sha256)
  values(p_id,p_report,r.dataset||'/'||p_report||'/'||p_id||'/source',r.dataset||'/'||p_report||'/'||p_id||'/preview.png',p_name,p_type,p_size,p_sha) returning * into e;
  return to_jsonb(e);
end; $$;
revoke all on function public.reserve_scam_evidence(uuid,text,uuid,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.reserve_scam_evidence(uuid,text,uuid,text,text,integer,text) to service_role;

create table public.verification_module_activity (
  id uuid primary key default gen_random_uuid(), actor_id uuid not null references public.staff_profiles(id),
  action text not null, detail jsonb not null, created_at timestamptz not null default now()
);
create function public.configure_verification_module(p_actor uuid,p_user uuid,p_public boolean,p_target uuid default null,p_grant boolean default null)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from staff_profiles s join platform_owner_bindings b on b.staff_profile_id=s.id
    where s.id=p_actor and s.user_id=p_user and s.active and b.auth_user_id=p_user and b.authority='platform-owner') then raise exception 'OWNER_REQUIRED'; end if;
  if p_target is not null then
    if p_target=p_actor and not p_grant then raise exception 'OWNER_ACCESS_PROTECTED'; end if;
    if not exists(select 1 from staff_profiles where id=p_target and active) then raise exception 'ACTIVE_STAFF_REQUIRED'; end if;
    if p_grant then insert into scam_case_access(staff_profile_id,granted_by) values(p_target,p_actor) on conflict do nothing;
    else delete from scam_case_access where staff_profile_id=p_target; end if;
    insert into verification_module_activity(actor_id,action,detail) values(p_actor,'case-access-changed',jsonb_build_object('target',p_target,'granted',p_grant));
  else
    update verification_module_settings set public_enabled=p_public,updated_at=now() where id;
    insert into verification_module_activity(actor_id,action,detail) values(p_actor,'public-activation-changed',jsonb_build_object('enabled',p_public));
  end if;
end; $$;
revoke all on function public.configure_verification_module(uuid,uuid,boolean,uuid,boolean) from public,anon,authenticated;
grant execute on function public.configure_verification_module(uuid,uuid,boolean,uuid,boolean) to service_role;

-- Independently identifiable, fictional examples for private management review.
create function public.search_scam_reports(p_actor uuid,p_user uuid,p_dataset text,p_search text,p_status text,p_page integer)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb; total bigint;
begin
  if not exists(select 1 from scam_case_access a join staff_profiles s on s.id=a.staff_profile_id where s.id=p_actor and s.user_id=p_user and s.active)
    then raise exception 'FRAUD_CASE_ACCESS_REQUIRED'; end if;
  if p_dataset not in ('live','preview') or length(p_search)>200 or p_page<1 or p_page>100000 then raise exception 'INVALID_FILTER'; end if;
  select count(*) into total from scam_reports r where r.dataset=p_dataset and (p_status='' or r.status=p_status)
    and (p_search='' or strpos(lower(concat_ws(' ',r.reference,r.website,r.reported_phone,r.reported_email,r.contact_name,r.contact_email,r.payment_method)),lower(p_search))>0);
  select coalesce(jsonb_agg(to_jsonb(page)),'[]') into result from (
    select r.id,r.reference,r.status,r.created_at,r.contact_name,r.website_host,r.reported_phone,r.reported_email,r.payment_method,r.legal_hold,
      (select count(*) from scam_reports related where related.dataset=r.dataset and related.id<>r.id and (
        (r.website_host<>'' and related.website_host=r.website_host) or (r.phone_key<>'' and related.phone_key=r.phone_key)
        or (r.reported_email<>'' and related.reported_email=r.reported_email))) related_count
    from scam_reports r where r.dataset=p_dataset and (p_status='' or r.status=p_status)
      and (p_search='' or strpos(lower(concat_ws(' ',r.reference,r.website,r.reported_phone,r.reported_email,r.contact_name,r.contact_email,r.payment_method)),lower(p_search))>0)
    order by r.created_at desc,r.id desc limit 25 offset (p_page-1)*25
  ) page;
  return jsonb_build_object('rows',result,'total',total,'page',p_page,'pageSize',25);
end; $$;
revoke all on function public.search_scam_reports(uuid,uuid,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.search_scam_reports(uuid,uuid,text,text,text,integer) to service_role;

insert into public.booking_verification_preview_records(id,fixture_key,record)
select fixture_id,'preview-'||scenario||'-'||venue,jsonb_build_object(
  'id',fixture_id,'reference','PREVIEW-'||upper(scenario)||'-'||case when venue='cape-town' then 'CPT' else 'JHB' end,
  'contact','guest@example.invalid','date',case when scenario='expired' then '2026-01-10' else '2027-01-10' end,'time','18:00','venue',venue,
  'classification',case when scenario in ('corporate','buyout','comp') then scenario else 'standard' end,
  'source',case when scenario='dineplan' then 'dineplan-import' when scenario in ('corporate','buyout','comp') then 'box-office' else 'online' end,
  'booking',jsonb_build_object('booking_status',case when scenario in ('cancelled','refunded') then scenario when scenario='unpaid' then 'pending_payment' else 'confirmed' end,
    'payment_status',case when scenario='deposit' then 'deposit_paid' when scenario='comp' then 'comp_vip' when scenario='unpaid' then 'unpaid' when scenario='refunded' then 'refunded' else 'fully_paid' end,
    'total_amount',case when scenario='comp' then 0 else 3000 end,'amount_paid',case when scenario in ('comp','unpaid') then 0 when scenario='deposit' then 1100 else 3000 end,
    'balance_outstanding',case when scenario='deposit' then 1900 when scenario='unpaid' then 3000 else 0 end,'archived_at',null),
  'tickets',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'ticket_code','PREVIEW-TICKET-'||upper(scenario),
    'ticket_status',case when scenario='used' then 'checked_in' when scenario='cancelled' then 'cancelled' else 'valid' end,'used',scenario='used')),
  'paymentReview',scenario='review')
from (select gen_random_uuid() fixture_id,scenario,venue from unnest(array['paid','deposit','comp','cancelled','used','review','corporate','buyout','dineplan','unpaid','refunded','expired']) scenario
  cross join unnest(array['cape-town','johannesburg']) venue) fixtures;

alter table public.booking_verification_challenges enable row level security;
alter table public.booking_verification_sessions enable row level security;
alter table public.scam_case_access enable row level security;
alter table public.scam_reports enable row level security;
alter table public.scam_report_activity enable row level security;
alter table public.scam_report_evidence enable row level security;
alter table public.verification_module_settings enable row level security;
alter table public.booking_verification_preview_records enable row level security;
alter table public.verification_module_activity enable row level security;
revoke all on public.booking_verification_challenges,public.booking_verification_sessions,public.scam_case_access,
 public.scam_reports,public.scam_report_activity,public.scam_report_evidence,public.verification_module_settings,
 public.booking_verification_preview_records from public,anon,authenticated;
revoke all on public.verification_module_activity from public,anon,authenticated;
grant select,insert on public.verification_module_activity to service_role;
grant select,update on public.verification_module_settings to service_role;
grant select,insert on public.booking_verification_preview_records to service_role;
grant select,insert,update,delete on public.booking_verification_challenges,public.booking_verification_sessions to service_role;
grant select,insert,delete on public.scam_case_access to service_role;
grant select,insert,update on public.scam_reports,public.scam_report_evidence to service_role;
grant select,insert on public.scam_report_activity to service_role;
-- No public storage policy; service-only controlled evidence transport.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('scam-report-evidence','scam-report-evidence',false,5242880,array['image/png','image/jpeg','image/webp','application/octet-stream']);
commit;
