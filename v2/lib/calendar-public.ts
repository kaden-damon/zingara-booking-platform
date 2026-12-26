// Show rows remain the original projection. Each audited override carries the
// complete latest zone map and is read by Calendar and guest checkout alike.
export const calendarRevisionSql=`coalesce((SELECT id FROM events
  WHERE target=cast(shows.id AS text) AND action IN ('show.zone-sales-closed','show.zone-sales-reopened',
    'show.create','show.edit','show.pricing-changed')
  ORDER BY id DESC LIMIT 1),0)`;
export const publicControlsSql=`coalesce((SELECT json_extract(data,'$.current') FROM events
  WHERE target=cast(shows.id AS text) AND action IN ('show.zone-sales-closed','show.zone-sales-reopened')
  ORDER BY id DESC LIMIT 1),shows.controls)`;

export function effectivePricingSql(alias:'shows'|'s'='shows'){
  return `coalesce((SELECT json_extract(data,'$.current') FROM events
    WHERE target=cast(${alias}.id AS text) AND action='show.pricing-changed'
    ORDER BY id DESC LIMIT 1),${alias}.pricing)`;
}
