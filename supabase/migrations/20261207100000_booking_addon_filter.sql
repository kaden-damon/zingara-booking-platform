-- Extend the existing list/export function without changing its permissions or paging.
do $migration$
declare
  definition text := pg_get_functiondef('public.get_admin_booking_page(text[],jsonb,integer,integer)'::regprocedure);
  marker text := '), candidates as (';
begin
  if position('recorded_addons as materialized' in definition) > 0 then
    raise exception 'Booking add-on filter is already installed';
  end if;
  if position(marker in definition) = 0
    or position('    and (i.promo = ' in definition) = 0
    or position('  ''ids'', coalesce' in definition) = 0 then
    raise exception 'Booking page function changed; inspect before migration';
  end if;
  definition := replace(definition, marker, $patch$), recorded_addons as materialized (
  select b.id as booking_id, lower(trim(a->>'id')) as addon_id,
    lower(regexp_replace(trim(a->>'name'), '\s+', ' ', 'g')) as addon_key,
    trim(a->>'name') as addon_name
  from public.bookings b
  join public.shows s on s.id = b.show_id
  cross join lateral (select case
    when starts_with(b.notes, '__zingara_booking_meta__:')
      and pg_input_is_valid(substring(b.notes from 26), 'jsonb')
    then substring(b.notes from 26)::jsonb else '{}'::jsonb end as metadata) m
  cross join lateral jsonb_array_elements(case
    when jsonb_typeof(m.metadata->'addons') = 'array' then m.metadata->'addons'
    else '[]'::jsonb end) a
  where (coalesce(p_filters->'addons', '[]'::jsonb) <> '[]'::jsonb
      or coalesce((p_filters->>'addonOptionsOnly')::boolean, false))
    and b.notes ~ '"addons"\s*:\s*\[\s*\{'
    and (('all' = any(coalesce(p_authorized_venues, '{}'::text[]))) or
    (case when lower(s.venue) like '%johannesburg%' then 'johannesburg'
      when lower(s.venue) like '%cape town%' then 'cape-town'
      else lower(replace(s.venue, ' ', '-')) end) = any(coalesce(p_authorized_venues, '{}'::text[])))
    and case when a->>'quantity' ~ '^[0-9]+([.][0-9]+)?$'
      then (a->>'quantity')::numeric > 0 else false end
), candidates as ($patch$);
  definition := replace(definition, '    and (i.promo = ', $patch$    and not coalesce((p_filters->>'addonOptionsOnly')::boolean, false)
    and (coalesce(p_filters->'addons', '[]'::jsonb) = '[]'::jsonb or exists (
      select 1 from recorded_addons a
      where a.booking_id = b.id and exists (
        select 1 from jsonb_array_elements_text(case
          when jsonb_typeof(p_filters->'addons') = 'array' then p_filters->'addons'
          else '[]'::jsonb end) selected
        where selected = a.addon_key or selected = a.addon_id
      )
    ))
    and (i.promo = $patch$);
  definition := replace(definition, '  ''ids'', coalesce', $patch$  'addonOptions', coalesce((select jsonb_agg(name order by name)
    from (select distinct addon_name as name from recorded_addons where addon_name <> '') options), '[]'::jsonb),
  'ids', coalesce$patch$);
  definition := replace(definition, 'where b.archived_at is not null',
    'where not coalesce((p_filters->>''addonOptionsOnly'')::boolean, false) and b.archived_at is not null');
  execute definition;
end;
$migration$;
