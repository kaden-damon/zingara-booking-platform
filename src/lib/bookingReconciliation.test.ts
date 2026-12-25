import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  getReconciledPaymentStatus,
  validateFinancialReconciliation,
  validateGuestCountReconciliation,
} from "./bookingReconciliation.ts";

async function source(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("financial reconciliation derives outstanding payment states", () => {
  assert.equal(getReconciledPaymentStatus(8880, 3300), "deposit_paid");
  assert.equal(getReconciledPaymentStatus(8880, 0), "pending_payment");
  assert.equal(getReconciledPaymentStatus(8880, 8880), "fully_paid");
});

test("financial reconciliation rejects invalid money and requires a reason", () => {
  assert.match(
    validateFinancialReconciliation({ amountPaid: 100, reason: "", totalAmount: 50 }) ?? "",
    /cannot exceed/,
  );
  assert.match(
    validateFinancialReconciliation({ amountPaid: -1, reason: "Correction", totalAmount: 50 }) ?? "",
    /negative/,
  );
  assert.match(
    validateFinancialReconciliation({ amountPaid: 0, reason: "", totalAmount: 50 }) ?? "",
    /required/,
  );
});

test("authorised price reductions preserve excess receipts without inventing allocations",()=>{
 assert.equal(validateFinancialReconciliation({amountPaid:99450,totalAmount:57460,reason:"Authorised Box Office booking adjustment.",allowPreservedOverpayment:true}),null);
 assert.equal(getReconciledPaymentStatus(57460,99450),"fully_paid");
 assert.match(validateFinancialReconciliation({amountPaid:99450,totalAmount:57460,reason:"Correction"})??"",/cannot exceed/);
 assert.match(validateFinancialReconciliation({amountPaid:-1,totalAmount:57460,reason:"Correction",allowPreservedOverpayment:true})??"",/negative/);
});

test("guest-count reconciliation requires positive whole pax and reason", () => {
  assert.match(
    validateGuestCountReconciliation({ guestCount: 2.5, reason: "Correction" }) ?? "",
    /whole number/,
  );
  assert.match(
    validateGuestCountReconciliation({ guestCount: 6, reason: "" }) ?? "",
    /required/,
  );
});

test("Box Office Manager and Super Admin receive the explicit permission only", async () => {
  const [access, migration] = await Promise.all([
    source("./zingaraAccess.ts"),
    source("../../supabase/migrations/20260902130000_phase_39_46_booking_reconciliation.sql"),
  ]);

  assert.match(access, /"box-office-manager"[\s\S]*"bookings:reconcile"/);
  assert.match(access, /"super-admin"[\s\S]*"bookings:reconcile"/);
  assert.doesNotMatch(
    access.slice(access.indexOf('"box-office-staff": ['), access.indexOf("concierge:")),
    /bookings:reconcile/,
  );
  assert.match(migration, /role\.name in \('Super Admin', 'Box Office Manager'\)/);
});

test("server route enforces reconciliation permission and active staff auth", async () => {
  const route = await source("../app/api/admin/bookings/reconciliation/route.ts");

  assert.match(route, /requireActiveStaff\(request\)/);
  assert.match(route, /canAmendBookingFinancials\(profile, permissions\)/);
  assert.match(route, /status: 403/);
});

test("approved active Box Office identities can amend without a role-wide accounting grant", async () => {
  const { default: ts } = await import("typescript");
  const { runInNewContext } = await import("node:vm");
  const { bookingOperationalStaffIds, hasBookingOperationalAuthority, canAmendBookingFinancials } = await import("./bookingOperationalAuthority.ts");
  const route = await source("../app/api/admin/bookings/reconciliation/route.ts");
  const ast = ts.createSourceFile("route.ts", route, ts.ScriptTarget.Latest, true);
  const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "canReconcile");
  assert.ok(declaration);
  const context = {
    exports: {} as { allowed: (profile: unknown) => boolean },
    hasBookingOperationalAuthority,
    canAmendBookingFinancials,
    getRolePermissions: (role: { permissions: string[] }) => role.permissions,
  };
  runInNewContext(ts.transpileModule(`${declaration.getText(ast)}\nexports.allowed=canReconcile;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, context);
  const profile = { active: true, roles: { permissions: ["bookings:manage"] } };
  for (const id of bookingOperationalStaffIds) {
    assert.equal(context.exports.allowed({ ...profile, id }), true);
    assert.equal(context.exports.allowed({ ...profile, id, active: false }), false);
    assert.equal(context.exports.allowed({ ...profile, id, roles: { permissions: [] } }), false);
  }
  assert.equal(context.exports.allowed({ ...profile, id: "unrelated" }), false);
  assert.equal(context.exports.allowed({ ...profile, id: "existing-manager", roles: { permissions: ["bookings:reconcile"] } }), true);
  const admin = await source("../app/admin/page.tsx");
  assert.match(admin, /const canReconcileBookings = hasPermission\([\s\S]*?\) \|\| \(canManageBookings && Boolean\(currentStaff\?\.operationalAuthority\)\)/);
});

test("financial mutation is atomic, stale-safe, and audited", async () => {
  const migration = await source("../../supabase/migrations/20260902130000_phase_39_46_booking_reconciliation.sql");

  assert.match(migration, /for update/);
  assert.match(migration, /BOOKING_REVISION_CHANGED/);
  assert.match(migration, /booking\.financial-reconciliation/);
  assert.match(migration, /before_values[\s\S]*after_values/);
});

test("approved imported corrections retain the agreed-total editor without mandatory staff reasons", async () => {
  const modal = await source("../app/admin/BookingReconciliationModal.tsx");
  assert.doesNotMatch(modal, /MoneyInput disabled=\{Boolean\(importedPaymentCorrection && !operational\)\}/);
  assert.match(modal, /!financialAuthority && <label[\s\S]*Reason for adjustment/);
  assert.match(modal, /financialAuthority \? "Authorised financial adjustment\."/);
});

test("unknown imported itemisation uses the existing audited correction without weakening receipt guards", async () => {
  const migration = await source("../../supabase/migrations/20261204100000_imported_unitemised_price_corrections.sql");
  assert.match(migration, /booking_origin is distinct from 'data_import'/);
  assert.match(migration, /p_amount_paid is distinct from b\.amount_paid and not imported_correction/);
  assert.match(migration, /booking_guest_reduction_basis\(b\.id,p_actor_staff_profile_id,p_actor_auth_user_id\)->>'preserveFinancials' is distinct from 'true'/);
  assert.doesNotMatch(migration, /(update|delete from|insert into) public\.(bookings|payments|legacy_booking_payment_evidence|payment_refunds)/i);
  assert.match(migration, /IMPORTED_PRICE_CORRECTION_FUNCTION_DRIFT/);
});

test("financial reconciliation preserves provider payments and legacy evidence", async () => {
  const migration = await source("../../supabase/migrations/20260902130000_phase_39_46_booking_reconciliation.sql");

  assert.doesNotMatch(migration, /update public\.payments/i);
  assert.doesNotMatch(migration, /delete from public\.payments/i);
  assert.doesNotMatch(migration, /(update|delete from) public\.legacy_booking_payment_evidence/i);
  assert.match(migration, /AMOUNT_PAID_BELOW_IMMUTABLE_EVIDENCE/);
});

test("payment link remains bounded to corrected authoritative outstanding", async () => {
  const [helper, route] = await Promise.all([
    source("./payment-links/customerPaymentLinks.ts"),
    source("../app/api/admin/bookings/payment-link/route.ts"),
  ]);

  assert.match(helper, /calculateOutstandingAmount\([\s\S]*row\.total_amount,[\s\S]*row\.amount_paid/);
  assert.match(route, /canAmendBookingFinancials\(staffProfile, permissions\)/);
});

test("guest-count edit relies on normal capacity enforcement", async () => {
  const migration = await source("../../supabase/migrations/20260902130000_phase_39_46_booking_reconciliation.sql");

  assert.match(migration, /update public\.bookings[\s\S]*guest_count = p_guest_count/);
  assert.doesNotMatch(migration, /historical_dineplan_(import|update)/);
  assert.doesNotMatch(migration, /set_config\(/);
});

test("fitting tables are preserved and undersized claims are released atomically", async () => {
  const migration = await source("../../supabase/migrations/20260902130000_phase_39_46_booking_reconciliation.sql");

  assert.match(migration, /v_table\.capacity < p_guest_count/);
  assert.match(migration, /update public\.show_tables[\s\S]*booking_id = null/);
  assert.match(migration, /floor_assignment_required/);
  assert.match(migration, /BOOKING_TABLE_STATE_INVALID/);
});

test("guest-count edits preserve all financial fields and ticket identity", async () => {
  const migration = await source("../../supabase/migrations/20260902130000_phase_39_46_booking_reconciliation.sql");
  const guestFunction = migration.slice(
    migration.indexOf("create or replace function public.reconcile_booking_guest_count_atomic"),
  );

  assert.doesNotMatch(guestFunction, /set[\s\S]{0,300}(total_amount|amount_paid|balance_outstanding|payment_status)\s*=/i);
  assert.doesNotMatch(guestFunction, /(update|delete from) public\.tickets/i);
  assert.match(guestFunction, /jsonb_set\(v_metadata, '\{partySize\}'/);
});

test("guest-count edits are audited with table and Floor queue state", async () => {
  const migration = await source("../../supabase/migrations/20260902130000_phase_39_46_booking_reconciliation.sql");

  assert.match(migration, /booking\.guest-count-reconciliation/);
  assert.match(migration, /'table_code'/);
  assert.match(migration, /'floor_assignment_required'/);
});
