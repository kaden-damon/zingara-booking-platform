// Install the full performance policy release in disposable PostgreSQL with
// synthetic surrounding tables. Issuance here does not imply admission.
// The isolated Arrivals decision separately requires settlement on NYE.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const {PGlite}=createRequire(import.meta.url)(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const migration=new URL('../../supabase/migrations/20261026193000_p0_performance_payment_policy.sql',import.meta.url);
const core=readFileSync(new URL('202606170001_phase_1_core_schema.sql',migration),'utf8');
const pg=new PGlite();
const [cape,joburg,regular,manager,reader,disabled,role,prior,standard,unpaid]=Array.from({length:10},()=>randomUUID());
const sql=async(statement,parameters=[]) => (await pg.query(statement,parameters)).rows;
const first=async(...args)=>(await sql(...args))[0];
const checks={readbacks:0,denials:0};
const equal=(actual,expected)=>{assert.deepEqual(actual,expected); checks.readbacks++;};
async function reject(promise,reason){
  await assert.rejects(promise,typeof reason==='string'?{code:'P0001',message:reason}:reason);
  checks.denials++;
}
function book(id,show,paid,choice){
  const notes='__zingara_booking_meta__:'+JSON.stringify({paymentOption:choice});
  const payment=paid===2500?'fully_paid':paid?'deposit_paid':'pending_payment';
  return sql(`INSERT INTO bookings(id,show_id,guest_count,total_amount,amount_paid,balance_outstanding,payment_status,notes)
    VALUES ($1,$2,2,2500,$3,$4,$5,$6)`,[id,show,paid,2500-paid,payment,notes]);
}
const agreement=id=>first(`SELECT show_id,guest_count,amount_paid::int,payment_policy_snapshot
  FROM bookings WHERE id=$1`,[id]);
const configure=(staff,policy='full-payment-only',at=null)=>first(`
  SELECT public.set_show_custom_pricing_and_payment_policy_atomic($1,false,'{}',$2,$3,$4) result`,
  [regular,policy,at,{staffProfileId:staff}]);
