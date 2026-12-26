// Compare reconstructed release DDL with the read-only metadata capture. This
// inventory has no argument names, definitions, schema owners or policy bodies.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {releases,install} from './pg-release.mjs';

const root = new URL('../../', import.meta.url);
const observed = JSON.parse(readFileSync(new URL('local-evidence/schema-metadata.json', root)));
const ordered = values => [...(values ?? [])].sort();
const missingVersion = '20261112100000';
const release = '4e676c082700f5d6c8f780e2cd518d8e8aa71ec5';
const missingRls = [
  'show_tables','tickets','communication_batches','communications','waitlist_entries',
  'booking_lifecycle_events','ticket_validations','venue_tables','payments','bookings',
  'corporate_requests','customers',
];
const extraExecute = [
  'apple_wallet_booking_change_trigger/0','apple_wallet_show_change_trigger/0',
  'apple_wallet_ticket_change_trigger/0','prepare_payfast_checkout_attempt/2',
  'claim_email_communication_once/6','check_platform_rate_limit/4','ensure_booking_lifecycle_event_once/5',
];

async function checkHistory(pg) {
  // Check the complete release file set (including untracked additions) and
  // the caller/authority sources against the locally available revision.
  const git=(...args)=>execFileSync('git',args,{cwd:root,stdio:['ignore','pipe','pipe']});
  const names=git('ls-tree','-r','--name-only',release,'supabase/migrations').toString().trim().split('\n');
  const sources=releases();
  assert.deepEqual(sources.map(r=>'supabase/migrations/'+r.file),names);
  git('diff','--quiet','--no-ext-diff',release,'--','supabase/migrations',
    'src/app/api/admin/bookings/reconciliation/route.ts','src/lib/bookingOperationalAuthority.ts',
    'src/lib/guestReductionPolicy.ts','src/lib/bookingManagementPolicy.ts',
    'src/app/api/admin/xero/route.ts','src/lib/xero/access.ts','src/lib/xero/invoiceRequests.ts',
    'src/lib/xero/documentMath.ts','src/lib/xero/draftValidation.ts','src/lib/xero/xeroFoundation.test.ts',
    'src/app/api/admin/bookings/reassign-customer/route.ts','src/lib/auditTrail.ts','src/lib/zingaraAccess.ts',
    'src/app/api/admin/bookings/route.ts','src/lib/guestReductionServer.ts','src/lib/bookingAddons.ts',
    'src/lib/dietaryAddonOrdering.ts','src/lib/bookingMetadataDraft.ts',
    'src/app/api/admin/xero/credit-notes/route.ts','src/lib/xero/creditNotes.ts',
    'src/lib/xero/bookingInvoice.ts','src/lib/bookingFees.ts');
  const versions=sources.map(r=>r.version);
  assert.deepEqual(versions.filter(v => v !== missingVersion), observed.ledger);
  const file = 'supabase/migrations/20261112100000_p0_booking_payment_link_integrity.sql';
  const revision = '59a339aaf05d32bd8bf71fb9421ea327c3e91748';
  const original=git('show',revision+':'+file);
  assert.ok(original.equals(readFileSync(new URL(file, root))), 'Historical migration source changed');
  // Historical pg_get_functiondef fingerprints in the 24 November baseline
  // reconciliation. These are regression checks at two points in the source
  // sequence. Later DDL intentionally replaces the functions.
  const fingerprints = [
    {name:'reconcile_booking_financials_and_links_atomic', digest:'b970420bdc8d8f0c1d7368927884ffac'},
    {name:'reconcile_unpaid_native_guest_reduction_atomic', digest:'190fadc7a40336d50adbeb9f8ba76434'},
  ];
  const checked = [];
  const counts = await install(pg, async version => {
    if (![missingVersion,'20261124153000'].includes(version)) return;
    const {rows} = await pg.query(`select proname name, md5(pg_get_functiondef(oid)) digest
      from pg_proc where pronamespace='public'::regnamespace
        and proname in ($1,$2) order by proname`, fingerprints.map(f => f.name));
    assert.deepEqual(rows, fingerprints);
    checked.push(version);
  });
  assert.deepEqual(checked,[missingVersion,'20261124153000']);
  assert.deepEqual(counts,{versions:289,statements:2454,omitted:317});
  return {release:release.slice(0,8),...counts,historicalMatches:4,unresolvedLedger:missingVersion};
}

