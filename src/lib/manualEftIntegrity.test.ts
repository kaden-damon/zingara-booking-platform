import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../../", import.meta.url);

async function source(path: string) {
  return readFile(new URL(path, root), "utf8");
}

const migrationPath =
  "supabase/migrations/20261006120000_go_daddy_false_eft_reversal_and_manual_eft_controls.sql";

test("manual receipt and false-entry writers keep their saved summary atomic", async () => {
  const sql = await source("supabase/migrations/20261202140000_manual_receipt_summary_consistency.sql");
  assert.match(sql, /record_manual_eft_payment_atomic/);
  assert.match(sql, /reverse_false_manual_payment_atomic/);
  assert.match(sql, /'amountPaid',v_new_amount_paid,'balanceDue',v_new_balance/);
  assert.match(sql, /MANUAL_SUMMARY_FUNCTION_DRIFT/);
  assert.doesNotMatch(sql, /(?:insert into|delete from|update) public\.(?:payments|payment_refunds|manual_eft_payment_evidence)/i);
});

test("manual entry corrections reuse the authorised editor without refunds or evidence deletion", async () => {
  const sql = await source("supabase/migrations/20261201220000_manual_payment_entry_corrections.sql");
  assert.match(sql, /receipt_count<>1/);
  assert.match(sql, /provider_transaction_id is null and provider_gross_amount is null/);
  assert.match(sql, /manual_payment_reversals/);
  assert.match(sql, /payment_reallocations/);
  assert.match(sql, /booking\.manual-payment-corrected/);
  assert.match(sql, /'refund_amount',0,'bar_credit_amount',0/);
  assert.match(sql, /'payment',to_jsonb\(receipt\)/);
  assert.doesNotMatch(sql, /(?:update|delete from) public\.(?:manual_eft_payment_evidence|legacy_booking_payment_evidence)/i);
  assert.doesNotMatch(sql, /(?:insert into|update|delete from) public\.payment_refunds/i);
});

test("imported total corrections preserve source receipts and replace rather than add", async () => {
  const sql = await source("supabase/migrations/20261202090000_imported_payment_total_corrections.sql");
  assert.match(sql, /b\.booking_origin='data_import'/);
  assert.match(sql, /p_amount_paid<receipt_sum/);
  assert.match(sql, /provider_transaction_id is not null/);
  assert.match(sql, /booking\.imported-payment-corrected/);
  assert.match(sql, /'replacesImportedTotal',true/);
  assert.doesNotMatch(sql, /(?:insert into|update|delete from) public\.(?:payments|legacy_booking_payment_evidence|manual_eft_payment_evidence|payment_refunds)/i);
  const modal = await source("src/app/admin/BookingReconciliationModal.tsx");
  assert.match(modal, /Record Additional Payment/);
  assert.match(modal, /Correct Payment Details/);
});

test("manual EFT evidence and reversals are immutable and service-role only", async () => {
  const sql = await source(migrationPath);
  assert.match(sql, /create table if not exists public\.manual_eft_payment_evidence/);
  assert.match(sql, /create table if not exists public\.manual_payment_reversals/);
  assert.match(sql, /before update or delete on public\.manual_eft_payment_evidence/);
  assert.match(sql, /before update or delete on public\.manual_payment_reversals/);
  assert.match(sql, /revoke all on table public\.manual_eft_payment_evidence from public, anon, authenticated/);
  assert.match(sql, /revoke all on table public\.manual_payment_reversals from public, anon, authenticated/);
});

test("EFT recording keeps structured bank evidence and the existing non-operational confirmation", async () => {
  const sql = await source(migrationPath);
  const route = await source("src/app/api/admin/bookings/mark-paid/route.ts");
  const page = await source("src/app/admin/BookingReconciliationModal.tsx");

  assert.match(sql, /p_amount_received numeric/);
  assert.match(sql, /p_received_on date/);
  assert.match(sql, /p_bank_reference text/);
  assert.match(sql, /p_evidence_note text/);
  assert.match(sql, /p_confirmed boolean/);
  assert.match(sql, /permission\.key = 'bookings:reconcile'/);
  assert.match(sql, /p_received_on > \(v_now at time zone 'Africa\/Johannesburg'\)::date/);
  assert.match(sql, /p_received_on::timestamp at time zone 'Africa\/Johannesburg'/);
  assert.match(sql, /MANUAL_EFT_EXCEEDS_OUTSTANDING/);
  assert.match(sql, /MANUAL_EFT_REFERENCE_DUPLICATE/);
  assert.match(route, /canAmendBookingFinancials\(auth\.staffProfile, getRolePermissions\(role\)\)/);
  const authority = await source("src/lib/bookingOperationalAuthority.ts");
  assert.match(authority, /permissions\.includes\("bookings:reconcile"\)/);
  assert.match(authority, /permissions\.includes\("bookings:manage"\) && hasBookingOperationalAuthority\(staff\)/);
  assert.match(route, /amountReceived/);
  assert.match(route, /bankReference/);
  assert.match(route, /receivedOn/);
  assert.match(route, /evidenceNote/);
  assert.match(page, /A proof of payment[\s\S]+is not proof that the money was received/);
  assert.match(page, /I confirm[\s\S]+bank reference/);
  assert.match(page, /This will reduce the booking&apos;s outstanding balance/);
});

