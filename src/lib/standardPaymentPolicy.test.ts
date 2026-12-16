import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { getPublicStandardDepositDue } from "./standardPaymentPolicy.ts";
import { standardPaymentAndGratuity, getGuestPaymentDisclosures } from "./guestDisclosures.ts";
import { bookingAddonIdentity, getBookingAddonSuggestions, normalizeInternalBookingAddons } from "./bookingAddons.ts";
import { preparePayFastCheckoutAttempt } from "./payfast/checkout.ts";

test("approved customer copy remains literal, including discretional and punctuation", () => {
  assert.equal(standardPaymentAndGratuity.online, "A deposit of R550 per guest is required to secure your booking. The remaining ticket balance, plus additional drinks and a discretional gratuity on dinner and drinks, is payable on the night");
  assert.equal(standardPaymentAndGratuity.upfront, "Should you wish to settle your booking in full upfront, please contact our Box Office directly.");
  assert.equal(standardPaymentAndGratuity.deposit, "Your deposit of R550 per person secures your booking, the balance of your ticket price plus additional drinks and gratuity on dinner and drinks is payable on the night.");
  assert.equal(standardPaymentAndGratuity.full, "Your tickets are paid in full. Additional drinks and a discretional gratuity on dinner and drinks are payable on the night.");
  assert.equal(standardPaymentAndGratuity.prepaid, "Your booking includes prepaid dinner gratuity, which is not payable again. Additional drinks and a discretional gratuity on drinks are payable on the night.");
  assert.equal(standardPaymentAndGratuity.nye, "additional drinks plus a discretional gratuity on dinner and drinks is payable on the night");
});

test("only explicitly new-policy bookings have a limited public recovery amount", () => {
  const b = { publicPaymentPolicy: "deposit-only-v1", partySize: 6, totalPrice: 8460, amountPaid: 0 };
  assert.equal(getPublicStandardDepositDue(b), 3300);
  assert.equal(getPublicStandardDepositDue({ ...b, amountPaid: 1100 }), 2200);
  assert.equal(getPublicStandardDepositDue({ ...b, amountPaid: 3300 }), 0);
  assert.equal(getPublicStandardDepositDue({ ...b, amountPaid: 9000 }), 0);
  assert.equal(getPublicStandardDepositDue({ ...b, totalPrice: 2000 }), 2000);
  assert.equal(getPublicStandardDepositDue({ ...b, publicPaymentPolicy: undefined }), undefined);
  assert.equal(getPublicStandardDepositDue({ ...b, paymentPolicy: "full-payment-only" }), undefined);
  const recovery = readFileSync(new URL("../app/find-booking/page.tsx", import.meta.url), "utf8");
  assert.match(recovery, /publicDepositDue !== undefined && result\.booking\.publicDepositDue > 0/);
  assert.match(recovery, /lookupMessage && <p role="alert"/);
});

test("unpaid, deposited, paid, prepaid and NYE messages are mutually accurate", () => {
  assert.deepEqual(getGuestPaymentDisclosures({ onlineBooking: true }), [standardPaymentAndGratuity.online, standardPaymentAndGratuity.upfront, standardPaymentAndGratuity.contact]);
  assert.deepEqual(getGuestPaymentDisclosures({ booking: { amountPaid: 1100, paymentOption: "deposit", pricingProvenance: { depositPerPerson: 550, agreedPricePerPerson: 1540, paymentModel: "deposit", source: "standard-zone" } }, balanceOutstanding: 1980 }), [standardPaymentAndGratuity.deposit]);
  const legacyFull = getGuestPaymentDisclosures({ booking: { amountPaid: 8160, paymentOption: "full", pricingProvenance: { depositPerPerson: 550, agreedPricePerPerson: 1360, paymentModel: "full", source: "standard-zone" } }, balanceOutstanding: 2720 });
  assert.ok(!legacyFull.includes(standardPaymentAndGratuity.deposit));
  assert.match(legacyFull[0], /agreed payment arrangement/);
  assert.deepEqual(getGuestPaymentDisclosures({ booking: { amountPaid: 3080, paymentStatus: "fully-paid" }, balanceOutstanding: 0 }), [standardPaymentAndGratuity.full]);
  assert.deepEqual(getGuestPaymentDisclosures({ booking: { amountPaid: 3080 }, serviceFeeAmount: 100, balanceOutstanding: 0 }), [standardPaymentAndGratuity.prepaid]);
  assert.deepEqual(getGuestPaymentDisclosures({ booking: { amountPaid: 100, gratuityCollectedAmount: 100 }, balanceOutstanding: 2000 }), [standardPaymentAndGratuity.prepaid]);
  const partial = getGuestPaymentDisclosures({ booking: { amountPaid: 100, gratuityCollectedAmount: 100 }, serviceFeeAmount: 500, balanceOutstanding: 2000 });
  assert.ok(!partial.includes(standardPaymentAndGratuity.prepaid));
  assert.doesNotMatch(partial.join(" "), /12\.5%|R550/);
  assert.deepEqual(getGuestPaymentDisclosures({ showDate: "2026-12-31" }), [standardPaymentAndGratuity.nye]);
  assert.ok(!getGuestPaymentDisclosures({ booking: { amountPaid: 100 }, balanceOutstanding: 2000 }).join(" ").includes("R550"));
});

