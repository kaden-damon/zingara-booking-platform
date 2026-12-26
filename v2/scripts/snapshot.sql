BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='25s';
SET LOCAL lock_timeout='1s';
WITH
s AS MATERIALIZED (SELECT id,row_number() OVER(ORDER BY date,time,venue,id) n FROM public.shows),
c AS MATERIALIZED (SELECT id,row_number() OVER(ORDER BY id) n,dense_rank() OVER(ORDER BY company_id) company,company_id IS NULL individual FROM public.customers),
b AS MATERIALIZED (SELECT id,row_number() OVER(ORDER BY created_at,id) n FROM public.bookings),
t AS MATERIALIZED (SELECT id,row_number() OVER(ORDER BY id) n FROM public.show_tables)
SELECT json_build_object(
 'at',transaction_timestamp(),'readonly',current_setting('transaction_read_only'),
 'settings',(SELECT json_build_object('zonePricing',settings->'zonePricing','bookingLimits',settings->'bookingLimits',
   'operationalSettings',json_build_object('publicBookings',settings#>'{operationalSettings,publicBookings}'))
   FROM public.venue_settings WHERE venue_key='zingara-cape-town'),
 'shows',(SELECT json_agg(json_build_array(s.n,h.venue,h.date,left(h.time::text,5),h.status,
   (EXISTS(SELECT 1 FROM public.corporate_buyouts x WHERE x.show_id=s.id AND x.state IN ('provisional','awaiting_payment','fully_paid','confirmed')))::int,
   json_build_object('enabled',p.enabled,'paymentPolicy',p.payment_policy,'zonePrices',p.zone_prices),
   coalesce((SELECT json_object_agg(zone_id,public_sales_open) FROM public.show_zone_sales_controls WHERE show_id=s.id),'{}'),
   json_build_object('automatic',l.automatic_assignment_enabled,'threshold',l.pause_threshold_percent,'adoption',l.adoption_status,'state',l.assignment_state)))
   FROM public.shows h JOIN s USING(id) LEFT JOIN public.show_pricing_configurations p ON s.id=p.show_id LEFT JOIN public.show_physical_seating_layouts l ON s.id=l.show_id),
 'customers',(SELECT json_agg(json_build_array(n,CASE WHEN NOT individual THEN company END)) FROM c),
 'bookings',(SELECT json_agg(json_build_array(b.n,s.n,c.n,x.booking_source,x.guest_count,x.booking_status,x.payment_status,
   CASE WHEN x.section IN ('Full Show Buyout','Golden Circle','golden-circle','Middle Ring','middle-ring','Private Booths','Royal Balcony','royal-booths','royal-balcony','Royal Booths') THEN x.section END,
   (SELECT coalesce(json_agg(json_build_object('zoneId',e->>'zoneId','pax',(e->>'pax')::int)),'[]') FROM jsonb_array_elements(x.zone_entitlements) e),
   round(x.total_amount*100),round(x.amount_paid*100),round(x.balance_outstanding*100),round(x.subtotal_amount*100),
   round(x.service_fee*100),round(x.discount_amount*100),round(x.addons_total*100),(x.archived_at IS NOT NULL)::int,x.created_at::date,
   x.booking_origin,x.corporate_request_id IS NOT NULL))
   FROM public.bookings x JOIN b USING(id) LEFT JOIN s ON s.id=x.show_id LEFT JOIN c ON c.id=x.customer_id),
 'tables',(SELECT json_agg(json_build_array(t.n,s.n,CASE WHEN x.table_code ~ '^(GC|MR|RB|ES|B|TMP-)?[0-9]{1,4}[AB]?$' THEN x.table_code END,
   CASE WHEN x.section IN ('Golden Circle','golden-circle','Middle Ring','middle-ring','Private Booths','Royal Balcony','royal-booths','royal-balcony','Royal Booths','elevated-stage') THEN x.section END,
   x.capacity,x.status,b.n,parent.n,x.is_physical::int,x.capacity_configured::int,x.is_override::int,x.availability_scope,round(x.custom_price_per_person*100)))
   FROM public.show_tables x JOIN t USING(id) JOIN s ON s.id=x.show_id LEFT JOIN b ON b.id=x.booking_id LEFT JOIN t parent ON parent.id=x.merged_parent_id),
 'receipts',(SELECT json_agg(json_build_array(b.n,round(p.amount*100),round(p.transaction_fee_amount*100),p.payment_status))
   FROM public.payments p LEFT JOIN b ON b.id=p.booking_id),
 'tickets',(SELECT json_agg(json_build_array(b.n,k.ticket_status)) FROM public.tickets k LEFT JOIN b ON b.id=k.booking_id),
 'checks',json_build_array((SELECT count(*) FROM public.shows),(SELECT count(*) FROM public.customers),(SELECT count(*) FROM public.bookings),
   (SELECT count(*) FROM public.show_tables),(SELECT count(*) FROM public.payments),(SELECT count(*) FROM public.tickets),
   (SELECT sum(round(total_amount*100)) FROM public.bookings),(SELECT sum(round(amount_paid*100)) FROM public.bookings),
   (SELECT sum(round(balance_outstanding*100)) FROM public.bookings),(SELECT sum(round(amount*100)) FROM public.payments))
) AS projection;
ROLLBACK;
