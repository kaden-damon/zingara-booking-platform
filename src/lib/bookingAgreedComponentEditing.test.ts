import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mapBookingAmendmentError } from "./bookingAmendmentErrors.ts";
import { validateOperationalFinancialComponents } from "./bookingOperationalAuthority.ts";

test("financial validation failures are actionable, not temporary server errors", () => {
  const invalid = mapBookingAmendmentError({ message: "FINANCIAL_RECONCILIATION_INVALID" });
  assert.equal(invalid?.status, 400);
  assert.match(invalid!.message, /add up to the booking total/);
  const refund = mapBookingAmendmentError({ message: "FINANCIAL_REFUND_IN_PROGRESS" });
  assert.equal(refund?.status, 409);
  assert.match(refund!.message, /refund review/);
  assert.equal(mapBookingAmendmentError({ message: "unknown database error" }), null);
});

test("balanced agreed charge reductions and bar reclassifications retain exact money", () => {
  const c = { ticketAmount: 58579.75, gratuityAmount: 8871.5, barTabAmount: 10500,
    otherAmount: 0, barGratuityAmount: 0, forfeitedAmount: 0,
    gratuityForfeitedAmount: 0, refundReviewAmount: 0, gratuityReviewAmount: 0, discountAmount: 0 };
  assert.equal(validateOperationalFinancialComponents(c, 77951.25), true);
  assert.equal(validateOperationalFinancialComponents({ ...c, barTabAmount: 0, otherAmount: 10000 }, 77451.25), true);
  assert.equal(validateOperationalFinancialComponents({ ...c, _agreedFinancialEdit: true }, 77951.25), false);
  assert.equal(validateOperationalFinancialComponents({ ...c, ticketAmount: 58579.751 }, 77951.25), false);
  assert.equal(validateOperationalFinancialComponents(c, 77950), false);
});

test("only explicit server-authorised component edits bypass the historical add-on floor", () => {
  const sql = readFileSync("supabase/migrations/20261209170000_agreed_component_charge_edits.sql", "utf8");
  assert.match(sql, /md5\(definition\) <> '3fc95ba49f44fa79c1149e2f4cdc8c58'/);
  assert.match(sql, /and not coalesce\(\(p_operational_components->''_agreedFinancialEdit''=''true''::jsonb/);
  assert.match(sql, /and addon_meta is null/);
  assert.match(sql, /has_booking_operational_authority/);
  assert.match(sql, /s.active and p.key=''bookings:reconcile''/);
  assert.match(sql, /p_operational_components:=p_operational_components-''_agreedFinancialEdit''/);
  assert.match(sql, /AGREED_COMPONENT_ALLOCATION_GUARD_NOT_FOUND/);
  const route = readFileSync("src/app/api/admin/bookings/reconciliation/route.ts", "utf8");
  assert.match(route, /validateOperationalFinancialComponents\(body.financialComponents/);
  assert.match(route, /p_operational_components: body.financialComponents\s*\? \{ \.\.\.canonicalOperationalFinancialComponents\(body.financialComponents\), _agreedFinancialEdit: true \}/);
  assert.match(route, /requestId: requestMetadata.p_request_id/);
});
