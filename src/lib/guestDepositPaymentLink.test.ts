import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { calculateOutstandingAmount, calculateSavedBookingDeposit } from "./paymentControls.ts";

test("additional guest deposits remain distinct from the ticket obligation and actual receipts", () => {
  for (const paid of [3300, 8160]) {
    const total = 10880;
    const balance = calculateOutstandingAmount(total, paid);
    const amount = Math.min(balance, calculateSavedBookingDeposit({ totalAmount: total, guestCount: 2, depositPerPerson: 550 }));
    assert.equal(amount, 1100);
    assert.equal(calculateOutstandingAmount(total, paid + amount), balance - 1100);
  }
  assert.equal(Math.min(300, calculateSavedBookingDeposit({ totalAmount: 5000, guestCount: 1, depositPerPerson: 550 })), 300);
});

test("saved percentage deposits retain cents rather than rounding floating-point noise to a rand", () => {
  assert.equal(Math.ceil(4080 * (40.44117647058824 / 100)), 1651);
  assert.equal(calculateSavedBookingDeposit({ totalAmount: 4080, guestCount: 3, depositPercentage: 40.44117647058824 }), 1650);
  assert.equal(calculateSavedBookingDeposit({ totalAmount: 4080, guestCount: 3, depositPerPerson: 550, depositPercentage: 100 }), 1650);
  assert.equal(calculateSavedBookingDeposit({ totalAmount: 1234.56, guestCount: 3, depositPercentage: 33.33333333333333 }), 411.52);
  assert.equal(calculateSavedBookingDeposit({ totalAmount: 4080, guestCount: 3, depositPercentage: 0 }), 0);
});

test("saved full-choice percentages do not bypass full-only or unknown-rate SQL safeguards", async () => {
  const sql = await readFile(new URL("../../supabase/migrations/20261217160000_saved_percentage_guest_deposit_links.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("m->>'paymentOption'='full' and percentage<100"));
  assert.ok(sql.includes("b.payment_policy_snapshot='full-payment-only'"));
  assert.ok(sql.includes("round(rate*p_guest_count,2)"));
  assert.doesNotMatch(sql, /update public\.(bookings|payments|tickets|show_tables)\b/i);
});

test("deposit links are atomic, permissioned, scoped, audited and revision protected without editing money", async () => {
  const sql = await readFile(new URL("../../supabase/migrations/20261216190000_authorised_guest_deposit_links.sql", import.meta.url), "utf8");
  for (const guard of ["has_booking_operational_authority", "bookings:manage", "bookings:reconcile", "actor.venue_scope", "p_expected_updated_at", "for update", "full-payment-only", "SAVED_DEPOSIT_RATE_REQUIRED", "ACTIVE_DEPOSIT_LINK_EXISTS", "amountPaidSnapshot", "totalAmountSnapshot", "public.audit_events"]) assert.ok(sql.includes(guard), guard);
  assert.doesNotMatch(sql, /update public\.(bookings|payments|tickets|show_tables)\b/i);
  assert.match(sql, /from public,anon,authenticated/);
});

test("deposit creation reuses recovery and checkout but never sends email or invokes PayFast", async () => {
  const route = await readFile(new URL("../app/api/admin/bookings/payment-link/route.ts", import.meta.url), "utf8");
  const start = route.indexOf('if (action === "create-deposit")');
  const branch = route.slice(start, route.indexOf("async function sendLink", start));
  assert.match(branch, /create_booking_guest_deposit_link_atomic/);
  assert.match(branch, /Number.isInteger\(body.depositGuests\)/);
  assert.match(branch, /sealPaymentLinkToken/);
  assert.doesNotMatch(branch, /sendOperationalCustomerEmail\(|preparePayFastCheckout/);
});
