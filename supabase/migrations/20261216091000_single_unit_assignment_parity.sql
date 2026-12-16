-- Reuse validated existing seating units; never create capacity or split a party.
do $migration$
declare d text; signature text; expected text; candidate text;
begin
  candidate:=$query$select table_row.* into v_candidate
      from public.show_tables table_row
     where table_row.show_id=v_booking.show_id
       and table_row.booking_id is null
       and table_row.merged_parent_id is null
       and table_row.status::text='available'
       and table_row.capacity_configured and table_row.capacity>0
       and public.normalize_booking_capacity_zone(table_row.section)=v_zone
       and public.private_booth_booking_maximum(table_row)>=v_booking.guest_count
       and public.resolve_hybrid_table_minimum_occupancy(table_row.id,v_adoption.layout_version_id)
         <=v_booking.guest_count
     order by public.private_booth_booking_maximum(table_row),table_row.table_code,table_row.id
     limit 1 for update of table_row skip locked;$query$;
  for signature,expected in values
    ('public.try_automatic_table_assignment(uuid)','c7ecd1a8dbbba1a973b6c87a81f8e5f4'),
    ('public.try_automatic_table_assignment_phase_54_5(uuid)','3cc30798b38477494f73bf94e8dcb7c8')
  loop
    d:=pg_get_functiondef(signature::regprocedure);
    if md5(d)<>expected then raise exception 'SINGLE_UNIT_ASSIGNMENT_DEFINITION_DRIFT|%',signature; end if;
    d:=regexp_replace(d,'select table_row\.\* into v_candidate[\s\S]*?for update of table_row skip locked;',candidate);
    if position(candidate in d)=0 then raise exception 'SINGLE_UNIT_ASSIGNMENT_PATCH_DRIFT'; end if;
    d:=replace(d,'public.resolve_approved_table_minimum_occupancy(v_candidate.id)',
      'public.resolve_hybrid_table_minimum_occupancy(v_candidate.id,v_adoption.layout_version_id)');
    execute d;
  end loop;
  d:=pg_get_functiondef('public.try_hybrid_table_assignment_phase_54_11(uuid)'::regprocedure);
  if md5(d)<>'53c4ca4d14ea2b538b0000a1f8388894' then raise exception 'HYBRID_ASSIGNMENT_DEFINITION_DRIFT'; end if;
  d:=replace(d,'and table_row.capacity > 0',
    'and table_row.capacity > 0 and public.private_booth_booking_maximum(table_row)>=v_booking.guest_count');
  execute d;

  d:=pg_get_functiondef('public.resolve_booking_table_assignment_compatibility(uuid,integer)'::regprocedure);
  if md5(d)<>'a595612409700c55fe01c8be9d2a5ad2' then raise exception 'MERGED_MINIMUM_DEFINITION_DRIFT'; end if;
  d:=replace(d,'select sum(coalesce(child_vt.minimum_capacity, child.capacity))',
    'select sum(coalesce(public.resolve_approved_table_minimum_occupancy(child.id),child_vt.minimum_capacity,child.capacity))');
  execute d;
end $migration$;