test("named Box Office staff record payments without price reconstruction or extra acknowledgement", async () => {
  const route = await source("src/app/api/admin/bookings/mark-paid/route.ts");
  const modal = await source("src/app/admin/BookingReconciliationModal.tsx");
  assert.match(route, /hasBookingOperationalAuthority\(auth\.staffProfile\)/);
  assert.match(route, /!operationalAuthority && body\.confirmed !== true/);
  assert.match(route, /Verified EFT recorded through authorised Box Office payment controls/);
  assert.match(modal, /!props\.operationalAuthority && <>/);
  assert.match(modal, /onClick=\{props\.onRecordPayment\}/);
  assert.doesNotMatch(route, /financialComponents|reconcile_booking_financials|booking_guest_reduction_basis/);
  assert.match(route, /bankReference\.length < 3/);
  assert.match(route, /record_manual_eft_payment_fee_aware_atomic/);
});

test("manual EFT supports deposits, balances and retry-safe full settlement", async () => {
  const sql = await source(migrationPath);
  assert.match(sql, /v_new_amount_paid := round\(coalesce\(v_booking\.amount_paid, 0\) \+ p_amount_received, 2\)/);
  assert.match(sql, /when v_new_balance <= 0\.01[\s\S]+fully_paid/);
  assert.match(sql, /else 'deposit_paid'/);
  assert.match(sql, /when coalesce\(v_booking\.amount_paid, 0\) > 0 then 'balance'/);
  assert.match(sql, /request_id = trim\(p_idempotency_key\)/);
  assert.match(sql, /insert into public\.payments/);
  assert.doesNotMatch(
    sql.slice(sql.indexOf("create or replace function public.record_manual_eft_payment_atomic"), sql.indexOf("create or replace function public.reverse_false_manual_payment_atomic")),
    /update public\.payments/,
  );
});

test("false-payment reversal preserves booking identity, entitlement and ticket state", async () => {
  const sql = await source(migrationPath);
  const reversal = sql.slice(sql.indexOf("create or replace function public.reverse_false_manual_payment_atomic"));
  assert.match(reversal, /original_payment_snapshot/);
  assert.match(reversal, /'booking\.manual-payment-reversed'/);
  assert.match(reversal, /update public\.payments set payment_status='cancelled'/);
  assert.match(reversal, /set amount_paid=v_new_amount_paid,balance_outstanding=v_new_balance/);
  assert.doesNotMatch(reversal, /insert into public\.bookings/);
  assert.doesNotMatch(reversal, /update public\.tickets/);
  assert.doesNotMatch(reversal, /update public\.booking_payment_links/);
  const bookingUpdate = reversal.slice(
    reversal.indexOf("update public.bookings"),
    reversal.indexOf("insert into public.audit_events"),
  );
  assert.doesNotMatch(bookingUpdate, /guest_count|section|show_id|table_id|booking_status/);
  assert.doesNotMatch(reversal, /communications|send|email|sms|push/i);
});

test("unstructured payment endpoints cannot create manual paid evidence", async () => {
  const route = await source("src/app/api/admin/payments/route.ts");
  const migration = await source(migrationPath);
  assert.match(route, /STRUCTURED_MANUAL_EFT_REQUIRED/);
  assert.match(route, /unchangedSuccessfulManualPayment/);
  assert.match(route, /incomingPaymentStatus === existingPayment\.payment_status/);
  assert.match(route, /Record manual EFT payments through the evidence-backed payment control/);
  assert.match(migration, /revoke execute on function public\.mark_booking_paid_atomic/);
  assert.match(migration, /revoke execute on function public\.record_expired_corporate_payment_atomic/);
});

test("new-policy EFT removes the configured fee atomically without repricing history", async () => {
  const [route, migration] = await Promise.all([
    source("src/app/api/admin/bookings/mark-paid/route.ts"),
    source("supabase/migrations/20261106160000_corporate_buyout_pricing_corrections.sql"),
  ]);
  assert.match(route, /record_manual_eft_payment_fee_aware_atomic/);
  assert.match(migration, /feePolicyVersion' = 'payment-method-v1'/);
  assert.match(migration, /payment\.method::text = 'payfast'/);
  assert.match(migration, /record_manual_eft_payment_atomic\(/);
  assert.match(migration, /Configured Booking Fee removed because payment was recorded by EFT/);
});

test("PayFast remains independently guarded by successful provider completion", async () => {
  const itn = await source("src/app/api/payfast/itn/route.ts");
  assert.match(itn, /payment_status/);
  assert.match(itn, /COMPLETE/);
  assert.match(itn, /confirm_payfast_payment_core/);
});