test("conservative suggestions distinguish products and preserve original lines and custom agreements", () => {
  const catalogue = [{ id: "dietary-kosher", name: "Kosher", quantity: 1, unitPrice: 500, price: 500 }];
  const saved = [{ id: "custom-delivery", kind: "custom" as const, name: "Halaal Delivery", description: "Original notes", quantity: 2, unitPrice: 63.25, price: 126.5 }];
  assert.equal(bookingAddonIdentity(" HALAAL-Delivery "), bookingAddonIdentity("Halaal  Delivery"));
  assert.notEqual(bookingAddonIdentity("Halaal Friendly"), bookingAddonIdentity("Strictly Halaal"));
  assert.notEqual(bookingAddonIdentity("Kosher financial charge"), bookingAddonIdentity("Kosher"));
  assert.equal(getBookingAddonSuggestions("kosh", catalogue, saved)[0].id, "dietary-kosher");
  const similar = Array.from({ length: 8 }, (_, i) => ({ ...saved[0], id: `custom-kosher-${i}`, name: `Kosher service ${i}` }));
  assert.equal(getBookingAddonSuggestions("Kosher", catalogue, similar)[0].id, "dietary-kosher");
  assert.equal(getBookingAddonSuggestions("halaal-deliv", catalogue, saved)[0].description, "Original notes");
  assert.deepEqual(normalizeInternalBookingAddons(saved, { allowCustomPricing: true, existingAddons: saved }), saved);
  assert.throws(() => normalizeInternalBookingAddons([...saved, { ...saved[0], id: "custom-second", name: "halaal-delivery" }], { allowCustomPricing: true, existingAddons: saved }), /already exists|already listed/);
  const many = Array.from({ length: 150 }, (_, i) => ({ id: `custom-${i}`, name: `Unique service ${i}`, quantity: 1, unitPrice: 1.25, price: 1.25 }));
  assert.equal(normalizeInternalBookingAddons(many, { allowCustomPricing: true }).length, 150);
});

test("SQL policy is prospective, atomically enforced, link-aware and service-only", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261216210000_prospective_standard_deposit_policy.sql", import.meta.url), "utf8");
  for (const token of ["deposit-only-v1", "p_payment_link_id", "amountPaidSnapshot", "totalAmountSnapshot", "standard-deposit-only", "gratuityAcceptance", "staffProfileId", "guest_acceptance", "service_role"]) assert.ok(sql.includes(token), token);
  assert.doesNotMatch(sql, /update public\.bookings set/i);
  assert.doesNotMatch(sql, /confirm_payfast_payment|insert into public\.payments/i);
});

test("only server-verified link context can select the staff checkout exception", async () => {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const client = { rpc: async (name: string, input: Record<string, unknown>) => {
    calls.push({ name, input });
    return { data: { status: "blocked", reason: "standard-deposit-only" }, error: null };
  } } as unknown as Parameters<typeof preparePayFastCheckoutAttempt>[0];
  const payload = { bookingReference: "SYNTHETIC-POLICY", amount: 8460, paymentLinkId: "untrusted-body" };
  const blocked = await preparePayFastCheckoutAttempt(client, payload);
  assert.equal(blocked.status, 409);
  assert.match(blocked.error ?? "", /remaining R550/);
  assert.equal(calls[0].name, "prepare_payfast_checkout_attempt_v2");
  assert.equal(calls[0].input.p_payment_link_id, undefined);
  await preparePayFastCheckoutAttempt(client, payload, "verified-server-link");
  assert.equal(calls[1].name, "prepare_payfast_checkout_attempt_with_policy");
  assert.equal(calls[1].input.p_payment_link_id, "verified-server-link");
  assert.equal(calls[1].input.p_amount, 8460);
  assert.equal(calls[1].input.p_transaction_fee, 10);
});
