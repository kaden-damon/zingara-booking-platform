begin;
set local lock_timeout = '3s';
set local statement_timeout = '25s';

-- Replace atomically: retries and concurrent workers still contend for one slot.
create unique index communications_show_reminder_performance_uidx
  on public.communications (booking_id, show_id, type, channel)
  where type = 'show_reminder' and channel = 'email'
    and status in ('sending', 'sent', 'suppressed');

-- Preserve the independent null-booking template-test claim.
alter table public.communications add constraint show_reminder_requires_performance
  check (type <> 'show_reminder' or channel <> 'email' or booking_id is null
         or status not in ('sending', 'sent', 'suppressed') or show_id is not null)
  not valid;

alter table public.booking_attendance_links
  add column show_id uuid references public.shows(id),
  add column response_version integer;

-- Before this change there is at most one protected claim per booking.
-- Use its original show, never the booking's current destination.
update public.booking_attendance_links l
set show_id = c.show_id,
    response_version = case when b.attendance_response is not null
      then b.attendance_response_version end
from public.communications c join public.bookings b on b.id = c.booking_id
where c.booking_id = l.booking_id and c.type = 'show_reminder'
  and c.channel = 'email' and c.status in ('sending', 'sent', 'suppressed')
  and c.show_id is not null;

do $$
begin
  if exists (select 1 from public.booking_attendance_links
             where show_id is null and expires_at > now()) then
    raise exception 'Unresolved active attendance link';
  end if;
end;
$$;

-- An expired legacy link without a claim stays unbound and unusable.
alter table public.booking_attendance_links
  drop constraint booking_attendance_links_booking_id_key,
  add constraint booking_attendance_links_booking_show_key unique (booking_id, show_id),
  add constraint new_attendance_link_requires_show check (show_id is not null) not valid;
drop index public.communications_show_reminder_once_uidx;
comment on index public.communications_show_reminder_performance_uidx is
  'One pre-show reminder per booking and performance, including in-flight and suppressed claims.';

CREATE OR REPLACE FUNCTION public.record_booking_attendance_response(p_token_hash text, p_response text)
 RETURNS TABLE(booking_id uuid, booking_reference text, changed boolean, response_version integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_booking public.bookings%rowtype;
  v_link public.booking_attendance_links%rowtype;
  v_changed boolean;
  v_previous_response text;
  v_previous_version integer;
begin
  if p_response is null or p_response not in ('confirmed', 'declined') then
    raise exception 'INVALID_ATTENDANCE_RESPONSE';
  end if;

  -- Serialize concurrent answers before comparing the link's response version.
  select * into v_link
  from public.booking_attendance_links
  where token_hash = p_token_hash
    and expires_at > now()
  for update;

  if not found then
    raise exception 'ATTENDANCE_LINK_UNAVAILABLE';
  end if;

  select * into v_booking
  from public.bookings
  where id = v_link.booking_id
  for update;

  if not found then
    raise exception 'ATTENDANCE_BOOKING_UNAVAILABLE';
  end if;

  -- A response from a previous show cannot answer the new invitation.
  if v_link.show_id is null or v_booking.show_id is distinct from v_link.show_id then
    raise exception 'ATTENDANCE_LINK_UNAVAILABLE';
  end if;

  v_changed := v_booking.attendance_response is distinct from p_response
    or v_link.response_version is distinct from v_booking.attendance_response_version;
  v_previous_response := v_booking.attendance_response;
  v_previous_version := v_booking.attendance_response_version;

  if v_changed then
    update public.bookings
    set attendance_response = p_response,
        attendance_responded_at = now(),
        attendance_response_version = attendance_response_version + 1
    where id = v_booking.id
    returning * into v_booking;

    update public.booking_attendance_links
    set response_version = v_booking.attendance_response_version
    where id = v_link.id and token_hash = p_token_hash;
    if not found then
      raise exception 'ATTENDANCE_LINK_UNAVAILABLE';
    end if;

    insert into public.audit_events (
      action,
      actor_name,
      actor_role,
      after_values,
      before_values,
      changed_fields,
      entity_id,
      entity_reference,
      entity_type,
      outcome,
      source_area
    ) values (
      'booking_attendance_response_recorded',
      'Guest via secure pre-show link',
      'Customer',
      jsonb_build_object('show_id', v_link.show_id, 'attendance_response', p_response, 'attendance_response_version', v_booking.attendance_response_version),
      jsonb_build_object('attendance_response', v_previous_response, 'attendance_response_version', v_previous_version),
      array['attendance_response', 'attendance_responded_at', 'attendance_response_version'],
      v_booking.id::text,
      v_booking.booking_reference,
      'booking',
      'success',
      'pre-show-attendance'
    );
  end if;

  return query select
    v_booking.id,
    v_booking.booking_reference,
    v_changed,
    v_booking.attendance_response_version;
end;
$function$;

revoke all on function public.record_booking_attendance_response(text, text)
  from public, anon, authenticated;
grant execute on function public.record_booking_attendance_response(text, text)
  to service_role;

notify pgrst, 'reload schema';
commit;
