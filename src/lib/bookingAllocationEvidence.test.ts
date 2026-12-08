import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { getBookingFeeAmount, getPersistedBookingFeeAmount } from "./bookingFees.ts";
import { previewGuestReduction } from "./guestReductionPolicy.ts";

test("invoice/EFT and v2 prices never acquire an inferred legacy fee", () => {
  for (const m of [{ corporatePaymentBasis: "invoice-outstanding" }, { corporatePaymentBasis: "invoice-paid" },
    { pricingProvenance: { paymentMethod: "eft" } }, { pricingProvenance: { feePolicyVersion: "payment-method-v2" } }]) {
    assert.equal(getBookingFeeAmount(m, 21760), 0);
    assert.equal(getPersistedBookingFeeAmount("__zingara_booking_meta__:" + JSON.stringify(m), 21760), 0);
  }
  assert.equal(getBookingFeeAmount({ corporatePaymentBasis: "invoice-paid", pricingProvenance: { bookingFeeAmount: 10 } }, 21760), 10);
  assert.equal(getBookingFeeAmount({ corporatePaymentBasis: "invoice-paid", pricingProvenance: { bookingFeeAmount: "10" } }, 21760), 10);
  assert.equal(getBookingFeeAmount({}, 21760), 10);
});

test("verified 16-ticket Corporate allocation preserves separately forfeited gratuity", () => {
  const result = previewGuestReduction({ bookingKind: "corporate", performanceDate: "2026-12-09", performanceTime: "18:00",
    guestCount: 16, ticketAmount: 21760, gratuityAmount: 2720, barTabAmount: 0, otherAmount: 0,
    totalAmount: 24480, amountPaid: 24480, blockedReason: null }, 15, "review-refund", new Date("2026-12-08T12:23:54Z"));
  assert.ok(result);
  assert.deepEqual([result.ticketAmount, result.ticketGratuityAmount, result.forfeitedAmount, result.gratuityForfeitedAmount, result.otherAmount,
    result.totalRetainedValue, result.newOutstanding], [20400, 2550, 1360, 170, 0, 24480, 0]);
});

test("atomic basis rejects stale attendance-only components without overriding explicit agreements", () => {
  const migration = readFileSync(new URL("../../supabase/migrations/20261208180000_evidence_based_reduction_fees.sql", import.meta.url), "utf8");
  assert.match(migration, /not \(m \? 'valueAllocation' or m \? 'operationalFinancialAgreement'\)/);
  assert.match(migration, /corporate-fixed-total/);
  assert.match(migration, /Edit Agreed Price/);
  assert.match(migration, /feePolicyVersion.*payment-method-v2/);
});
