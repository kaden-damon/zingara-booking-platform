// Explicit read-only support check; never invoked by the application/build.
const fs=require('node:fs'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const cwd=process.env.LINKED_PRODUCTION_WORKTREE;
assert.ok(cwd);assert.equal(fs.readFileSync(cwd+'/supabase/.temp/project-ref','utf8').trim(),'jekxwtvdskacsyjhhnzd');
const quote=s=>"'"+s.replaceAll("'","''")+"'";
const dimensions=[
 [{location:'johannesburg'},"s.venue='johannesburg'"],
 [{addons:['kosher']},"exists(select 1 from jsonb_array_elements(case when starts_with(b.notes,'__zingara_booking_meta__:') and pg_input_is_valid(substring(b.notes from 26),'jsonb') then coalesce(substring(b.notes from 26)::jsonb->'addons','[]') else '[]'::jsonb end) a where (lower(trim(a->>'name'))='kosher' or lower(trim(a->>'id'))='kosher') and case when a->>'quantity' ~ '^[0-9]+([.][0-9]+)?$' then (a->>'quantity')::numeric>0 else false end)"],
 [{bookingDate:'2027-01-10'},"s.date='2027-01-10'"],
 [{performanceFrom:'2026-12-16',performanceTo:'2027-01-10'},"s.date between '2026-12-16' and '2027-01-10'"],
 [{createdFrom:'2026-12-15T22:00:00Z',createdToExclusive:'2026-12-16T22:00:00Z'},"b.created_at >= '2026-12-15T22:00:00Z' and b.created_at < '2026-12-16T22:00:00Z'"],
 [{bookingStatus:'cancelled'},"b.booking_status='cancelled'"],
 [{paymentStatus:'fully-paid'},"b.payment_status='fully_paid'"],
 [{attendance:'confirmed'},"b.attendance_response='confirmed'"],
 [{attendance:'awaiting'},"b.attendance_response is null"],
 [{archive:'archived'},"b.archived_at is not null"],
 [{archive:'active'},"b.archived_at is null"],
 [{source:'data_import'},"b.booking_origin='data_import'"],
 [{createdBy:'d185b639-054d-4c4f-8f6b-3c1e6fc205af'},"b.created_by_staff_id='d185b639-054d-4c4f-8f6b-3c1e6fc205af'"],
 [{search:'@'},"lower(concat_ws(' ',b.booking_reference,b.company_name,company.trading_name,company.legal_name,c.first_name,c.surname,c.email,c.mobile,st.table_code,b.section,s.name,s.venue,s.date::text,s.time::text,replace(b.booking_status::text,'_',' '),replace(b.payment_status::text,'_',' '),b.guest_count::text)) like '%@%'"],
 [{promo:'none'},"pc.code is null"],
 [{seatingZone:'golden-circle'},"(lower(trim(b.section))='golden circle' or exists(select 1 from jsonb_array_elements(coalesce(b.zone_entitlements,'[]')) z where z->>'zoneId'='golden-circle'))"],
 [{location:'cape-town',performanceFrom:'2027-01-10',performanceTo:'2026-12-16'},"false"],
];
const cases=[];
for(const scope of [[],['cape-town'],['johannesburg'],['all']])for(const kind of ['standard','corporate']) {
  for(const [filters,predicate] of dimensions)cases.push({scope,kind,filters,predicate});
  cases.push({scope,kind,filters:{bookingDate:'2027-01-10',paymentStatus:'fully-paid',attendance:'confirmed'},predicate:"s.date='2027-01-10' and b.payment_status='fully_paid' and b.attendance_response='confirmed'"});
}
const statements=cases.map((x,i)=>{
 const scope=x.scope.includes('all')?'true':x.scope.length?`s.venue in (${x.scope.map(quote).join(',')})`:'false';
 const filters={kind:x.kind,archive:'all',hideCancelled:false,...x.filters};
 const sql=`select ${i} index, public.get_admin_booking_page(array[${x.scope.map(quote).join(',')}]::text[],${quote(JSON.stringify(filters))}::jsonb,1,10000) actual,
 (select jsonb_build_object('total',count(*),'ids',coalesce(jsonb_agg(b.id order by b.created_at desc,b.id desc),'[]')) from bookings b join shows s on s.id=b.show_id join customers c on c.id=b.customer_id left join companies company on company.id=b.company_id left join show_tables st on st.id=b.table_id left join promo_redemptions pr on pr.booking_id=b.id left join promo_codes pc on pc.id=pr.promo_code_id where (${scope}) and ${x.kind==='corporate'?"b.booking_source='corporate-direct'":"b.booking_source<>'corporate-direct'"} and (${x.predicate})) expected`;
 return sql;
});
const evidence=[];
for(let offset=0;offset<statements.length;offset+=16){
 const sql='begin read only;set local statement_timeout=\'30s\'; select jsonb_agg(result) checks from ('+statements.slice(offset,offset+16).join(' union all ')+')result;rollback;';
 const result=JSON.parse(execFileSync('/opt/homebrew/bin/supabase',['db','query','--linked','--dns-resolver','https','--output','json',sql],{cwd,encoding:'utf8',maxBuffer:30000000,stdio:['ignore','pipe','pipe']}));
 for(const row of result.rows[0].checks){assert.equal(row.actual.total,row.expected.total,JSON.stringify(cases[row.index]));assert.deepEqual(row.actual.ids,row.expected.ids.slice(0,10000),JSON.stringify(cases[row.index]));evidence.push({index:row.index,filters:cases[row.index].filters,scope:cases[row.index].scope,kind:cases[row.index].kind,count:row.actual.total});}
}
fs.writeFileSync('local-evidence/production-filter-parity.json',JSON.stringify({at:new Date().toISOString(),cases:evidence,productionWrites:0},null,2));
console.log(JSON.stringify({passed:evidence.length,productionWrites:0}));
