import assert from "node:assert/strict";
import test from "node:test";
import { calculateSavedBookingDeposit } from "./paymentControls.ts";

test("saved fixed deposits survive guest and agreed-total amendments", () => {
  assert.equal(calculateSavedBookingDeposit({totalAmount:6600,guestCount:12,depositPercentage:31.746031746031743,depositPerPerson:550}),6600);
  assert.equal(calculateSavedBookingDeposit({totalAmount:18425,guestCount:12,depositPercentage:31.746031746031743,depositPerPerson:550}),6600);
  assert.equal(calculateSavedBookingDeposit({totalAmount:300,guestCount:2,depositPerPerson:550}),300);
});
test("percentage and missing provenance use the existing payment-link fallback", () => {
  assert.equal(calculateSavedBookingDeposit({totalAmount:99.99,guestCount:1,depositPercentage:33.33333333333333}),33.33);
  assert.equal(calculateSavedBookingDeposit({totalAmount:1000,guestCount:2,depositPercentage:50}),500);
  assert.equal(calculateSavedBookingDeposit({totalAmount:1000,guestCount:2}),1000);
  assert.equal(calculateSavedBookingDeposit({totalAmount:1000,guestCount:2,depositPerPerson:0}),0);
});