async function tables(pg) {
  // PG19 exposes NOT NULL in pg_constraint. The captured server omitted it.
  const {rows} = await pg.query(`
    select c.relname name, c.relrowsecurity rls,
      (select array_agg(i.relname::text) from pg_index j join pg_class i on i.oid=j.indexrelid
        where j.indrelid=c.oid) indexes,
      (select array_agg(conname::text) from pg_constraint k where k.conrelid=c.oid and k.contype<>'n') constraints,
      (select array_agg(tgname::text) from pg_trigger t where t.tgrelid=c.oid and not t.tgisinternal) triggers,
      (select count(*)::int from pg_policy p where p.polrelid=c.oid) policy_count,
      (select array_agg(r.rolname||':'||a.privilege)
        from pg_roles r cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) a(privilege)
        where r.rolname in ('anon','authenticated') and has_table_privilege(r.oid,c.oid,a.privilege)) grants
    from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r'`);
  assert.deepEqual(ordered(rows.map(t=>t.name)),ordered(observed.tables.map(t=>t.name)));
  const totals = {tables:rows.length, constraints:0, indexes:0, triggers:0, policies:0};
  const residual = [];
  for (const actual of rows) {
    const expected = observed.tables.find(t=>t.name===actual.name);
    for (const key of ['indexes','constraints','triggers']) {
      assert.deepEqual(ordered(actual[key]), ordered(expected[key]), actual.name+' '+key);
      totals[key] += actual[key]?.length ?? 0;
    }
    assert.equal(actual.policy_count, expected.policy_count);
    totals.policies += actual.policy_count;
    assert.equal(expected.rls,true);
    assert.equal(actual.rls,!missingRls.includes(actual.name),actual.name+' RLS');
    const grants = ordered(expected.grants);
    assert.deepEqual(ordered(actual.grants),grants.filter(g=>g.endsWith(':SELECT')));
    residual.push(...grants.filter(g=>!g.endsWith(':SELECT')).map(g=>actual.name+':'+g));
  }
  // Never copy extra table grants as a way to force the two sets to match.
  assert.deepEqual(ordered(residual),ordered(['booking_payment_links','shows'].flatMap(table=>
    ['anon','authenticated'].flatMap(role=>['TRUNCATE','TRIGGER','REFERENCES'].map(grant=>
      [table,role,grant].join(':'))))));
  return {...totals,rlsDifferences:missingRls.length,observedExtraGrants:residual.length};
}

async function functions(pg) {
  const {rows} = await pg.query(`select p.proname name,p.pronargs args,
    has_function_privilege('anon',p.oid,'EXECUTE') anon,
    has_function_privilege('authenticated',p.oid,'EXECUTE') authenticated,
    has_function_privilege('service_role',p.oid,'EXECUTE') service_role,
    p.prosecdef security_definer,p.provolatile volatile,p.prokind kind
    from pg_proc p where p.pronamespace='public'::regnamespace`);
  const key = f => [f.name,f.args,f.anon,f.authenticated,f.service_role,f.security_definer,f.volatile,f.kind].join(':');
  const identifier = f => f.name+'/'+f.args;
  const exceptions = observed.functions.filter(f=>extraExecute.includes(identifier(f)));
  assert.deepEqual(ordered(exceptions.map(identifier)),ordered(extraExecute));
  for (const f of exceptions) {
    assert.equal(f.anon || f.authenticated,false);
    assert.equal(f.service_role,!f.name.startsWith('apple_wallet_'));
  }
  const expected = observed.functions.map(f=>extraExecute.includes(identifier(f))
    ? {...f,anon:true,authenticated:true,service_role:true} : f);
  // Use a sorted multiset. Same-arity overloads must not collapse into one.
  assert.deepEqual(ordered(rows.map(key)),ordered(expected.map(key)));
  return {functions:rows.length,executeDifferences:exceptions.length};
}

export async function inspectRelease(pg) {
  const history = await checkHistory(pg);
  return {...history,...await tables(pg),...await functions(pg)};
}
