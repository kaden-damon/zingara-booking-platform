-- Extend the installed query without dropping attendance/add-on safeguards.
begin;
do $migration$
declare
  definition text := pg_get_functiondef('public.get_admin_booking_page(text[],jsonb,integer,integer)'::regprocedure);
begin
  if position('and (i.show_filter = ''all'' or b.show_id::text = i.show_filter)' in definition) = 0
    or position('left join public.show_tables st on st.id = b.table_id' in definition) = 0
    or position('b.booking_reference, b.company_name, c.first_name' in definition) = 0 then
    raise exception 'BOOKING_FILTER_BASELINE_MISMATCH';
  end if;
  definition := replace(definition,
    'and (i.show_filter = ''all'' or b.show_id::text = i.show_filter)',
    $predicate$and (i.show_filter = 'all' or b.show_id::text = i.show_filter or
      case when starts_with(s.notes, '__zingara_show_meta__:')
        and pg_input_is_valid(substring(s.notes from 23), 'jsonb')
      then substring(s.notes from 23)::jsonb->>'legacyId' else null end = i.show_filter)$predicate$);
  definition := replace(definition,
    'left join public.show_tables st on st.id = b.table_id',
    'left join public.companies company on company.id = b.company_id
  left join public.show_tables st on st.id = b.table_id');
  definition := replace(definition,
    'b.booking_reference, b.company_name, c.first_name',
    'b.booking_reference, b.company_name, company.trading_name, company.legal_name, c.first_name');
  execute definition;
end;
$migration$;
commit;
