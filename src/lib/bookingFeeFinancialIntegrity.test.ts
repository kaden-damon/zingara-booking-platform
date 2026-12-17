import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { calculateGuestAllocationFinancials } from "./bookingGuestAllocations.ts";
import { calculatePayFastTransactionAmounts } from "./payfast/transactionFee.ts";
import { calculatePublicBookingPricing } from "./pricing.ts";
import { getBookingFeeAmount, getPersistedBookingFeeAmount } from "./bookingFees.ts";

test("corporate invoice pricing preserves tickets and gratuity to the cent", () => {
  const pricing = calculatePublicBookingPricing({
    authoritativePricePerPerson: 1_540,
    includeBookingFee: false,
    includeGratuity: true,
    partySize: 21,
    paymentOption: "full",
    zoneId: "golden-circle",
  });

  assert.equal(pricing.ticketAmount, 32_340);
  assert.equal(pricing.bookingFeeAmount, 0);
  assert.equal(pricing.subtotal, 32_340);
  assert.equal(pricing.serviceFeeAmount, 4_042.5);
  assert.equal(pricing.total, 36_382.5);
});

test("PayFast adds one fee without reducing booking revenue or gratuity", () => {
  const pricing = calculatePublicBookingPricing({
    authoritativePricePerPerson: 1_540,
    includeGratuity: true,
    partySize: 21,
    paymentOption: "full",
    zoneId: "golden-circle",
  });
  const transaction = calculatePayFastTransactionAmounts(pricing.total);

  assert.equal(pricing.total, 36_382.5);
  assert.equal(transaction.bookingAppliedAmount, 36_382.5);
  assert.equal(transaction.transactionFeeAmount, 10);
  assert.equal(transaction.providerGrossAmount, 36_392.5);
});

test("native saved ticket obligations exclude separately collected historical provider fees", () => {
  const metadata = { source: "online", partySize: 6,
    pricingProvenance: { agreedPricePerPerson: 1410, bookingFeeAmount: 10 } };
  assert.equal(getBookingFeeAmount(metadata, 8460), 0);
  assert.equal(getPersistedBookingFeeAmount("__zingara_booking_meta__:" + JSON.stringify(metadata), 8460), 0);
  assert.equal(getBookingFeeAmount(metadata, 8470), 10);
  assert.equal(getBookingFeeAmount({ ...metadata, commercialModel: "fixed-buyout-package" }, 8460), 10);
  assert.equal(getBookingFeeAmount({ ...metadata, valueAllocation: { otherAmount: 0 } }, 9720), 0);
  assert.equal(getBookingFeeAmount({ pricingProvenance: { bookingFeeAmount: 7.25 } }, 8460), 7.25);
  assert.equal(getBookingFeeAmount(null, 8460), 10);
});

test("invoice, manual EFT and ordinary Standard totals contain no booking fee", () => {
  const corporateInvoice = calculatePublicBookingPricing({
    authoritativePricePerPerson: 1_540,
    includeBookingFee: false,
    includeGratuity: true,
    partySize: 21,
    paymentOption: "full",
    zoneId: "golden-circle",
  });
  const manualEft = calculatePublicBookingPricing({
    authoritativePricePerPerson: 1_540,
    includeBookingFee: false,
    includeGratuity: true,
    partySize: 21,
    paymentOption: "full",
    zoneId: "golden-circle",
  });
  const standard = calculatePublicBookingPricing({
    authoritativePricePerPerson: 1_540,
    includeGratuity: false,
    partySize: 4,
    paymentOption: "full",
    zoneId: "golden-circle",
  });

  assert.equal(corporateInvoice.total, 36_382.5);
  assert.equal(manualEft.total, 36_382.5);
  assert.equal(corporateInvoice.bookingFeeAmount, 0);
  assert.equal(manualEft.bookingFeeAmount, 0);
  assert.equal(standard.ticketAmount, 6_160);
  assert.equal(standard.serviceFeeAmount, 0);
  assert.equal(standard.bookingFeeAmount, 0);
  assert.equal(standard.total, 6_160);
});

test("older native Standard unit-price evidence does not become a fabricated embedded fee", () => {
  const legacy = { source: "admin", partySize: 3, agreedPriceSource: "standard-zone", pricePerPerson: 1360 };
  assert.equal(getBookingFeeAmount(legacy, 4080), 0);
  assert.equal(getPersistedBookingFeeAmount('__zingara_booking_meta__:' + JSON.stringify(legacy), 4080), 0);
  assert.equal(getBookingFeeAmount({ ...legacy, source: "online" }, 4080), 0);
  assert.equal(getBookingFeeAmount({ ...legacy, pricingProvenance: { bookingFeeAmount: 7.25 } }, 4080), 7.25);
  assert.equal(getBookingFeeAmount({ ...legacy, agreedPriceSource: undefined }, 4080), 10);
  assert.equal(getBookingFeeAmount({ ...legacy, source: "dineplan" }, 4080), 10);
  assert.equal(getBookingFeeAmount(legacy, 4090), 10);
});

test("multi-zone pricing uses the same cent-accurate fee boundary", () => {
  const pricing = calculateGuestAllocationFinancials({
    addonsTotal: 0,
    allocations: [{
      complimentaryPax: 0,
      paidPax: 21,
      zoneId: "golden-circle",
    }],
    depositForZone: () => 0,
    includeBookingFee: false,
    includeGratuity: true,
    serviceFeeGuestThreshold: 6,
    serviceFeeRate: 0.125,
    totalPax: 21,
    zonePrice: () => 1_540,
  });

  assert.equal(pricing.seatingSubtotal, 32_340);
  assert.equal(pricing.bookingFeeAmount, 0);
  assert.equal(pricing.serviceFeeAmount, 4_042.5);
  assert.equal(pricing.total, 36_382.5);
});

test("new bookings use v2 while legacy fee compatibility remains v1-only", () => {
  const route = readFileSync(
    new URL("../app/api/bookings/route.ts", import.meta.url),
    "utf8",
  );
  const migration = readFileSync(
    new URL(
      "../../supabase/migrations/20261106160000_corporate_buyout_pricing_corrections.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(route, /feePolicyVersion: "payment-method-v2"/);
  assert.match(migration, /feePolicyVersion' = 'payment-method-v1'/);
  assert.doesNotMatch(migration, /feePolicyVersion' = 'payment-method-v2'/);
});

test("the booking review preserves visible cents without padding whole-rand prices", () => {
  const page = readFileSync(
    new URL("../app/book/page.tsx", import.meta.url),
    "utf8",
  );

  assert.match(page, /minimumFractionDigits: Number\.isInteger\(normalized\) \? 0 : 2/);
  assert.match(page, /maximumFractionDigits: 2/);
  assert.match(page, /toLocaleString\("en-US"/);
});
