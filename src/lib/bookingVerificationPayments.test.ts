import assert from "node:assert/strict";
import test from "node:test";
import { bookingVerificationBadges, projectBookingVerification } from "./bookingVerification";
import { verificationReceiptsMatch } from "./bookingVerificationRecords";
import type { DocumentPayment } from "./bookingFinancialDocument";
const receipt: DocumentPayment = { id: "fictional-payment", amount: 3000, method: "payfast", payment_status: "fully_paid", payment_type: "full_payment", processed_at: "2026-12-25T00:00:00Z", provider_gross_amount: 3010, provider_transaction_id: "fictional-provider", reference: "FICTIONAL" };
const booking = { booking_status: "confirmed", payment_status: "fully_paid", total_amount: 3000, amount_paid: 3000, balance_outstanding: 0, archived_at: null };
const project = (changes = {}) => projectBookingVerification({ booking: { ...booking, ...changes }, tickets: [{ ticket_status: "valid" }], performanceDate: "2027-01-10", now: new Date("2026-12-25T10:00:00Z") });
test("payment badge uses matched recorded receipts, without counting provider fees as booking money", () => {
  assert.equal(verificationReceiptsMatch(3000, [receipt], false), true);
  assert.equal(verificationReceiptsMatch(3010, [receipt], false), false);
  assert.deepEqual(bookingVerificationBadges(project(), true).map(b => b.label), ["Booking Verified", "Ticket Verified", "Payment Verified"]);
  assert.ok(!bookingVerificationBadges(project()).some(b => b.label === "Payment Verified"));
});
test("genuine deposits remain authentic with an amber balance and unchanged admission policy", () => {
  const deposited = project({ payment_status: "deposit_paid", amount_paid: 1100, balance_outstanding: 1900 });
  const evidence = verificationReceiptsMatch(1100, [{ ...receipt, amount: 1100, provider_gross_amount: 1110, payment_status: "deposit_paid", payment_type: "deposit" }], false);
  const badges = bookingVerificationBadges(deposited, evidence);
  assert.equal(deposited.admission, "box-office");
  assert.equal(badges.find(b => b.label === "Balance Outstanding")?.tone, "amber");
  assert.ok(badges.some(b => b.label === "Payment Verified"));
  assert.ok(!badges.some(b => b.tone === "red" || b.label === "Unable to Verify"));
});
test("COMP does not manufacture payment evidence or require a provider receipt", () => {
  const comp = project({ payment_status: "comp_vip", total_amount: 0, amount_paid: 0 });
  assert.equal(comp.admission, "eligible");
  assert.equal(verificationReceiptsMatch(0, [], false), false);
  assert.deepEqual(bookingVerificationBadges(comp).map(b => b.label), ["Booking Verified", "Ticket Verified"]);
});
test("a specific ticket is not verified until its saved code was checked", () => {
  assert.ok(!bookingVerificationBadges(project(), true, false, false).some(b => b.label === "Ticket Verified"));
  const entered = project({ booking_status: "checked_in" });
  assert.equal(entered.ticket, "valid"); assert.equal(entered.admission, "box-office");
  assert.ok(!bookingVerificationBadges(entered, true).some(b => b.label === "Ticket Already Used"));
});
test("pending, claim-only, missing, adjustment and refund rows cannot become verified receipts", () => {
  for (const change of [{ method: "platform" }, { provider_transaction_id: null }, { payment_status: "pending_payment" }, { payment_type: "adjustment" }, { payment_type: "comp" }, { payment_type: "refund" }])
    assert.equal(verificationReceiptsMatch(3000, [{ ...receipt, ...change }], false), false);
  assert.equal(verificationReceiptsMatch(3000, [], false), false);
  assert.equal(verificationReceiptsMatch(NaN, [receipt], false), false);
  assert.equal(verificationReceiptsMatch(3000, Array.from({ length: 501 }, () => receipt), false), false);
});
test("manual and historical evidence reuse existing receipt authority without inventing dates or methods", () => {
  const manual = { ...receipt, method: "manual_eft", provider_transaction_id: null, provider_gross_amount: null };
  assert.equal(verificationReceiptsMatch(3000, [manual], false), true);
  assert.equal(verificationReceiptsMatch(3000, [{ ...manual, processed_at: null }], false), false);
  assert.equal(verificationReceiptsMatch(3000, [{ ...manual, processed_at: null, manualEvidence: [{ payment_id: receipt.id, received_on: "2026-12-24", bank_reference: "Fictional EFT" }] }], false), true);
  const imported = { ...manual, method: "platform", processed_at: null };
  assert.equal(verificationReceiptsMatch(3000, [imported], false), false);
  assert.equal(verificationReceiptsMatch(3000, [imported], true), true);
});
test("reversals, accepted refunds, duplicate IDs and inconsistent receipts cannot produce false payment badges", () => {
  assert.equal(verificationReceiptsMatch(3000, [{ ...receipt, reversals: [{ payment_id: receipt.id }] }], false), false);
  for (const refund_status of ["accepted", "reconciliation_required"])
    assert.equal(verificationReceiptsMatch(3000, [{ ...receipt, refunds: [{ refund_status }] }], false), false);
  assert.equal(verificationReceiptsMatch(3000, [{ ...receipt, refunds: { refund_status: "accepted" } }], false), false);
  assert.equal(verificationReceiptsMatch(3000, [{ ...receipt, reversals: { payment_id: receipt.id } }], false), false);
  assert.equal(verificationReceiptsMatch(3000, [receipt, { ...receipt, id: "duplicate" }], false), true);
  assert.equal(verificationReceiptsMatch(6000, [receipt, { ...receipt, id: "duplicate" }], false), false);
  assert.equal(verificationReceiptsMatch(3000, [receipt, { ...receipt, id: "duplicate", amount: 1000 }], false), false);
});
test("cancelled and used tickets never acquire a green valid-ticket badge", () => {
  const cancelled = project({ booking_status: "cancelled" });
  assert.ok(bookingVerificationBadges(cancelled, false, true).some(b => b.label === "Ticket Cancelled" && b.tone === "red"));
  assert.ok(!bookingVerificationBadges(cancelled).some(b => b.label === "Ticket Verified"));
  const used = projectBookingVerification({ booking, tickets: [{ ticket_status: "checked_in" }], performanceDate: "2027-01-10" });
  assert.ok(bookingVerificationBadges(used, true).some(b => b.label === "Ticket Already Used" && b.tone === "red"));
});
