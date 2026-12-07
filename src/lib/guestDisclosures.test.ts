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
    balanceOutstanding: 2_200,
    serviceFeeAmount: 687.5,
  });
  const fullyPaid = getGuestPaymentDisclosures({
    balanceOutstanding: 0,
    serviceFeeAmount: 0,
  });

  assert.match(deposit.join(" "), /outstanding ticket balance/);
  assert.match(deposit.join(" "), /included in the booking total/);
  assert.match(deposit.join(" "), /discounted seating and add-on subtotal/);
  assert.doesNotMatch(fullyPaid.join(" "), /outstanding ticket balance/);
  assert.doesNotMatch(fullyPaid.join(" "), /12\.5%/);
  assert.deepEqual(fullyPaid, [standardPaymentAndGratuity.deposit, standardPaymentAndGratuity.full]);
});

test("new online bookings disclose venue-paid gratuity", () => {
  const notices = getGuestPaymentDisclosures({
    gratuityPolicy: "pay-at-venue",
    serviceFeeAmount: 0,
  });

  assert.deepEqual(notices, [standardPaymentAndGratuity.deposit, standardPaymentAndGratuity.full]);
  assert.doesNotMatch(notices.join(" "), /included in the booking total/);
});

test("approved Standard copy is verbatim in both payment scenarios", () => {
  const expected = [
    "If you have paid a deposit to secure your booking, the balance of your ticket price plus additional drinks and gratuity on dinner and drinks is payable on the night.",
    "If you have paid in full upfront, additional drinks and gratuity on dinner and drinks is payable on the night.",
  ];
  assert.equal(standardPaymentAndGratuity.heading, "Payment and gratuity:");
  for (const balanceOutstanding of [0, 2200]) {
    assert.deepEqual(getGuestPaymentDisclosures({ balanceOutstanding, gratuityPolicy: "pay-at-venue", serviceFeeAmount: 0 }), expected);
  }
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
  const notices = getGuestPaymentDisclosures({ gratuityPolicy: "pay-at-venue", serviceFeeAmount: 100 });
  assert.ok(!notices.includes(standardPaymentAndGratuity.full));
  assert.match(notices.join(" "), /included in the booking total/);
  assert.match(notices.at(-1)!, /gratuity on drinks/);
});
