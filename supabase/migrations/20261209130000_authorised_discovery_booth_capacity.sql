-- Kaden's 9 December approval: two extra operational seats in existing Booth 1.
-- This recognises one audited approval, not a general capacity override.
do $$
declare definition text; original text;
begin
  definition:=pg_get_functiondef('public.booking_capacity_zone_state(uuid,text,uuid)'::regprocedure);
  if position('kaden-discovery-eight-20261209' in definition)>0 then return;end if;
  original:='      greatest(
        coalesce((select least(coalesce(sum(approval.seats),0),7)::integer';
  if position(original in definition)=0 then raise exception 'CAPACITY_FUNCTION_DRIFT';end if;
  definition:=replace(definition,original,$patch$      greatest(
        coalesce((select least(coalesce(sum(approval.seats),0),2)::integer
          from public.show_zone_operational_capacity_adjustments approval
          join public.bookings approved_booking on approved_booking.id=approval.booking_id
          join public.shows approved_show on approved_show.id=approval.show_id
          where p_show_id='c5939c46-4b17-410e-a06d-40bcf65a4e5f'::uuid
            and capacity_context.zone='royal-booths'
            and approval.show_id=p_show_id and approval.zone_id=capacity_context.zone
            and approval.booking_id='b247e9e4-5026-45fb-b1f8-0935327d5335'::uuid
            and approval.booking_reference='ZNG-X6LKCK'
            and approval.request_id='kaden-discovery-eight-20261209'
            and approval.actor_name='Codex / Kaden-authorised maintenance'
            and approval.seats=2 and approval.approved_maximum=8
            and approved_booking.booking_reference=approval.booking_reference
            and approved_booking.show_id=p_show_id
            and approved_show.date='2026-12-10'::date
            and approved_show.venue='johannesburg'
            and exists(select 1 from public.audit_events evidence
              where evidence.request_id=approval.request_id
                and evidence.entity_reference=approval.booking_reference
                and evidence.action='show.zone-operational-capacity.approved-added'
                and evidence.outcome='success'
                and evidence.actor_staff_profile_id='e8598359-54a0-4e1f-a635-1ec8ae02cb78'::uuid
                and evidence.actor_auth_user_id='1f8b62f8-cac9-4cf7-927d-945d96a302ce'::uuid
                and evidence.after_values @> '{"operational_capacity":142,"public_capacity":138,"additional_seats":2,"table_code":"1"}'::jsonb)
        ),0),
        coalesce((select least(coalesce(sum(approval.seats),0),7)::integer$patch$);
  execute definition;
end $$;

do $$
declare b public.bookings%rowtype; c record;
begin
  perform pg_advisory_xact_lock(hashtextextended('c5939c46-4b17-410e-a06d-40bcf65a4e5f:royal-booths',0));
  select * into b from public.bookings where booking_reference='ZNG-X6LKCK' for update;
  if exists(select 1 from public.show_zone_operational_capacity_adjustments
    where request_id='kaden-discovery-eight-20261209') then
    if public.booking_capacity_zone_effective_limit(b.show_id,'royal-booths')<>142 then
      raise exception 'DISCOVERY_APPROVAL_STATE_CHANGED';end if;
    return;
  end if;
  if not exists(select 1 from public.platform_owner_bindings owner_binding
    join public.staff_profiles staff on staff.id=owner_binding.staff_profile_id
    join public.role_permissions rp on rp.role_id=staff.role_id
    join public.permissions permission on permission.id=rp.permission_id
    where staff.id='e8598359-54a0-4e1f-a635-1ec8ae02cb78'::uuid
      and staff.user_id='1f8b62f8-cac9-4cf7-927d-945d96a302ce'::uuid
      and staff.active and owner_binding.auth_user_id=staff.user_id
      and owner_binding.authority='platform-owner' and permission.key='tables:manage'
      and ('all'=any(staff.venue_scope) or 'johannesburg'=any(staff.venue_scope))) then
    raise exception 'CAPACITY_APPROVAL_PERMISSION_REQUIRED';end if;
  if b.id is distinct from 'b247e9e4-5026-45fb-b1f8-0935327d5335'::uuid
    or b.show_id is distinct from 'c5939c46-4b17-410e-a06d-40bcf65a4e5f'::uuid
    or b.guest_count<>6 or b.total_amount<>9720 or b.amount_paid<>9720
    or b.archived_at is not null
    or not public.booking_table_claims_fit_guest_count(b.id,8)
    or not exists(select 1 from public.shows where id=b.show_id
      and date='2026-12-10' and venue='johannesburg')
    or not exists(select 1 from public.show_tables where id=b.table_id
      and booking_id=b.id and show_id=b.show_id and table_code='1'
      and is_physical and section='royal-booths') then
    raise exception 'DISCOVERY_BOOKING_STATE_CHANGED';end if;
  if exists(select 1 from public.booking_edit_locks where booking_id=b.id
    and released_at is null and last_activity_at>clock_timestamp()-interval '5 minutes') then
    raise exception 'BOOKING_EDIT_LOCKED';end if;
  select * into c from public.booking_capacity_zone_state(b.show_id,'royal-booths',null);
  if c.base_capacity<>138 or c.effective_operational_capacity<>140
    or c.active_entitlement_pax<>140 or c.temporary_capacity<>2 then
    raise exception 'DISCOVERY_CAPACITY_STATE_CHANGED';end if;
  insert into public.show_zone_operational_capacity_adjustments(
    show_id,zone_id,seats,booking_id,booking_reference,approved_maximum,request_id,actor_name,reason
  )values(b.show_id,'royal-booths',2,b.id,b.booking_reference,8,
    'kaden-discovery-eight-20261209','Codex / Kaden-authorised maintenance',
    'Kaden authorised eight guests together in existing Booth 1 for Discovery on 10 December only. Public capacity remains 138.');
  insert into public.audit_events(action,actor_auth_user_id,actor_staff_profile_id,
    actor_name,actor_location_scope,entity_id,entity_reference,entity_type,outcome,
    reason,request_id,source_area,before_values,after_values,changed_fields)
  values('show.zone-operational-capacity.approved-added',
    '1f8b62f8-cac9-4cf7-927d-945d96a302ce','e8598359-54a0-4e1f-a635-1ec8ae02cb78',
    'Kaden Damon',array['johannesburg'],b.show_id::text,b.booking_reference,'show','success',
    'Kaden-authorised performance-specific two-seat exception, executed by Codex. No public capacity change or additional table.',
    'kaden-discovery-eight-20261209','Operations Floor',
    jsonb_build_object('operational_capacity',140,'public_capacity',138),
    jsonb_build_object('operational_capacity',142,'public_capacity',138,'additional_seats',2,'table_code','1'),
    array['show_operational_capacity']);
  if public.booking_capacity_zone_effective_limit(b.show_id,'royal-booths')<>142
    or public.booking_capacity_zone_limit('royal-booths')<>138 then
    raise exception 'DISCOVERY_CAPACITY_RESULT_MISMATCH';end if;
end $$;
