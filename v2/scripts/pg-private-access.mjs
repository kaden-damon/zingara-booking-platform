// Private Z2 database boundary. Never execute against a supplied connection.
// Compare the untouched 1.0 catalogue first. Only the private fixture receives
// this policy. Its service RPC surface is checked independently below.
import assert from 'node:assert/strict';
import {assertFixture} from './pg-release.mjs';
import {asRole} from './pg-dispatch.mjs';

const privileges=`
  revoke create on schema public from public, anon, authenticated;
  revoke all on all tables in schema public from public, anon, authenticated;
  revoke all on all sequences in schema public from public, anon, authenticated;
  grant select on public.shows to anon, authenticated;
  alter default privileges revoke execute on functions from public;
  do $access$
  declare obj record;
  begin
    for obj in select oid::regclass as relation from pg_class
      where relnamespace='public'::regnamespace and relkind in ('r','p') and not relrowsecurity
    loop
      execute format('alter table %s enable row level security',obj.relation);
    end loop;
    -- Keep the service's existing effective rights when removing inherited
    -- PUBLIC execution. Wallet triggers have no supported direct caller.
    for obj in select oid::regprocedure as signature,
        has_function_privilege('service_role',oid,'execute') as service,
        proname in ('apple_wallet_show_change_trigger','apple_wallet_ticket_change_trigger',
          'apple_wallet_booking_change_trigger') as wallet
      from pg_proc where pronamespace='public'::regnamespace
        and (has_function_privilege('anon',oid,'execute')
          or has_function_privilege('authenticated',oid,'execute'))
    loop
      execute format('revoke all on function %s from public, anon, authenticated',obj.signature);
      if obj.wallet then
        execute format('revoke all on function %s from service_role',obj.signature);
      elsif obj.service then
        execute format('grant execute on function %s to service_role',obj.signature);
      end if;
    end loop;
  end $access$;
`;

async function posture(tx){
  const {rows:[r]}=await tx.query(`
    with clients as (select * from pg_roles where rolname in ('anon','authenticated')),
    relations as (select * from pg_class where relnamespace='public'::regnamespace),
    functions as (select * from pg_proc where pronamespace='public'::regnamespace)
    select
      (select count(*)::int from relations where relkind in ('r','p') and relrowsecurity) protected,
      (select count(*)::int from relations where relkind in ('r','p') and not relrowsecurity) missing,
      (select count(*)::int from clients c where c.rolsuper or c.rolbypassrls or c.rolcreaterole or
        has_schema_privilege(c.oid,'public','create')) privileged,
      (select count(*)::int from clients c,relations t where t.relkind in ('r','p','v','m','f') and
        (has_table_privilege(c.oid,t.oid,'insert,update,delete,references,trigger,truncate')
        or has_any_column_privilege(c.oid,t.oid,'insert,update,references')
        or has_any_column_privilege(c.oid,t.oid,'select')<>(t.oid='public.shows'::regclass))) excess,
      (select count(*)::int from clients c,relations t where t.relkind='S'
        and has_sequence_privilege(c.oid,t.oid,'usage,select,update')) sequences,
      (select count(*)::int from clients c,functions f where has_function_privilege(c.oid,f.oid,'execute')) rpc,
      (select count(*)::int from functions f where has_function_privilege('service_role',f.oid,'execute')) service,
      (select count(*)::int from functions f where f.proname in ('apple_wallet_show_change_trigger',
        'apple_wallet_ticket_change_trigger','apple_wallet_booking_change_trigger')
        and has_function_privilege('service_role',f.oid,'execute')) wallet`);
  return r;
}

export async function applyPrivateAccess(pg){
  assertFixture(pg);
  return pg.transaction(async tx=>{
    const before=await posture(tx);
    await tx.exec(privileges);
    const after=await posture(tx);
    assert.deepEqual(after,{protected:146,missing:0,privileged:0,excess:0,sequences:0,
      rpc:0,service:before.service-before.wallet,wallet:0});
    return after;
  });
}

export async function assertPrivateAccess(pg){
  assertFixture(pg);
  const after=await posture(pg);
  assert.deepEqual(after,{protected:146,missing:0,privileged:0,excess:0,sequences:0,
    rpc:0,service:after.service,wallet:0});
  return after;
}

export async function verifyPrivateAccess(pg){
  assertFixture(pg);
  await assert.rejects(applyPrivateAccess({}),/disposable/);
  // Reproduce the twelve observed ACL entries on empty fixture relations only.
  await pg.exec('grant truncate, references, trigger on public.shows, public.booking_payment_links to anon, authenticated');
  const before=await posture(pg);
  assert.equal(before.missing,12);
  assert.equal(before.excess,4);
  assert.equal(before.wallet,3);
  const after=await applyPrivateAccess(pg);
  assert.deepEqual(await applyPrivateAccess(pg),after);
  const {rows:tables}=await pg.query(`select format('%I.%I','public',relname) label from pg_class
    where relnamespace='public'::regnamespace and relkind='r' and relname<>'shows'
      and relname ~ '(scam|attachment|evidence|audit_event|staff_profile|customer|ticket|payment|booking|xero)' order by relname`);
  assert.ok(tables.length>20);
  for(const role of ['anon','authenticated']){
    for(const {label} of tables){
      await assert.rejects(asRole(pg,role,tx=>tx.query('select 1 from '+label+' limit 0')),{code:'42501'});
    }
  }
  return {...after,removedClientExecutions:before.rpc,privateReadDenials:tables.length*2};
}
