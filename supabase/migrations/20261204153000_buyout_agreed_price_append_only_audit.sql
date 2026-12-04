-- Agreed pricing must append evidence, never rewrite the creation event.
do $$
declare definition text; needle text;
begin
  definition:=pg_get_functiondef('public.create_corporate_buyout_priced_atomic(uuid,uuid,uuid,uuid,integer,integer,numeric,integer,timestamptz,timestamptz,timestamptz,jsonb,text,text,numeric,text[],uuid,uuid,text,text,text[],text,text)'::regprocedure);
  needle:=$old$  update public.audit_events set
    after_values = after_values || jsonb_build_object(
      'package', v_buyout.package_snapshot,
      'commercial_total_amount', v_total,
      'custom_agreed_price', true
    )
  where action = 'corporate.buyout.created'
    and entity_id = v_buyout.id::text
    and request_id = p_request_id;$old$;
  if position(needle in definition)=0 then raise exception 'BUYOUT_PRICED_AUDIT_FUNCTION_DRIFT';end if;
  definition:=replace(definition,needle,$patch$  insert into public.audit_events (
    action, actor_auth_user_id, actor_location_scope, actor_name, actor_role,
    actor_staff_profile_id, after_values, before_values, changed_fields,
    entity_id, entity_location, entity_reference, entity_type, outcome,
    reason, request_id, source_area, user_agent
  ) select
    'corporate.buyout.pricing_reconciled', p_actor_auth_user_id,
    coalesce(p_actor_location_scope, '{}'::text[]), p_actor_name, p_actor_role,
    p_actor_staff_profile_id,
    a.after_values || jsonb_build_object(
      'package', v_buyout.package_snapshot,
      'commercial_total_amount', v_total, 'custom_agreed_price', true
    ), a.after_values,
    array['package','commercial_total_amount','custom_agreed_price'],
    a.entity_id, a.entity_location, a.entity_reference, a.entity_type, 'success',
    'Agreed Buyout pricing recorded.', p_request_id, 'Corporate Bookings', p_user_agent
  from public.audit_events a
  where a.action = 'corporate.buyout.created'
    and a.entity_id = v_buyout.id::text and a.request_id = p_request_id;$patch$);
  execute definition;
end $$;
