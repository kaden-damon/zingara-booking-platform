import assert from "node:assert/strict";
import test from "node:test";

import {
  formatSeatingPreviewRecommendation,
  formatSeatingPreviewSeatAvailability,
  getGuestPaymentDisclosures,
  getGuestVenueInclusions,
  getSeatingPreviewTicketInclusion,
  isStandardPaymentDisclosure,
  standardPaymentAndGratuity,
} from "./guestDisclosures.ts";

test("venue inclusions remain venue specific", () => {
  assert.deepEqual(getGuestVenueInclusions("cape-town"), [
    "A welcome drink and canapés on arrival.",
    "A decadent 3 course dinner.",
    "2½-hour performance experience.",
  ]);
  assert.deepEqual(getGuestVenueInclusions("Johannesburg"), [
    "A welcome drink on arrival.",
    "A decadent 4 course dinner.",
    "2½-hour performance experience.",
  ]);
});

test("seating preview recommendation keeps spaces around dynamic text", () => {
  assert.equal(
    formatSeatingPreviewRecommendation("18/11/2026 · 18:00", "Golden Circle"),
    "You can also check 18/11/2026 · 18:00 for Golden Circle.",
  );
});

test("seating preview uses the approved venue-specific ticket inclusion", () => {
  assert.equal(
    getSeatingPreviewTicketInclusion("cape-town"),
    "Your ticket includes: A welcome drink and canapés on arrival. A decadent 3-course dinner and a 2½-hour performance experience.",
  );
  assert.equal(
    getSeatingPreviewTicketInclusion("Johannesburg"),
    "Your ticket includes: A welcome drink on arrival. A decadent 4-course dinner and a 2½-hour performance experience.",
  );
  assert.equal(getSeatingPreviewTicketInclusion(null), "");
});

test("seating preview availability uses the correct singular and plural labels", () => {
  assert.equal(formatSeatingPreviewSeatAvailability(1), "1 Seat Available");
  assert.equal(formatSeatingPreviewSeatAvailability(2), "2 Seats Available");
  assert.equal(formatSeatingPreviewSeatAvailability(0), "0 Seats Available");
});

test("payment notices distinguish outstanding balances from included gratuity", () => {
  const deposit = getGuestPaymentDisclosures({
    standardBooking: false,
    balanceOutstanding: 2_200,
    serviceFeeAmount: 687.5,
  });
  const fullyPaid = getGuestPaymentDisclosures({
    booking: { paymentStatus: "fully-paid", amountPaid: 3080 },
    balanceOutstanding: 0,
    serviceFeeAmount: 0,
  });

  assert.match(deposit.join(" "), /outstanding ticket balance/);
  assert.match(deposit.join(" "), /included in the booking total/);
  assert.match(deposit.join(" "), /discounted seating and add-on subtotal/);
  assert.doesNotMatch(fullyPaid.join(" "), /outstanding ticket balance/);
  assert.doesNotMatch(fullyPaid.join(" "), /12\.5%/);
  assert.deepEqual(fullyPaid, [standardPaymentAndGratuity.full]);
});

test("new online bookings disclose venue-paid gratuity", () => {
  const notices = getGuestPaymentDisclosures({
    onlineBooking: true,
    gratuityPolicy: "pay-at-venue",
    serviceFeeAmount: 0,
  });

  assert.deepEqual(notices, [standardPaymentAndGratuity.online, standardPaymentAndGratuity.upfront, standardPaymentAndGratuity.contact]);
  assert.doesNotMatch(notices.join(" "), /included in the booking total/);
});

test("approved Standard copy is verbatim in both payment scenarios", () => {
  assert.equal(standardPaymentAndGratuity.heading, "Payment and gratuity:");
  assert.deepEqual(getGuestPaymentDisclosures({ booking: { paymentStatus: "fully-paid" }, balanceOutstanding: 0 }), [standardPaymentAndGratuity.full]);
  assert.deepEqual(getGuestPaymentDisclosures({ booking: { amountPaid: 550, paymentOption: "deposit", pricingProvenance: { depositPerPerson: 550, agreedPricePerPerson: 1540, paymentModel: "deposit", source: "standard-zone" } }, balanceOutstanding: 990 }), [standardPaymentAndGratuity.deposit]);
});

test("agreed, Corporate, COMP and uncertain imported arrangements do not get Standard terms", () => {
  for (const booking of [
    { source: "corporate-direct" as const },
    { corporateRequestId: "buyout" },
    { paymentStatus: "comp-vip" as const },
    { corporatePaymentBasis: "invoice-outstanding" as const },
    { bookingOrigin: "data_import" as const },
  ]) {
    assert.equal(isStandardPaymentDisclosure(booking), false);
    assert.ok(!getGuestPaymentDisclosures({ standardBooking: false }).includes(standardPaymentAndGratuity.deposit));
  }
  assert.equal(isStandardPaymentDisclosure({ source: "box-office", bookingOrigin: "admin_staff" }), true);
  assert.equal(isStandardPaymentDisclosure({ agreedPriceSource: "staff-agreed" }), true);
});

test("persisted prepaid gratuity takes priority over a venue-policy snapshot", () => {
  const notices = getGuestPaymentDisclosures({ booking: { amountPaid: 1100, gratuityCollectedAmount: 100 }, balanceOutstanding: 0, gratuityPolicy: "pay-at-venue", serviceFeeAmount: 100 });
  assert.ok(!notices.includes(standardPaymentAndGratuity.full));
  assert.deepEqual(notices, [standardPaymentAndGratuity.prepaid]);
  assert.match(notices.at(-1)!, /gratuity on drinks/);
});
