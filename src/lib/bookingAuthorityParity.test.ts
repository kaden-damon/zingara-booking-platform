import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { bookingOperationalStaffIds, canAmendBookingFinancials, canonicalOperationalFinancialComponents, validateOperationalFinancialComponents } from "./bookingOperationalAuthority.ts";
import { getOperationalAddonAgreement } from "./bookingAddons.ts";
import { calculateAddedGuestFinancials } from "./addedGuestFinancials.ts";

test("all ten bindings work with booking management alone, without widening roles", () => {
  for (const id of bookingOperationalStaffIds) {
    assert.equal(canAmendBookingFinancials({ id, active: true }, ["bookings:manage"]), true);
    assert.equal(canAmendBookingFinancials({ id, active: false }, ["bookings:manage"]), false);
    assert.equal(canAmendBookingFinancials({ id, active: true }, []), false);
  }
  assert.equal(canAmendBookingFinancials({ id: "unapproved", active: true }, ["bookings:manage"]), false);
});

test("canonical cents remove binary tails without accepting extra decimals", () => {
  const c = { ticketAmount: 0.1 + 0.2, gratuityAmount: 0, barTabAmount: 0, otherAmount: 0,
    forfeitedAmount: 0, gratuityForfeitedAmount: 0, refundReviewAmount: 0, gratuityReviewAmount: 0, discountAmount: 0 };
  assert.equal(validateOperationalFinancialComponents(c, 0.3), true);
  assert.equal(canonicalOperationalFinancialComponents(c).ticketAmount, 0.3);
  assert.equal(validateOperationalFinancialComponents({ ...c, ticketAmount: 0.301 }, 0.3), false);
});

test("later add-ons retain explicit bar gratuity and do not reserve unrelated excess receipts", () => {
  const basis = { bookingKind: "corporate" as const, guestCount: 10, performanceDate: "2099-12-12", performanceTime: "18:00",
    ticketAmount: 1000, gratuityAmount: 125, otherAmount: 50, barTabAmount: 500,
    barGratuityAmount: 50, totalAmount: 1675, amountPaid: 2000, operationalAuthority: true, blockedReason: null };
  const c = getOperationalAddonAgreement({ basis, addonDelta: -100, barTabDelta: -100, gratuityDelta: 0,
    amountPaid: 2000, discountAmount: 0, complimentary: false })!;
  assert.equal(c.barTabAmount, 400);
  assert.equal(c.otherAmount, 50);
  assert.equal(c.barGratuityAmount, 50);
  assert.equal(c.refundReviewAmount, 100);
});

test("an agreed reduction's unallocated receipts cover later added guests before a new balance", () => {
  const result = calculateAddedGuestFinancials({ currentGuestCount: 10, newGuestCount: 11,
    basis: { paymentBasis: "full", source: "staff-agreed", unitAmount: 100 },
    currentOutstanding: 0, unallocatedPaymentAmount: 150 });
  assert.equal(result.newOutstanding, 0);
});

test("atomic parity migration preserves narrow guard boundaries and original ACLs", () => {
  const sql = readFileSync("supabase/migrations/20261209180000_booking_authority_guard_parity.sql", "utf8");
  assert.equal((sql.match(/md5\(definition\) <>/g) ?? []).length, 7);
  assert.match(sql, /permission.key='bookings:manage' and public.has_booking_operational_authority/);
  assert.match(sql, /current_setting\('zingara.operational_component_edit',true\)=v_booking.id::text/);
  assert.match(sql, /ADDON_FINANCIAL_DELTA_MISMATCH/);
  assert.match(sql, /addon_total-old_addon_total/);
  assert.match(sql, /greatest\(round\(v_new_total-v_booking.amount_paid,2\),0\)/);
  assert.doesNotMatch(sql, /grant |revoke |disable trigger|drop constraint/i);
});
