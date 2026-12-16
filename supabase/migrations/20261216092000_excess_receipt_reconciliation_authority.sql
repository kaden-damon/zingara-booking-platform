-- An unchanged genuine receipt may exceed a corrected price. This is not a refund.
do $migration$
declare d text; marker text;
begin
  d:=pg_get_functiondef('public.reconcile_booking_financials_atomic(text,timestamptz,numeric,numeric,text,uuid,uuid,text,text)'::regprocedure);
  if md5(d)<>'87972366fec84ce18b5d79044c320e91' then raise exception 'EXCESS_RECEIPT_AUTHORITY_DEFINITION_DRIFT'; end if;
  marker:=$old$  if round(p_amount_paid,2)>round(p_total_amount,2) and not (
    public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id)
    and current_setting$old$;
  if position(marker in d)=0 then raise exception 'EXCESS_RECEIPT_AUTHORITY_PATCH_DRIFT'; end if;
  d:=replace(d,marker,$new$  if round(p_amount_paid,2)>round(p_total_amount,2) and not (
    (public.has_booking_operational_authority(p_actor_staff_profile_id,p_actor_auth_user_id)
      or exists(select 1 from public.staff_profiles staff
        join public.role_permissions rp on rp.role_id=staff.role_id
        join public.permissions permission on permission.id=rp.permission_id
        where staff.id=p_actor_staff_profile_id and staff.user_id=p_actor_auth_user_id
          and staff.active and permission.key='bookings:reconcile'))
    and current_setting$new$);
  execute d;
end $migration$;
