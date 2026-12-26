// Read the isolated, pre-enrolment fixture only. Run the actual filter function
// against in-memory PostgreSQL. No provider, credentials, real IDs or storage.
import assert from 'node:assert/strict';
import {readFileSync,lstatSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {performance} from 'node:perf_hooks';
import {db} from '../lib/db.ts';
import {register} from '../lib/register.ts';
import {installBookingEdits} from '../lib/register-edits.ts';
import {isExactBookingReferenceSearch} from '@/lib/adminBookingList';

const {PGlite}=createRequire(import.meta.url)(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const fixture='.state/fixture.sqlite';
assert.equal(process.env.Z2_QA,'1');
assert.ok(lstatSync('.state').isDirectory() && !(lstatSync('.state').mode&0o077));
assert.ok(lstatSync(fixture).isFile() && !(lstatSync(fixture).mode&0o077));
for(const suffix of ['-wal','-shm','-journal'])assert.ok(!existsSync(fixture+suffix));
process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get().file,'');
store.prepare('ATTACH DATABASE ? AS original').run('file:'+fixture+'?mode=ro&immutable=1');
assert.equal(store.prepare('SELECT id FROM original.environment').get().id,'zingara-2-local');
assert.equal(store.prepare("SELECT 1 FROM original.sqlite_schema WHERE name LIKE 'auth_%'").get(),undefined);
assert.equal(store.prepare('SELECT 1 FROM original.bookings WHERE imported<>1').get(),undefined);
store.exec('BEGIN');
for(const table of ['shows','customers','bookings','receipts','tickets'])store.exec('INSERT INTO main.'+table+' SELECT * FROM original.'+table);
store.exec('COMMIT; DETACH DATABASE original');
store.exec(readFileSync('lib/indexes.sql','utf8'));
installBookingEdits(store);
store.exec('PRAGMA query_only=ON');
const pg=new PGlite();
const migrations='../supabase/migrations/';
const sql=file=>readFileSync(migrations+file+'.sql','utf8');
const checks={cases:0,pages:0,rows:0,bookingAmounts:0,receipts:0,tickets:0,emptyScope:0,pairedPages:0,pairedRows:0,
  roleDenials:0,scopeChecks:0};
const syntheticId=id=>'00000000-0000-0000-0000-'+String(id).padStart(12,'0');
// Warm, local query budgets for the projected fixture. No network, auth,
// rendering or cold-start allowance. The reference VM is a comparator only.
const limits={register:20,kind:20,venue:20,zone:30,payment:20,show:10,reference:15,
  source:30,status:20,performance:20,created:25,search:90};
const groups=new Map();
function family(filter,exact){
  if(exact)return 'reference';
  if(filter.q)return 'search';
  if(filter.createdFrom)return 'created';
  if(filter.performanceFrom)return 'performance';
  return ['show','zone','payment','status','source','kind','venue'].find(key=>filter[key])??'register';
}
function percentile(samples,p){
  const ordered=[...samples].sort((a,b)=>a-b);
  return ordered[Math.ceil(p*ordered.length)-1];
}
const summary=values=>({p50:+percentile(values,0.50).toFixed(3),p95:+percentile(values,0.95).toFixed(3)});
async function benchmark(){
  const result={};
  const failed=[];
  assert.equal(groups.size,Object.keys(limits).length);
  for(const [key,cases] of groups){
    const postgres=[],sqlite=[];
    const samples=Math.max(20,cases.length);
    for(let i=0;i<samples;i++){
      const {filter,args,pages,index}=cases[i%cases.length];
      const page=[1,Math.ceil(pages/2),pages][(i%cases.length+Math.floor(i/cases.length))%3];
      const params={...filter,page:String(page)};
      const start=performance.now();
      const legacy=(await pg.query("SELECT get_admin_booking_page(array['all'],$1,$2,20) value",[args,page])).rows[0].value;
      const split=performance.now();
      const next=register(params);
      const end=performance.now();
      postgres.push(split-start);
      sqlite.push(end-split);
      assert.equal(next.total,legacy.total,'Paired total mismatch in case '+index);
      assert.equal(next.rows.length,legacy.ids.length,'Paired row count mismatch in case '+index);
      assert.ok(next.rows.length<=20 && next.rows.every((row,j)=>syntheticId(row.id)===legacy.ids[j]),
        'Paired order mismatch in case '+index);
      checks.pairedPages++;
      checks.pairedRows+=next.rows.length;
    }
    result[key]={cases:cases.length,samples,postgresMs:summary(postgres),registerMs:summary(sqlite),limitP95ms:limits[key]};
    if(percentile(sqlite,0.95)>limits[key])failed.push(key);
  }
  console.log(JSON.stringify(result,null,2));
  assert.ok(!failed.length,'Register p95 above budget for '+failed.join(', '));
}
async function load(table,select,map){
  const rows=store.prepare(select).all();
  for(let i=0;i<rows.length;i+=2000){
    const batch=rows.slice(i,i+2000).map(map);
    await pg.query('INSERT INTO '+table+' SELECT * FROM jsonb_populate_recordset(NULL::'+table+', $1::jsonb)',[JSON.stringify(batch)]);
  }
  assert.equal((await pg.query('SELECT count(*)::int n FROM '+table)).rows[0].n,rows.length);
}
const signature='public.get_admin_booking_page(text[],jsonb,integer,integer)';
async function bookingPage(scope,filters={}){
  const args={kind:'all',archive:'all',hideCancelled:false,...filters};
  return (await pg.query('SELECT public.get_admin_booking_page($1::text[],$2::jsonb,1,10000) value',[scope,args])).rows[0].value;
}
async function verifyGrants(){
  const {rows:[fn]}=await pg.query(`SELECT prosecdef,proconfig,pg_get_function_identity_arguments(oid) args,
    NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) acl
      WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE') restricted
    FROM pg_proc WHERE oid=$1::regprocedure`,[signature]);
  assert.ok(fn.prosecdef && fn.restricted,'Expected a restricted SECURITY DEFINER register');
  assert.deepEqual(fn.proconfig,['search_path=public, pg_temp']);
  assert.equal(fn.args,'p_authorized_venues text[], p_filters jsonb, p_page integer, p_page_size integer');
  for(const role of ['anon','authenticated','service_role']){
    const {rows:[grant]}=await pg.query("SELECT has_function_privilege($1::name,$2::regprocedure,'EXECUTE') allowed",[role,signature]);
    assert.equal(grant.allowed,role==='service_role');
    if(!grant.allowed){
      await pg.exec('SET ROLE '+role);
      try{
        await assert.rejects(bookingPage(['all']),{code:'42501'});
        checks.roleDenials++;
      }finally{await pg.exec('RESET ROLE')}
    }
  }
}
async function verifyVenueScopes(){
  assert.equal((await pg.query('SELECT current_user AS caller')).rows[0].caller,'service_role');
  const venues=['cape-town','johannesburg'];
  for(const scope of [null,[],['unassigned']]){
    const result=await bookingPage(scope);
    assert.ok(!result.ids.length&&result.total===0&&result.archivedTotal===0&&!result.addonOptions.length);
    checks.emptyScope++;
  }
  for(const venue of venues){
    const other=venues.find(key=>key!==venue);
    const rows=store.prepare(`SELECT b.id,b.ref,b.archived,b.show_id FROM bookings b
      JOIN shows s ON s.id=b.show_id WHERE s.venue=? ORDER BY b.id DESC`).all(venue);
    const expected=new Set(rows.map(row=>syntheticId(row.id)));
    const archived=rows.filter(row=>row.archived).length;
    assert.ok(archived>0 && archived<rows.length && rows.length<=10000);
    const own=await bookingPage([venue]);
    assert.equal(own.total,expected.size);
    assert.equal(own.archivedTotal,archived);
    assert.ok(own.ids.length===expected.size && own.ids.every(id=>expected.delete(id)),'Venue scope mismatch');
    const sample=rows.find(row=>row.archived);
    const search=sample.ref.toLowerCase();
    const found=await bookingPage([venue],{search});
    assert.ok(found.total===1 && found.ids[0]===syntheticId(sample.id),'Expected a scoped historical match');
    checks.scopeChecks+=2;
    for(const filters of [{search},{location:venue},{show:'legacy-'+sample.show_id}]){
      const denied=await bookingPage([other],filters);
      assert.ok(denied.total===0 && !denied.ids.length,'Out-of-scope booking returned');
      checks.scopeChecks++;
    }
  }
}
async function compare(filter){
  const exact=isExactBookingReferenceSearch(filter.q??'');
  const args={kind:filter.kind??'all',location:filter.venue??'all',archive:exact?'all':filter.archived==='1'?'archived':'active',
    show:filter.show?'legacy-'+filter.show:'all',paymentStatus:filter.payment?.replaceAll('_','-')??'all',
    bookingStatus:filter.status?.replaceAll('_','-')??'all',source:filter.source??'all',
    performanceFrom:filter.performanceFrom,performanceTo:filter.performanceTo,
    createdFrom:filter.createdFrom?filter.createdFrom+'T00:00:00+02:00':undefined,
    createdToExclusive:filter.createdTo?new Date(Date.parse(filter.createdTo+'T00:00:00+02:00')+86400000).toISOString():undefined,
    seatingZone:filter.zone??'all',hideCancelled:false,search:filter.q??''};
  const expected=[];
  let total=0;
  for(let page=1;page===1||expected.length<total;page++){
    const result=(await pg.query("SELECT get_admin_booking_page(array['all'],$1,$2,10000) value",[args,page])).rows[0].value;
    total=result.total;
    assert.ok(result.ids.length || !total,'Unexpected empty reference page');
    expected.push(...result.ids);
    assert.ok(page<100);
  }
  const actual=[];
  const first=register(filter);
  for(let page=1;page<=first.pages;page++){
    const next=page===1?first:register({...filter,page:String(page)});
    actual.push(...next.rows.map(row=>syntheticId(row.id)));
    checks.pages++;
  }
  const index=checks.cases+1;
  assert.equal(first.total,total,'Total mismatch in case '+index);
  assert.equal(new Set(actual).size,total,'Repeated or missing IDs in case '+index);
  assert.equal(actual.length,total,'Length mismatch in case '+index);
  assert.ok(actual.every((id,i)=>id===expected[i]),'Order mismatch in case '+index);
  const key=family(filter,exact);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push({filter,args,pages:first.pages,index});
  checks.cases++; checks.rows+=total;
}
try{
  // Reduced schema mirrors the legacy fixture at scripts/check-booking-filter-consistency.cjs.
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE shows(id uuid PRIMARY KEY,date date,time time,venue text,name text,notes text);
    CREATE TABLE customers(id uuid PRIMARY KEY,first_name text,surname text,email text,mobile text);
    CREATE TABLE companies(id uuid PRIMARY KEY,trading_name text,legal_name text);
    CREATE TABLE show_tables(id uuid PRIMARY KEY,table_code text);
    CREATE TABLE promo_codes(id uuid PRIMARY KEY,code text);
    CREATE TABLE promo_redemptions(booking_id uuid,promo_code_id uuid);
    CREATE TABLE bookings(id uuid PRIMARY KEY,show_id uuid NOT NULL REFERENCES shows,customer_id uuid NOT NULL REFERENCES customers,
      company_id uuid,table_id uuid,booking_reference text UNIQUE,created_at timestamptz,guest_count integer,amount_paid numeric,
      balance_outstanding numeric,payment_status text,section text,booking_source text,booking_origin text,corporate_request_id uuid,
      archived_at timestamptz,attendance_response text,created_by_staff_id text,booking_status text,zone_entitlements jsonb,
      company_name text,notes text,total_amount numeric);
    CREATE TABLE payments(id int PRIMARY KEY, booking_id uuid REFERENCES bookings,amount numeric,fee numeric,status text);
    CREATE TABLE tickets(id int PRIMARY KEY, booking_id uuid REFERENCES bookings,status text);`);
  await load('shows','SELECT id,date,time,venue FROM shows',r=>({...r,id:syntheticId(r.id),name:'Performance',
    notes:'__zingara_show_meta__:'+JSON.stringify({legacyId:'legacy-'+r.id})}));
  await load('customers','SELECT id,name FROM customers',r=>({id:syntheticId(r.id),first_name:r.name,surname:''}));
  await load('bookings','SELECT * FROM bookings',r=>({
    id:syntheticId(r.id),show_id:syntheticId(r.show_id),customer_id:syntheticId(r.customer_id),booking_reference:r.ref,
    created_at:r.created,guest_count:r.guests,amount_paid:r.paid/100,balance_outstanding:r.balance/100,total_amount:r.total/100,
    payment_status:r.payment,section:r.zone,booking_source:r.source,booking_origin:JSON.parse(r.details).origin,
    corporate_request_id:JSON.parse(r.details).corporate?syntheticId(r.id):null,
    archived_at:r.archived?r.created:null,booking_status:r.status,zone_entitlements:JSON.parse(r.entitlements),
  }));
  await load('payments','SELECT * FROM receipts',r=>({...r,booking_id:syntheticId(r.booking_id),amount:r.amount/100,fee:r.fee===null?null:r.fee/100}));
  await load('tickets','SELECT * FROM tickets',r=>({...r,booking_id:syntheticId(r.booking_id)}));
  // Independent decimal conversion and per-record projection comparison. No data printed on mismatch.
  for(const [key,local,remote] of [
    ['bookingAmounts','SELECT id,total,paid,balance FROM bookings ORDER BY id',
      'SELECT id,(total_amount*100)::bigint AS total,(amount_paid*100)::bigint AS paid,(balance_outstanding*100)::bigint AS balance FROM bookings ORDER BY id'],
    ['receipts','SELECT id,booking_id,amount,fee,status FROM receipts ORDER BY id',
      'SELECT id,booking_id,(amount*100)::bigint AS amount,(fee*100)::bigint AS fee,status FROM payments ORDER BY id'],
    ['tickets','SELECT id,booking_id,status FROM tickets ORDER BY id','SELECT id,booking_id,status FROM tickets ORDER BY id'],
  ]){
    const rows=store.prepare(local).all();
    const other=(await pg.query(remote)).rows;
    assert.equal(rows.length,other.length);
    for (const [i,row] of rows.entries()){
      if(key==='bookingAmounts')row.id=syntheticId(row.id);
      else row.booking_id=syntheticId(row.booking_id);
      assert.ok(Object.entries(row).every(([name,value])=>value===null?other[i][name]===null:String(value)===String(other[i][name])),key+' projection mismatch');
    }
    checks[key]=rows.length;
  }
  const source=sql('20261106001500_attendance_management_integration');
  const start=source.indexOf('create or replace function public.get_admin_booking_page');
  const end=source.lastIndexOf('commit;');
  // Include the release REVOKE and GRANT. Stopping at the function body's
  // delimiter would leave default PUBLIC execution on this reduced fixture.
  assert.ok(start>0 && end>start);
  await pg.exec(source.slice(start,end));
  await pg.exec(sql('20261207100000_booking_addon_filter'));
  await pg.exec(sql('20261223183000_booking_filter_identity_parity'));
  await verifyGrants();
  await pg.exec('SET ROLE service_role');
  await verifyVenueScopes();
  for(const archived of ['0','1']){
    await compare({archived});
    for(const kind of ['standard','corporate'])await compare({archived,kind});
    for(const source of ['customer_public','staff_internal','data_import','corporate_conversion','legacy_unknown','other'])
      await compare({archived,source});
    for(const {status} of store.prepare('SELECT DISTINCT status FROM bookings ORDER BY status').all())
      await compare({archived,status});
    for(const venue of ['cape-town','johannesburg']){
      await compare({archived,venue});
      for(const zone of ['golden-circle','middle-ring','royal-booths','royal-balcony','buyout'])await compare({archived,venue,zone});
      for(const payment of ['deposit_paid','fully_paid','pending_payment','comp_vip','cancelled','refunded'])await compare({archived,venue,payment});
      const sample=store.prepare(`SELECT b.ref,b.show_id,b.payment,c.name,s.date,date(b.created,'+2 hours') created
        FROM bookings b JOIN shows s ON s.id=b.show_id JOIN customers c ON c.id=b.customer_id
        WHERE s.venue=? AND b.archived=? ORDER BY b.id DESC LIMIT 1`).get(venue,Number(archived));
      if(sample){
        await compare({archived,venue,performanceFrom:sample.date,performanceTo:sample.date});
        await compare({archived,venue,createdFrom:sample.created,createdTo:sample.created});
        await compare({archived,q:sample.name});
        await compare({archived,venue,q:sample.name});
        await compare({q:sample.ref.toLowerCase()});
        await compare({archived,venue,show:String(sample.show_id),payment:sample.payment});
        await compare({archived:archived==='0'?'1':'0',venue,show:String(sample.show_id),payment:sample.payment,q:sample.ref.toLowerCase()});
        await compare({archived,venue:venue==='cape-town'?'johannesburg':'cape-town',show:String(sample.show_id)});
      }
    }
  }
  // The exhaustive, untimed checks above warm both engines. Now time
  // page-for-page requests using each implementation's actual query path.
  await benchmark();
  await pg.exec('RESET ROLE');
  console.log('PASS',checks);
} catch(error){
  console.error('Offline PostgreSQL comparison stopped',error.code??error.name,error.name==='AssertionError'?error.message.slice(0,95):'Check the reduced schema and migration requirements.',checks);
  process.exitCode=1;
} finally {
  store.close();
  await pg.close();
}
