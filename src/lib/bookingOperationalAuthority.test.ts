import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { bookingOperationalStaffIds, hasBookingOperationalAuthority, validateOperationalFinancialComponents } from "./bookingOperationalAuthority.ts";
import { previewGuestReduction, type GuestReductionBasis } from "./guestReductionPolicy.ts";
import { calculateAddedGuestFinancials, resolveAddedGuestPricingBasis } from "./addedGuestFinancials.ts";
import { getOperationalAddonAgreement } from "./bookingAddons.ts";

test("financial reconciliation retains excess receipts for existing authorised financial roles", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261216092000_excess_receipt_reconciliation_authority.sql", import.meta.url), "utf8");
  assert.match(sql, /permission.key='bookings:reconcile'/);
  assert.match(sql, /staff.id=p_actor_staff_profile_id and staff.user_id=p_actor_auth_user_id/);
  assert.match(sql, /staff.active/);
  assert.match(sql, /and current_setting/);
  assert.doesNotMatch(sql, /(?:update|insert into|delete from) public\.(?:payments|payment_refunds|staff_profiles|role_permissions)\b/i);
});

test("only the ten verified active profiles receive commercial authority", () => {
  assert.equal(new Set(bookingOperationalStaffIds).size, 10);
  assert.ok(bookingOperationalStaffIds.includes("f9cdfe03-ccb8-4c19-9ce8-5f6d52407f60"));
  assert.ok(bookingOperationalStaffIds.includes("dfa04423-eaa2-4ff0-8e57-5d8631e276ae"));
  assert.ok(bookingOperationalStaffIds.includes("2e182e3f-0e4d-4843-89ff-fe2539d05c96"));
  for (const id of bookingOperationalStaffIds) {
    assert.equal(hasBookingOperationalAuthority({ id, active: true }), true);
    assert.equal(hasBookingOperationalAuthority({ id, active: false }), false);
  }
  for (const id of ["db2f3649-040c-41de-b734-1ab9f0d814db", "Nomza", "Tao", "unrelated"]) {
    assert.equal(hasBookingOperationalAuthority({ id, active: true }), false);
  }
  assert.equal(hasBookingOperationalAuthority(null), false);
});

const components = { ticketAmount: 5760, gratuityAmount: 0, barTabAmount: 0, otherAmount: 0,
  forfeitedAmount: 0, gratuityForfeitedAmount: 0, refundReviewAmount: 0, gratuityReviewAmount: 0, discountAmount: 0 };
test("agreed financial components reconcile without inventing receipts", () => {
  assert.equal(validateOperationalFinancialComponents(components, 5760), true);
  for (const amount of [-1, NaN, Infinity, 0.001]) {
    assert.equal(validateOperationalFinancialComponents({ ...components, otherAmount: amount }, 5760), false);
  }
  assert.equal(validateOperationalFinancialComponents({ ...components, otherAmount: 10 }, 5760), false);
  assert.equal(validateOperationalFinancialComponents({ ...components, discountAmount: 100 }, 5660), true);
  assert.equal(validateOperationalFinancialComponents({ ...components, _bookingMetadata: {} }, 5760), false);
});

test("agreed drinks gratuity is itemised within other charges, not charged twice", () => {
  const rectron = { ...components, ticketAmount: 61920, gratuityAmount: 7740,
    barTabAmount: 21500, otherAmount: 2500, barGratuityAmount: 2500 };
  assert.equal(validateOperationalFinancialComponents(rectron, 93660), true);
  assert.equal(validateOperationalFinancialComponents(rectron, 96160), false);
  for (const amount of [-1, 2500.001, 2687.5, NaN, Infinity]) {
    assert.equal(validateOperationalFinancialComponents({ ...rectron, barGratuityAmount: amount }, 93660), false);
  }
});

test("paid add-on reductions reserve released funds without issuing a refund", () => {
  const result = getOperationalAddonAgreement({ basis: { ...basis, ticketAmount: 1000, gratuityAmount: 125, otherAmount: 500 },
    addonDelta: -500, gratuityDelta: -62.5, complimentary: false, amountPaid: 1625, discountAmount: 0 })!;
  assert.equal(result.ticketAmount, 1000);
  assert.equal(result.gratuityAmount, 62.5);
  assert.equal(result.otherAmount, 0);
  assert.equal(result.refundReviewAmount, 562.5);
  assert.equal(validateOperationalFinancialComponents(result, 1625), true);
});

test("unknown add-on components are not invented and known Buyout terms are reused", () => {
  const input = { basis: { ...basis, blockedReason: "Buyout: fixed package", otherAmount: 500 }, addonDelta: -500,
    gratuityDelta: 0, complimentary: false, amountPaid: 0, discountAmount: 0 };
  assert.equal(getOperationalAddonAgreement(input), null);
  assert.equal(getOperationalAddonAgreement({ ...input, basis: { ...input.basis, contractComponentsKnown: true } })?.otherAmount, 0);
  const mixed = getOperationalAddonAgreement({ ...input, basis: { ...basis, blockedReason: "Mixed seating prices require authorised Accounts review." }, addonDelta: 100 });
  assert.equal(mixed?.ticketAmount, 14400);
  assert.equal(mixed?.otherAmount, 100);
});