try{
  for(const name of ['payment_status','ticket_status']){
    const start=core.indexOf('create type '+name+' as enum (');
    const end=core.indexOf(');',start);
    assert.ok(start>=0 && end>start);
    await pg.exec(core.slice(start,end+2));
  }
  await pg.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE staff_profiles(id uuid PRIMARY KEY,role_id uuid,active boolean,full_name text);
    CREATE TABLE permissions(id uuid PRIMARY KEY,key text UNIQUE);
    CREATE TABLE role_permissions(role_id uuid,permission_id uuid REFERENCES permissions);
    CREATE TABLE shows(id uuid PRIMARY KEY,venue text NOT NULL,date date NOT NULL);
    CREATE TABLE show_pricing_configurations(show_id uuid PRIMARY KEY REFERENCES shows,enabled boolean,
      zone_prices jsonb,changed_by_staff_id uuid REFERENCES staff_profiles,changed_by_name text,updated_at timestamptz);
    CREATE TABLE bookings(id uuid PRIMARY KEY,show_id uuid NOT NULL REFERENCES shows,guest_count int,
      total_amount numeric,amount_paid numeric,balance_outstanding numeric,payment_status payment_status NOT NULL,notes text);
    CREATE TABLE tickets(id uuid PRIMARY KEY,booking_id uuid NOT NULL REFERENCES bookings,ticket_status ticket_status NOT NULL);
    CREATE TABLE audit_events(action text,actor_auth_user_id uuid,actor_location_scope text[],actor_name text,
      actor_role text,actor_staff_profile_id uuid REFERENCES staff_profiles,after_values jsonb,before_values jsonb,
      changed_fields text[],entity_id uuid,entity_location text,entity_reference text,entity_type text,
      outcome text,reason text,source_area text);`);
  await sql(`INSERT INTO shows VALUES ($1,'cape-town','2026-12-31'),($2,'johannesburg','2026-12-31'),
    ($3,'cape-town','2027-01-15')`,[cape,joburg,regular]);
  await sql(`INSERT INTO staff_profiles VALUES ($1,$2,true,'QA Manager'),($3,$4,true,'QA Reader'),
    ($5,$2,false,'QA Inactive')`,[manager,role,reader,randomUUID(),disabled]);
  await sql("INSERT INTO permissions VALUES ($1,'settings:manage')",[randomUUID()]);
  await sql('INSERT INTO role_permissions SELECT $1,id FROM permissions',[role]);
  await book(prior,cape,800,'deposit');
  await pg.exec(readFileSync(migration,'utf8'));
  equal(await first(`SELECT count(*)::int activated FROM show_pricing_configurations
    WHERE payment_policy='full-payment-only' AND show_id IN ($1,$2)`,[cape,joburg]),{activated:2});
  equal(await first("SELECT count(*)::int n FROM audit_events WHERE action='show.payment-policy-activated'"),{n:2});
  equal((await sql(`SELECT tgname FROM pg_trigger WHERE tgenabled='O' AND NOT tgdeferrable AND NOT tgisinternal
      AND tgrelid IN ('bookings'::regclass,'tickets'::regclass) ORDER BY tgname`)).map(t=>t.tgname),
    ['bookings_performance_payment_policy_guard','tickets_full_payment_policy_guard']);
  await reject(sql("UPDATE show_pricing_configurations SET payment_policy='unknown'"),
    {code:'23514',constraint:'show_pricing_configurations_payment_policy_check'});
  await reject(sql("UPDATE bookings SET payment_policy_snapshot='standard'"),
    {code:'23514',constraint:'bookings_payment_policy_snapshot_check'});

  // Existing agreements keep their snapshot. Increasing the party or
  // moving onto a full-only show invokes the new commercial guards.
  const saved={show_id:cape,guest_count:2,amount_paid:800,payment_policy_snapshot:null};
  equal(await agreement(prior),saved);
  await sql('UPDATE bookings SET notes=notes WHERE id=$1',[prior]);
  await reject(sql('UPDATE bookings SET guest_count=3 WHERE id=$1',[prior]),'FULL_PAYMENT_POLICY_AMENDMENT_REQUIRED');
  equal(await agreement(prior),saved);
  await book(standard,regular,1100,'deposit');
  await sql("INSERT INTO tickets VALUES ($1,$2,'valid')",[randomUUID(),standard]);
  await reject(sql('UPDATE bookings SET show_id=$1 WHERE id=$2',[joburg,standard]),'FULL_PAYMENT_ONLY');
  equal(await agreement(standard),{...saved,show_id:regular,amount_paid:1100});
  await reject(book(randomUUID(),cape,1100,'deposit'),'FULL_PAYMENT_ONLY');
  await reject(book(randomUUID(),joburg,2499.99,'full'),'FULL_PAYMENT_ONLY');
  await book(unpaid,joburg,0,'full');
  equal(await agreement(unpaid),{...saved,show_id:joburg,amount_paid:0,payment_policy_snapshot:'full-payment-only'});
  await reject(sql("UPDATE bookings SET payment_status='fully_paid' WHERE id=$1",[unpaid]),'FULL_PAYMENT_VERIFICATION_REQUIRED');
  for(const status of ['issued','valid','checked_in'])
    await reject(sql('INSERT INTO tickets VALUES ($1,$2,$3)',[randomUUID(),unpaid,status]),'FULL_PAYMENT_REQUIRED_BEFORE_TICKET_ISSUANCE');
  await sql("INSERT INTO tickets VALUES ($1,$2,'void')",[randomUUID(),unpaid]);
  const activate="UPDATE tickets SET ticket_status='valid' WHERE booking_id=$1";
  await reject(sql(activate,[unpaid]),'FULL_PAYMENT_REQUIRED_BEFORE_TICKET_ISSUANCE');
  // A valid first operation cannot survive a rejected second one in the same transaction.
  await pg.exec('BEGIN');
  try{
    await sql("UPDATE tickets SET ticket_status='checked_in' WHERE booking_id=$1",[standard]);
    await reject(sql(activate,[unpaid]),'FULL_PAYMENT_REQUIRED_BEFORE_TICKET_ISSUANCE');
  }finally{await pg.exec('ROLLBACK')}
  equal(await sql('SELECT ticket_status FROM tickets WHERE booking_id=$1',[standard]),[{ticket_status:'valid'}]);
  equal(await sql('SELECT ticket_status FROM tickets WHERE booking_id=$1',[unpaid]),[{ticket_status:'void'}]);
  const settle="UPDATE bookings SET amount_paid=2500,balance_outstanding=0,payment_status='fully_paid' WHERE id=$1";
  await sql(settle,[unpaid]);
  await sql(activate,[unpaid]);
  equal(await sql('SELECT ticket_status FROM tickets WHERE booking_id=$1',[unpaid]),[{ticket_status:'valid'}]);

  // Run the release security-definer RPC, including staff checks and
  // optimistic revision. The fixture owner seeds the surrounding tables.
  for(const name of ['anon','authenticated','service_role']){
    await pg.exec('SET ROLE '+name);
    try{
      if(name!=='service_role'){
        await reject(configure(manager),{code:'42501'});
        continue;
      }
      for(const staff of [reader,disabled,randomUUID()])await reject(configure(staff),'SHOW_PRICING_PERMISSION_REQUIRED');
      await reject(configure(manager,'unknown'),'INVALID_PAYMENT_POLICY');
      const {result}=await configure(manager);
      equal(result.paymentPolicy,'full-payment-only');
      await reject(configure(manager,'standard'),'STALE_SHOW_PRICING_STATE');
      equal((await configure(manager,'full-payment-only',result.updatedAt)).result,result);
    }finally{await pg.exec('RESET ROLE')}
  }
  equal(await first("SELECT count(*)::int n FROM audit_events WHERE actor_staff_profile_id=$1 AND action='show.commercial-policy-updated'",[manager]),{n:1});
  equal(await agreement(standard),{...saved,show_id:regular,amount_paid:1100});
  await reject(book(randomUUID(),regular,1100,'deposit'),'FULL_PAYMENT_ONLY');
  await sql(settle,[standard]);
  await sql('UPDATE bookings SET show_id=$1 WHERE id=$2',[cape,standard]);
  equal(await agreement(standard),{...saved,amount_paid:2500,payment_policy_snapshot:'full-payment-only'});
  console.log('PASS disposable performance policy',checks);
}catch(error){
  console.error('Policy comparison failed',error.code??error.name,error.message.slice(0,180),checks);
  process.exitCode=1;
}finally{
  await pg.close();
}
