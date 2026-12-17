-- A payment choice is not a full-payment-only agreement. Retain saved deposit terms.
create or replace function public.create_booking_guest_deposit_link_atomic(
  p_booking_reference text,p_expected_updated_at timestamptz,p_guest_count integer,
  p_token_hash text,p_metadata jsonb,p_expires_at timestamptz,
  p_actor_staff_profile_id uuid,p_actor_auth_user_id uuid
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  b public.bookings%rowtype; actor public.staff_profiles%rowtype;
  m jsonb; rate numeric; percentage numeric; amount numeric; outstanding numeric; link_id uuid;
  venue text; now_at timestamptz:=clock_timestamp();
begin
  select * into actor from public.staff_profiles where id=p_actor_staff_profile_id
    and user_id=p_actor_auth_user_id and active;
  if actor.id is null or not exists(select 1 from public.role_permissions rp
    join public.permissions p on p.id=rp.permission_id
    where rp.role_id=actor.role_id and p.key='bookings:manage') or
    not (public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id)
      or exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id
        where rp.role_id=actor.role_id and p.key='bookings:reconcile')) then
    raise exception 'DEPOSIT_LINK_PERMISSION_REQUIRED';
  end if;
  select * into b from public.bookings where booking_reference=upper(trim(p_booking_reference)) for update;
  if b.id is null then raise exception 'BOOKING_NOT_FOUND'; end if;
  if b.updated_at is distinct from p_expected_updated_at then raise exception 'BOOKING_REVISION_CHANGED'; end if;
  select lower(replace(s.venue,' ','-')) into venue from public.shows s where s.id=b.show_id;
  if venue is null or not ('all'=any(actor.venue_scope) or venue=any(actor.venue_scope)) then
    raise exception 'DEPOSIT_LINK_PERMISSION_REQUIRED'; end if;
  if b.archived_at is not null or b.booking_status::text not in('new','pending_payment','confirmed','checked_in')
    or b.payment_status::text in('cancelled','comp_vip','fully_paid','refunded')
    or b.payment_policy_snapshot='full-payment-only' then raise exception 'DEPOSIT_LINK_NOT_ALLOWED'; end if;
  if p_guest_count is null or p_guest_count<1 or p_guest_count>b.guest_count then
    raise exception 'DEPOSIT_GUEST_COUNT_INVALID'; end if;
  if p_expires_at is null or p_expires_at<=now_at or p_expires_at>now_at+interval '7 days 1 minute'
    or length(coalesce(p_token_hash,''))<>64 then raise exception 'DEPOSIT_LINK_INVALID'; end if;
  begin
    m:=substring(b.notes from length('__zingara_booking_meta__:')+1)::jsonb;
    if b.notes not like '__zingara_booking_meta__:%' then m:='{}'::jsonb; end if;
    rate:=nullif(m->'pricingProvenance'->>'depositPerPerson','')::numeric;
    if rate is null then
      percentage:=nullif(m->>'depositPercentage','')::numeric;
      if percentage>0 and percentage<=100 and
        (m->>'paymentOption'='deposit' or (m->>'paymentOption'='full' and percentage<100)) then
        rate:=b.total_amount*percentage/100/b.guest_count;
      end if;
    end if;
  exception when invalid_text_representation or division_by_zero then
    raise exception 'SAVED_DEPOSIT_RATE_REQUIRED';
  end;
  if rate is null or rate<=0 or rate::text in('NaN','Infinity','-Infinity') then
    raise exception 'SAVED_DEPOSIT_RATE_REQUIRED'; end if;
  outstanding:=greatest(round(b.total_amount-b.amount_paid,2),0);
  amount:=least(outstanding,round(rate*p_guest_count,2));
  if amount<=0 then raise exception 'NO_OUTSTANDING_BALANCE'; end if;
  if exists(select 1 from public.booking_payment_links l where l.booking_id=b.id
    and l.status='active' and l.expires_at>now_at and l.metadata->>'purpose'='guest-deposit'
    and (l.metadata->>'checkoutAmount')::numeric=amount
    and (l.metadata->>'amountPaidSnapshot')::numeric=b.amount_paid
    and (l.metadata->>'totalAmountSnapshot')::numeric=b.total_amount) then
    raise exception 'ACTIVE_DEPOSIT_LINK_EXISTS'; end if;
  update public.booking_payment_links set status='revoked',revoked_at=now_at,updated_at=now_at
    where booking_id=b.id and status='active';
  insert into public.booking_payment_links(booking_id,booking_reference,created_by,expires_at,metadata,token_hash)
    values(b.id,b.booking_reference,p_actor_auth_user_id,p_expires_at,coalesce(p_metadata,'{}'::jsonb)||
      jsonb_build_object('purpose','guest-deposit','depositGuestCount',p_guest_count,'depositPerPerson',rate,
        'checkoutAmount',amount,'amountPaidSnapshot',b.amount_paid,'totalAmountSnapshot',b.total_amount,
        'manualCheckout',true,'outstandingReconciliation',false),p_token_hash) returning id into link_id;
  insert into public.audit_events(action,actor_auth_user_id,actor_staff_profile_id,actor_name,
    actor_location_scope,entity_id,entity_reference,entity_type,outcome,source_area,after_values)
    values('booking.guest-deposit-link-created',p_actor_auth_user_id,actor.id,actor.full_name,actor.venue_scope,
      b.id::text,b.booking_reference,'booking','success','Booking Details',
      jsonb_build_object('link_id',link_id,'deposit_guests',p_guest_count,'amount',amount));
  return jsonb_build_object('link_id',link_id,'amount',amount,'booking_id',b.id);
end; $$;
revoke all on function public.create_booking_guest_deposit_link_atomic(text,timestamptz,integer,text,jsonb,timestamptz,uuid,uuid) from public,anon,authenticated;
grant execute on function public.create_booking_guest_deposit_link_atomic(text,timestamptz,integer,text,jsonb,timestamptz,uuid,uuid) to service_role;