test("an explicitly agreed free booking retains zero pricing on later increases", () => {
  const pricing = resolveAddedGuestPricingBasis({ metadata: { partySize: 4, operationalFinancialAgreement: { ...components, discountAmount: 5760 } },
    paymentStatus: "comp_vip", totalAmount: 0, amountPaid: 0 });
  assert.equal(pricing.source, "complimentary");
  assert.equal(pricing.unitAmount, 0);
  assert.equal(calculateAddedGuestFinancials({ basis: pricing, currentGuestCount: 4, newGuestCount: 5, currentOutstanding: 0 }).additionalAmount, 0);
  const withExtras = resolveAddedGuestPricingBasis({ metadata: { partySize: 4, operationalFinancialAgreement: { ...components, ticketAmount: 0, otherAmount: 100 } },
    paymentStatus: "pending_payment", totalAmount: 100, amountPaid: 0, balanceOutstanding: 100 });
  assert.equal(withExtras.source, "staff-agreed");
  assert.equal(calculateAddedGuestFinancials({ basis: withExtras, currentGuestCount: 4, newGuestCount: 5, currentOutstanding: 100 }).newOutstanding, 100);
});

const basis: GuestReductionBasis = { bookingKind: "corporate", guestCount: 10, ticketAmount: 14400,
  gratuityAmount: 1800, barTabAmount: 0, otherAmount: 0, totalAmount: 16200, amountPaid: 16200,
  performanceDate: "2026-11-27", performanceTime: "17:00:00", blockedReason: null };
const late = new Date("2026-11-26T12:00:00Z");
test("direct commercial bar allocation includes only cancelled paid tickets and gratuity", () => {
  const original = previewGuestReduction(basis, 8, "bar-credit", late)!;
  assert.equal(original.forfeitedAmount, 2880);
  assert.equal(original.gratuityForfeitedAmount, 360);
  const a = previewGuestReduction({ ...basis, operationalAuthority: true,
    operationalException: { waivePenalty: true, transferGratuity: true } }, 8, "bar-credit", late)!;
  assert.equal(a.fullRefundWindow, false);
  assert.equal(a.forfeitedAmount, 0);
  assert.equal(a.gratuityForfeitedAmount, 0);
  assert.equal(a.barTabAmount, 3240);
  assert.equal(a.ticketGratuityAmount, 1440);
  assert.equal(a.refundReviewAmount, 0);
  assert.equal(a.gratuityRefundEligibleAmount, 0);
  assert.equal(a.totalRetainedValue, 16200);
});

test("unpaid commercial reductions never create paid bar credit", () => {
  const a = previewGuestReduction({ ...basis, amountPaid: 0, operationalAuthority: true,
    operationalException: { waivePenalty: true, transferGratuity: true } }, 8, "review-refund", late)!;
  assert.equal(a.barTabAmount, 0);
  assert.equal(a.refundReviewAmount, 0);
  assert.equal(a.gratuityTransferred, 0);
});

test("later guest increases reuse the saved net ticket and actual gratuity agreement", () => {
  const pricing = resolveAddedGuestPricingBasis({ metadata: { partySize: 4, operationalFinancialAgreement: components }, bookingOrigin: "data_import" });
  assert.equal(pricing.source, "staff-agreed");
  assert.equal(pricing.unitAmount, 1440);
  const a = calculateAddedGuestFinancials({ basis: pricing, currentGuestCount: 4, newGuestCount: 6, currentOutstanding: 5760 });
  assert.equal(a.additionalAmount, 2880);
});

test("Vanessa's approved December amendments retain ticket, gratuity and paid bar values", () => {
  const pricing = resolveAddedGuestPricingBasis({ metadata: { partySize: 41,
    operationalFinancialAgreement: { ...components, ticketAmount: 59040, gratuityAmount: 7380 } }, bookingOrigin: "corporate" });
  const added = calculateAddedGuestFinancials({ basis: pricing, currentGuestCount: 41, newGuestCount: 47, currentOutstanding: 0 });
  assert.equal(added.additionalAmount, 9720);
  const reduction = previewGuestReduction({ ...basis, guestCount: 30, ticketAmount: 43200,
    gratuityAmount: 5400, totalAmount: 48600, amountPaid: 48600, performanceDate: "2026-12-11",
    operationalAuthority: true, operationalException: { waivePenalty: true, transferGratuity: true } },
    29, "bar-credit", new Date("2026-12-07T12:00:00Z"))!;
  assert.equal(reduction.ticketAmount, 41760);
  assert.equal(reduction.ticketGratuityAmount, 5220);
  assert.equal(reduction.barTabAmount, 1620);
  assert.equal(reduction.gratuityTransferred, 180);
  assert.equal(reduction.totalRetainedValue, 48600);
  assert.equal(reduction.newOutstanding, 0);
});

test("historical corrections retain provenance and existing receipt/ticket security guards", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261207150000_audited_native_payment_aggregate_correction.sql", import.meta.url), "utf8");
  for (const table of ["payments", "legacy_booking_payment_evidence", "payment_refunds", "manual_payment_reversals", "payment_reallocations"]) {
    assert.ok(sql.includes(`not exists(select 1 from public.${table}`));
  }
  assert.match(sql, /e\.outcome='success' and e\.actor_staff_profile_id is not null/);
  assert.match(sql, /'original_evidence_preserved',true/);
  assert.doesNotMatch(sql, /insert into public\.payments|update public\.tickets|alter table/i);
  assert.match(sql, /HISTORICAL_TICKET_AUDIT_FUNCTION_DRIFT/);
  assert.match(sql, /booking\.surplus-guest-tickets-invalidated/);
});
