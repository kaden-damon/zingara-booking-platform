-- Kaden's explicit 7 December approval: seven existing physical-booth seats,
-- Johannesburg 11 December only. Public capacity and other legacy ratchets stay.
do $$
declare definition text; original text;
begin
  definition:=pg_get_functiondef('public.booking_capacity_zone_state(uuid,text,uuid)'::regprocedure);
  if position('kaden-vanessa-dec11-operational-145-20261207' in definition)>0 then return;end if;
  original:='      least(
        legacy_evidence.seats,';
  if position(original in definition)=0 then raise exception 'CAPACITY_FUNCTION_DRIFT';end if;
  definition:=replace(definition,original,$patch$      greatest(
        coalesce((select least(coalesce(sum(approval.seats),0),7)::integer
          from public.show_zone_operational_capacity_adjustments approval
          where p_show_id='3cb5a585-acc0-4dee-9aad-287b53f74246'::uuid
            and capacity_context.zone='royal-booths'
            and approval.show_id=p_show_id and approval.zone_id=capacity_context.zone
            and approval.request_id='kaden-vanessa-dec11-operational-145-20261207'
            and approval.actor_name='Codex / Kaden-authorised maintenance'
            and ((approval.booking_id='58e1957f-e721-4864-9dfd-ba37df4ba0ef'::uuid and approval.seats=6)
              or (approval.booking_id='3876f62f-ddf0-4f29-a75b-314e7cf810b7'::uuid and approval.seats=1))
        ),0),
      least(
        legacy_evidence.seats,$patch$);
  original:='      )::integer as protected_legacy_capacity';
  if position(original in definition)=0 then raise exception 'CAPACITY_FUNCTION_DRIFT';end if;
  definition:=replace(definition,original,'      ))::integer as protected_legacy_capacity');
  execute definition;
end $$;
