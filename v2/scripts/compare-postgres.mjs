// Read the isolated, pre-enrolment fixture only. Run the actual filter function
// against in-memory PostgreSQL. No provider, credentials, real IDs or storage.
import assert from 'node:assert/strict';
import {readFileSync,lstatSync} from 'node:fs';
import {createRequire} from 'node:module';
import {db} from '../lib/db.ts';
import {register} from '../lib/register.ts';
import {isExactBookingReferenceSearch} from '@/lib/adminBookingList';

const {PGlite}=createRequire(import.meta.url)(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const fixture='.state/fixture.sqlite';
assert.equal(process.env.Z2_QA,'1');
assert.ok(lstatSync(fixture).isFile() && !(lstatSync(fixture).mode&0o077));
process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get().file,'');
store.prepare('ATTACH DATABASE ? AS original').run('file:'+fixture+'?mode=ro');
assert.equal(store.prepare('SELECT id FROM original.environment').get().id,'zingara-2-local');
assert.equal(store.prepare("SELECT 1 FROM original.sqlite_schema WHERE name LIKE 'auth_%'").get(),undefined);
assert.equal(store.prepare('SELECT 1 FROM original.bookings WHERE imported<>1').get(),undefined);
store.exec('BEGIN');
for(const table of ['shows','customers','bookings','receipts','tickets'])store.exec('INSERT INTO main.'+table+' SELECT * FROM original.'+table);
store.exec('COMMIT; DETACH DATABASE original');
store.exec(readFileSync('lib/indexes.sql','utf8'));
store.exec('PRAGMA query_only=ON');
const pg=new PGlite();
const migrations='../supabase/migrations/';
const sql=file=>readFileSync(migrations+file+'.sql','utf8');
const checks={cases:0,pages:0,rows:0,bookingAmounts:0,receipts:0,tickets:0,emptyScope:0};
const syntheticId=id=>'00000000-0000-0000-0000-'+String(id).padStart(12,'0');
async function load(table,select,map){
  const rows=store.prepare(select).all();
  for(let i=0;i<rows.length;i+=2000){
    const batch=rows.slice(i,i+2000).map(map);
    await pg.query('INSERT INTO '+table+' SELECT * FROM jsonb_populate_recordset(NULL::'+table+', $1::jsonb)',[JSON.stringify(batch)]);
  }
  assert.equal((await pg.query('SELECT count(*)::int n FROM '+table)).rows[0].n,rows.length);
}
async function compare(filter){
  const exact=isExactBookingReferenceSearch(filter.q??'');
  const args={kind:filter.kind??'all',location:filter.venue??'all',archive:exact?'all':filter.archived==='1'?'archived':'active',
    show:filter.show?'legacy-'+filter.show:'all',paymentStatus:filter.payment?.replaceAll('_','-')??'all',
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
  assert.ok(start>0);
  await pg.exec(source.slice(start,source.indexOf('$$;',start)+3));
  await pg.exec(sql('20261207100000_booking_addon_filter'));
  await pg.exec(sql('20261223183000_booking_filter_identity_parity'));
  const none=await pg.query("SELECT get_admin_booking_page(array[]::text[], $1,1,20) value",[{kind:'all',archive:'all',hideCancelled:false}]);
  assert.equal(none.rows[0].value.total,0); checks.emptyScope++;
  for(const archived of ['0','1']){
    await compare({archived});
    for(const kind of ['standard','corporate'])await compare({archived,kind});
    for(const venue of ['cape-town','johannesburg']){
      await compare({archived,venue});
      for(const zone of ['golden-circle','middle-ring','royal-booths','royal-balcony','buyout'])await compare({archived,venue,zone});
      for(const payment of ['deposit_paid','fully_paid','pending_payment','comp_vip','cancelled','refunded'])await compare({archived,venue,payment});
      const sample=store.prepare(`SELECT b.ref,b.show_id,b.payment FROM bookings b JOIN shows s ON s.id=b.show_id
        WHERE s.venue=? AND b.archived=? ORDER BY b.id DESC LIMIT 1`).get(venue,Number(archived));
      if(sample){
        await compare({archived,venue,show:String(sample.show_id),payment:sample.payment});
        await compare({archived:archived==='0'?'1':'0',venue,show:String(sample.show_id),payment:sample.payment,q:sample.ref.toLowerCase()});
        await compare({archived,venue:venue==='cape-town'?'johannesburg':'cape-town',show:String(sample.show_id)});
      }
    }
  }
  console.log('PASS',checks);
} catch(error){
  console.error('Offline PostgreSQL comparison stopped',error.code??error.name,error.name==='AssertionError'?error.message.slice(0,95):'Check the reduced schema and migration requirements.',checks);
  process.exitCode=1;
} finally {
  store.close();
  await pg.close();
}
