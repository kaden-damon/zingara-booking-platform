// Use the original route as an input, without importing the application,
// environment, client setup or any network code.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/app/api/admin/bookings/reconciliation/route.ts',import.meta.url),'utf8');
const ast = ts.createSourceFile('route.ts',source,ts.ScriptTarget.Latest,true);
const types = {
  p_actor_auth_user_id:'uuid', p_actor_staff_profile_id:'uuid', p_booking_reference:'text',
  p_expected_updated_at:'timestamp with time zone', p_reason:'text', p_request_id:'text',
  p_user_agent:'text', p_amount_paid:'numeric', p_total_amount:'numeric', p_components:'jsonb',
  p_operational_components:'jsonb', p_discount_amount:'numeric', p_source_ticket_amount:'numeric',
  p_source_gratuity_amount:'numeric', p_source_document:'text', p_guest_count:'integer',
  p_disposition:'text', p_expected_preview:'jsonb', p_preserve_unitemised_financials:'boolean',
  p_transfer_gratuity_to_bar_tab:'boolean', p_transfer_released_value_to_bar_tab:'boolean',
  p_expected_additional_amount:'numeric', p_payment_basis:'text', p_unit_amount:'numeric',
};
const route = new Map();
function visit(node) {
  if (ts.isVariableDeclaration(node) && ['requestMetadata','rpcName','parameters'].includes(node.name.getText())) {
    const key = node.name.getText();
    assert.ok(!route.has(key));
    route.set(key,node.initializer);
  }
  ts.forEachChild(node,visit);
}
visit(ast);

// Follow only the release's known selectors, never execute the expressions.
const conditions = {
  financial:'body.action === "financial"', attendance:'body.action === "guest-count"',
  buyout:'body.buyoutComponents', invoice:'hasLegacyInvoiceEvidence',
  components:'body.financialComponents || importedPaymentCorrection',
  preserve:'preserveFinancials', policy:'policyReduction', corporate:'isCorporateFixedTotal',
  retained:'hasRetainedValueTransfer', manual:'hasManualFinancialBasis',
  unpaid:'isUnpaidNativeReduction', increase:'reviewedNativeIncrease !== undefined',
};
function describe(...flags) {
  function choose(node) {
    while (ts.isConditionalExpression(node) || ts.isParenthesizedExpression(node)) {
      if (ts.isParenthesizedExpression(node)) { node=node.expression; continue; }
      const selector = Object.keys(conditions).find(key => conditions[key]===node.condition.getText());
      assert.ok(selector,'Unrecognised RPC route branch '+node.condition.getText());
      node = flags.includes(selector) ? node.whenTrue : node.whenFalse;
    }
    return node;
  }
  function keys(node) {
    const selected = choose(node);
    if (selected.getText()==='requestMetadata') return keys(route.get('requestMetadata'));
    assert.ok(ts.isObjectLiteralExpression(selected));
    return selected.properties.flatMap(property=>{
      if (ts.isSpreadAssignment(property)) return keys(property.expression);
      const key=property.name.getText();
      assert.ok(Object.hasOwn(types,key), 'Unknown parameter '+key);
      return key;
    });
  }
  const name=choose(route.get('rpcName')).text;
  assert.match(name,/^reconcile_[a-z_]+_atomic$/);
  const args=keys(route.get('parameters'));
  assert.equal(new Set(args).size,args.length);
  const sql=`select public.${name}(${args.map((key,i)=>key+' => $'+(i+1)).join(',')})`;
  return {name,args,sql};
}

export const branches = {
  financial:describe('financial'), operational:describe('financial','components'),
  buyout:describe('financial','buyout'), invoice:describe('financial','invoice'),
  guest:describe('attendance'), preserve:describe('attendance','preserve'),
  increase:describe('attendance','increase'), policy:describe('attendance','policy'),
  corporate:describe('attendance','corporate'), retained:describe('attendance','retained'),
  manual:describe('attendance','manual'), unpaid:describe('attendance','unpaid'),
};

export function asRole(pg,role,fn) {
  assert.ok(['service_role','anon','authenticated'].includes(role));
  return pg.transaction(async tx=>{
    await tx.exec('set local role '+role);
    return fn(tx);
  });
}

export function call(pg,branch,inputs) {
  const {args,sql}=branches[branch];
  assert.deepEqual(Object.keys(inputs).sort(),[...args].sort(),branch+' payload');
  return asRole(pg,'service_role',tx=>tx.query(sql,args.map(k=>inputs[k])));
}

export async function verifyDispatch(pg) {
  const {rows:signatures}=await pg.query(`select p.proname name,p.proargnames names,
    p.proargtypes::regtype[]::text[] types,p.pronargdefaults defaults,p.proconfig config,
    p.prosecdef definer,has_function_privilege('service_role',p.oid,'EXECUTE') service,
    has_function_privilege('anon',p.oid,'EXECUTE') anon,
    has_function_privilege('authenticated',p.oid,'EXECUTE') authenticated
    from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'reconcile%atomic'`);
  const known = new Set();
  for (const [branch,{name,args,sql}] of Object.entries(branches)) {
    const matches = signatures.filter(s=>s.name===name && s.names.length===args.length && args.every(k=>s.names.includes(k)));
    assert.equal(matches.length,1,branch+' must select exactly one signature');
    const [match]=matches;
    assert.deepEqual(match.types,match.names.map(key=>types[key]));
    assert.equal(match.defaults,0);
    assert.deepEqual(match.config,['search_path=public']);
    assert.deepEqual([match.definer,match.service,match.anon,match.authenticated],[true,true,false,false]);
    assert.ok(!known.has(match));
    known.add(match);
    // Ask PostgreSQL to resolve the actual named call with initially unknown
    // types. A same-arity ambiguity or unexpected coercion fails this probe.
    await asRole(pg,'service_role',async tx=>{
      await tx.exec('prepare fixture_call as '+sql);
      const {rows:[row]}=await tx.query(`select parameter_types::text[] types from pg_prepared_statements
                                         where name='fixture_call'`);
      assert.deepEqual(row.types,args.map(key=>types[key]));
      await tx.exec('deallocate fixture_call');
    });
    for (const role of ['anon','authenticated']) {
      await assert.rejects(asRole(pg,role,tx=>tx.query(sql,args.map(()=>null))),{code:'42501'});
    }
  }
  assert.equal(known.size,12);
  assert.deepEqual([branches.guest,branches.preserve,branches.increase].map(b=>b.args.length),[8,9,9]);
  assert.equal(branches.preserve.name,branches.increase.name);
  return {namedSignatures:known.size,deniedDirectCalls:known.size*2};
}
