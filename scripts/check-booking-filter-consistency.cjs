/* Test-only PostgreSQL fixture runner. No network or Production credentials. */
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const migration = 'supabase/migrations/20261223183000_booking_filter_identity_parity.sql';
const fixtures = Array.from({length: 24}, (_, i) => ({
  id: `00000000-0000-0000-0000-${String(i+1).padStart(12,'0')}`,
  kind: i%2 ? 'corporate' : 'standard', location: i%3 ? 'cape-town' : 'johannesburg',
  date: i%4 ? '2027-01-10' : '2026-12-16', archived: i%5===0,
  status: i%5===0 ? 'cancelled' : 'confirmed', payment: i%3 ? 'deposit-paid' : 'fully-paid',
  attendance: i%4 ? 'confirmed' : null, section: i%3 ? 'golden-circle' : 'royal-booths',
  source: i%4===0 ? 'data_import' : 'admin_staff', creator: `staff-${i%3}`,
  promo: i%3===0 ? 'SAVE' : null, addon: i%4===0 ? 'kosher' : 'halaal',
  created: `2026-12-${String(10+i%3).padStart(2,'0')}T22:00:00Z`,
  name: `Fictional ${String(i).padStart(2,'0')}`, reference: `DP-TEST${i}`,
}));
const sourceKey = row => row.source==='data_import'?'data_import':'staff_internal';
function expected(filters,scope=['all']) {
  return fixtures.filter(r => (scope.includes('all')||scope.includes(r.location)) &&
    (!filters.kind||filters.kind==='all'||r.kind===filters.kind) &&
    (!filters.location||filters.location==='all'||r.location===filters.location) &&
    (!filters.archive||filters.archive==='all'||r.archived===(filters.archive==='archived')) &&
    (!filters.bookingDate||filters.bookingDate==='all'||r.date===filters.bookingDate) &&
    (!filters.performanceFrom||r.date>=filters.performanceFrom) && (!filters.performanceTo||r.date<=filters.performanceTo) &&
    (!filters.createdFrom||Date.parse(r.created)>=Date.parse(filters.createdFrom)) &&
    (!filters.createdToExclusive||Date.parse(r.created)<Date.parse(filters.createdToExclusive)) &&
    (!filters.createdBy||filters.createdBy==='all'||r.creator===filters.createdBy) &&
    (!filters.bookingStatus||filters.bookingStatus==='all'||r.status===filters.bookingStatus) &&
    (!filters.paymentStatus||filters.paymentStatus==='all'||r.payment===filters.paymentStatus) &&
    (!filters.attendance||filters.attendance==='all'||(filters.attendance==='awaiting'?!r.attendance:r.attendance===filters.attendance)) &&
    (!filters.seatingZone||filters.seatingZone==='all'||r.section===filters.seatingZone) &&
    (!filters.source||filters.source==='all'||sourceKey(r)===filters.source) &&
    (!filters.promo||filters.promo==='all'||(filters.promo==='none'?!r.promo:r.promo===filters.promo)) &&
    (!filters.addons?.length||filters.addons.includes(r.addon)) &&
    (!filters.hideCancelled||filters.bookingStatus==='cancelled'||filters.archive==='archived'||r.status!=='cancelled') &&
    (!filters.search||`${r.reference} ${r.name} person${fixtures.indexOf(r)}@example.invalid linked company`.toLowerCase().includes(filters.search.toLowerCase()))
  ).map(r=>r.id).sort();
}
const literal = value => "'"+JSON.stringify(value).replaceAll("'","''")+"'::jsonb";
(async()=>{
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table shows(id uuid primary key,date date,time time,venue text,name text,notes text);
    create table customers(id uuid primary key,first_name text,surname text,email text,mobile text);
    create table companies(id uuid primary key,trading_name text,legal_name text);
    create table show_tables(id uuid primary key,table_code text);
    create table promo_codes(id uuid primary key,code text);
    create table promo_redemptions(booking_id uuid,promo_code_id uuid);
    create table bookings(id uuid primary key,show_id uuid,customer_id uuid,company_id uuid,table_id uuid,
      booking_reference text,created_at timestamptz,guest_count integer,amount_paid numeric,balance_outstanding numeric,
      payment_status text,section text,booking_source text,booking_origin text,corporate_request_id uuid,
      archived_at timestamptz,attendance_response text,created_by_staff_id text,booking_status text,
      zone_entitlements jsonb,company_name text,notes text);
    insert into companies values('10000000-0000-0000-0000-000000000001','Linked Company','Linked Legal');
    insert into promo_codes values('10000000-0000-0000-0000-000000000002','SAVE');`);
  for (const [i,r] of fixtures.entries()) {
    const showNotes='__zingara_show_meta__:'+JSON.stringify({legacyId:`legacy-show-${i}`});
    await db.query('insert into shows values($1,$2,$3,$4,$5,$6)',[r.id,r.date,'18:00',r.location,'Performance',showNotes]);
    await db.query('insert into customers values($1,$2,$3,$4,$5)',[r.id,'Fictional',String(i).padStart(2,'0'),`person${i}@example.invalid`,'']);
    const notes='__zingara_booking_meta__:'+JSON.stringify({addons:[{id:r.addon,name:r.addon,quantity:1}]});
    await db.query(`insert into bookings values($1,$1,$1,'10000000-0000-0000-0000-000000000001',null,$2,$3,$4,$5,$6,$7,$8,$9,$10,null,$11,$12,$13,$14,'[]','Old Company',$15)`,
      [r.id,r.reference,r.created,i+1,i*10,i*20,r.payment.replaceAll('-','_'),r.section==='royal-booths'?'Private Booths':'Golden Circle',r.kind==='corporate'?'corporate-direct':'online',r.source,r.archived?'2026-12-20T00:00Z':null,r.attendance,r.creator,r.status,notes]);
    if(r.promo) await db.query("insert into promo_redemptions values($1,'10000000-0000-0000-0000-000000000002')",[r.id]);
  }
  let definition=fs.readFileSync('supabase/migrations/20261106001500_attendance_management_integration.sql','utf8');
  definition=definition.slice(definition.indexOf('create or replace function public.get_admin_booking_page'),definition.indexOf('$$;',definition.indexOf('create or replace function public.get_admin_booking_page'))+3);
  await db.exec(definition);
  await db.exec(fs.readFileSync('supabase/migrations/20261207100000_booking_addon_filter.sql','utf8'));
  const before=await db.query("select get_admin_booking_page(array['all'], $1,1,10000) result",[{kind:'all',show:'legacy-show-1',archive:'all',hideCancelled:false}]);
  assert.equal(before.rows[0].result.total,0,'Original legacy-identity defect must reproduce');
  await db.exec(fs.readFileSync(migration,'utf8'));
  const after=await db.query("select get_admin_booking_page(array['all'], $1,1,10000) result",[{kind:'all',show:'legacy-show-1',archive:'all',hideCancelled:false}]);
  assert.equal(after.rows[0].result.total,1);
  let checked=0;
  const cases=[];
  for(const kind of ['standard','corporate']) {
    const r=fixtures.find(r=>r.kind===kind&&!r.archived&&r.attendance==='confirmed');
    const dimensions=[{location:r.location},{bookingDate:r.date},{performanceFrom:r.date,performanceTo:r.date},
      {createdFrom:r.created,createdToExclusive:new Date(Date.parse(r.created)+86400000).toISOString()},
      {createdBy:r.creator},{bookingStatus:r.status},{paymentStatus:r.payment},{attendance:r.attendance},
      {seatingZone:r.section},{source:sourceKey(r)},{promo:r.promo||'none'},{addons:[r.addon]},
      {archive:'active'},{hideCancelled:true},{search:'fictional'}];
    for(let bits=0;bits<2**dimensions.length;bits++) {
      const filters={kind,archive:'all',hideCancelled:false};
      dimensions.forEach((d,i)=>{if(bits&(1<<i))Object.assign(filters,d);});cases.push({filters,scope:['all']});
    }
    for(const scope of [[],['cape-town'],['johannesburg'],['all']]) {
      for(const d of dimensions) cases.push({filters:{kind,archive:'all',hideCancelled:false,...d},scope});
      cases.push({filters:{kind,archive:'all',hideCancelled:false,location:'cape-town',bookingDate:'2027-01-10',performanceTo:'2026-12-16'},scope});
      for(const archive of ['active','archived','all'])for(const hideCancelled of [true,false])for(const status of ['all','cancelled','confirmed'])
        cases.push({filters:{kind,archive,hideCancelled,bookingStatus:status},scope});
    }
  }
  for(let start=0;start<cases.length;start+=128) {
    const batch=cases.slice(start,start+128);
    const sql=batch.map((c,i)=>`select ${i} index, get_admin_booking_page(array[${c.scope.map(s=>"'"+s+"'").join(',')}]::text[],${literal(c.filters)},1,10000) result`).join(' union all ');
    const result=await db.query(sql);
    for(const row of result.rows){const c=batch[row.index],ids=expected(c.filters,c.scope);assert.equal(row.result.total,ids.length,JSON.stringify(c));assert.deepEqual(row.result.ids.slice().sort(),ids,JSON.stringify(c));checked++;}
    if(start%8192===0)console.log(`Verified ${checked} combinations`);
  }
  for(const scope of [[],['cape-town'],['johannesburg'],['all']])for(const kind of ['standard','corporate']) {
    for(const sortKey of ['name','pax','amountPaid','balance','showDate','payment','section','source','table','createdAt'])for(const sortDirection of ['asc','desc']) {
      const f={kind,archive:'all',hideCancelled:false,sortKey,sortDirection};
      const full=(await db.query("select get_admin_booking_page($1,$2,1,10000) result",[scope,f])).rows[0].result;
      const joined=[];for(let page=1;page<=Math.ceil(full.total/3);page++)joined.push(...(await db.query("select get_admin_booking_page($1,$2,$3,3) result",[scope,f,page])).rows[0].result.ids);
      assert.deepEqual(joined,full.ids);assert.equal(new Set(joined).size,joined.length);checked++;
    }
    for(const search of ['Fictional','DP-TEST1','person1@example.invalid','linked company','definitely missing']) {
      const f={kind,archive:'all',hideCancelled:false,search};const r=(await db.query("select get_admin_booking_page($1,$2,1,10000) result",[scope,f])).rows[0].result;
      assert.deepEqual(r.ids.slice().sort(),expected(f,scope));checked++;
    }
  }
  console.log(JSON.stringify({passed:checked,allCompatibleSubsets:65536,scopeVariants:4,sortKeys:10,productionWrites:0}));
  await db.close();
})().catch(error=>{console.error(error);process.exitCode=1;});
