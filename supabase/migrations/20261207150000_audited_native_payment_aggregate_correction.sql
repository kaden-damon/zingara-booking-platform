-- Older Corporate receipts were recorded on the booking and in its audit only.
-- Correct that aggregate without creating a receipt or rewriting its source audit.
do $$
declare definition text; original text;
begin
  definition:=pg_get_functiondef('public.reconcile_booking_financials_and_links_atomic(text,timestamptz,numeric,numeric,text,uuid,uuid,text,text,jsonb)'::regprocedure);
  if position('aggregate_source jsonb' in definition)>0 then return;end if;
  original:='  old_addon_total numeric;';
  if position(original in definition)=0 then raise exception 'AGGREGATE_CORRECTION_FUNCTION_DRIFT';end if;
  definition:=replace(definition,original,original||' aggregate_source jsonb;');
  original:='    if receipt_count<>1 or (select coalesce(sum(amount),0) from public.payments';
  if position(original in definition)=0 then raise exception 'AGGREGATE_CORRECTION_FUNCTION_DRIFT';end if;
  definition:=replace(definition,original,$patch$
    if receipt_count=0 and b.booking_origin='corporate' and b.booking_source='corporate-direct'
      and b.archived_at is null and b.booking_status::text in ('new','confirmed','pending_payment')
      and b.payment_status::text in ('deposit_paid','fully_paid')
      and not exists(select 1 from public.payments where booking_id=b.id)
      and not exists(select 1 from public.legacy_booking_payment_evidence where booking_id=b.id)
      and not exists(select 1 from public.payment_refunds where booking_id=b.id
        and refund_status::text not in ('failed','cancelled','rejected'))
      and not exists(select 1 from public.manual_payment_reversals where booking_id=b.id)
      and not exists(select 1 from public.payment_reallocations where from_booking_id=b.id or to_booking_id=b.id) then
      select jsonb_build_object('audit_id',e.id,'action',e.action,'created_at',e.created_at,
        'actor_staff_profile_id',e.actor_staff_profile_id,'amount_paid',e.after_values->'amount_paid')
        into aggregate_source from public.audit_events e
      where e.entity_id=b.id::text and e.entity_reference=b.booking_reference
        and e.action in ('booking.financial-reconciliation','booking.manual-payment-corrected')
        and e.outcome='success' and e.actor_staff_profile_id is not null
        and jsonb_typeof(e.after_values->'amount_paid')='number'
        and (e.after_values->>'amount_paid')::numeric=b.amount_paid
      order by e.created_at desc limit 1;
    end if;
    if aggregate_source is null then
    if receipt_count<>1 or (select coalesce(sum(amount),0) from public.payments
$patch$);
  original:=$needle$      raise exception 'MANUAL_PAYMENT_CORRECTION_NOT_ALLOWED';end if;
  end if;$needle$||E'\n  \n  if exists(select 1 from public.payment_refunds';
  if position(original in definition)=0 then raise exception 'AGGREGATE_CORRECTION_FUNCTION_DRIFT';end if;
  definition:=replace(definition,original,$patch$      raise exception 'MANUAL_PAYMENT_CORRECTION_NOT_ALLOWED';end if;
    end if;
  end if;$patch$||E'\n  \n  if exists(select 1 from public.payment_refunds');
  original:='  if correction>0 then';
  if position(original in definition)=0 then raise exception 'AGGREGATE_CORRECTION_FUNCTION_DRIFT';end if;
  definition:=replace(definition,original,$patch$
  if aggregate_source is not null then
    insert into public.audit_events(action,actor_auth_user_id,actor_staff_profile_id,actor_name,actor_role,actor_location_scope,
      entity_id,entity_reference,entity_type,outcome,reason,request_id,source_area,user_agent,before_values,after_values,changed_fields)
    select 'booking.manual-payment-corrected',s.user_id,s.id,s.full_name,r.name,s.venue_scope,b.id::text,b.booking_reference,
      'booking','success',trim(p_reason),p_request_id,'Bookings',p_user_agent,
      jsonb_build_object('amount_paid',b.amount_paid,'original_evidence',aggregate_source),
      jsonb_build_object('amount_paid',p_amount_paid,'correction_amount',b.amount_paid-p_amount_paid,
        'source_kind','audited-booking-aggregate','refund_amount',0,'original_evidence_preserved',true),
      array['amount_paid'] from public.staff_profiles s join public.roles r on r.id=s.role_id
      where s.id=p_actor_staff_profile_id;
  end if;
  if correction>0 then$patch$);
  execute definition;
end $$;

-- Recognise the earlier audited surplus cleanup without issuing new QR identities.
do $$
declare definition text; original text;
begin
  definition:=pg_get_functiondef('public.reconcile_per_guest_ticket_population(uuid,text,text,text)'::regprocedure);
  if position('booking.surplus-guest-tickets-invalidated' in definition)>0 then return;end if;
  original:='audit.action = ''booking.guest-ticket-population-reconciled''';
  if (length(definition)-length(replace(definition,original,'')))/length(original)<>2 then
    raise exception 'HISTORICAL_TICKET_AUDIT_FUNCTION_DRIFT';end if;
  definition:=replace(definition,original,'audit.action in (''booking.guest-ticket-population-reconciled'',''booking.surplus-guest-tickets-invalidated'')');
  original:='coalesce(audit.after_values -> ''invalidated_ticket_codes'', ''[]''::jsonb)';
  if (length(definition)-length(replace(definition,original,'')))/length(original)<>2 then
    raise exception 'HISTORICAL_TICKET_AUDIT_FUNCTION_DRIFT';end if;
  definition:=replace(definition,original,$patch$coalesce(case
          when audit.action='booking.surplus-guest-tickets-invalidated' then audit.after_values->'void_ticket_codes'
          else audit.after_values->'invalidated_ticket_codes' end, '[]'::jsonb)$patch$);
  execute definition;
end $$;
