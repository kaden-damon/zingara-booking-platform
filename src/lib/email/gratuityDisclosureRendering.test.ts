import assert from "node:assert/strict";
import test from "node:test";
import { createZingaraTicketEmail } from "./ticketEmail.ts";
import { defaultVenueSettings, type DemoBooking } from "../zingaraDemo.ts";
import { standardPaymentAndGratuity } from "../guestDisclosures.ts";
import { royalDecrees } from "../royalDecrees.ts";

const booking: DemoBooking = {
  reference: "TEST-GRATUITY", zoneId: "golden-circle", zoneTitle: "Golden Circle",
  tableId: "", tableNumber: "TBC", partySize: 2, bookingDate: "2026-12-18",
  totalPrice: 3080, pricePerPerson: 1540, serviceFeeAmount: 0,
  gratuityPolicy: "pay-at-venue", source: "online", bookingOrigin: "customer_public",
  customer: { name: "Synthetic Guest", email: "test@example.invalid", phone: "" },
  status: "confirmed", communicationHistory: [], createdAt: "2026-12-07T10:00:00Z",
  ticketCode: "TEST-NOT-A-VALID-TICKET",
};

test("confirmation HTML and plain text preserve exact copy at both venues and payment states", async () => {
  for (const location of ["cape-town", "johannesburg"] as const) {
    for (const balanceDue of [0, 1980]) {
      const email = await createZingaraTicketEmail({
        booking: { ...booking, balanceDue, amountPaid: 3080 - balanceDue, paymentStatus: balanceDue ? "deposit-paid" : "fully-paid" },
        qrPayload: "TEST ONLY - NOT VALID FOR ADMISSION",
        show: { id: "", date: "2026-12-18", time: "18:00", label: "Synthetic performance", location },
        venueSettings: defaultVenueSettings,
      });
      for (const sentence of [standardPaymentAndGratuity.deposit, standardPaymentAndGratuity.full]) {
        assert.ok(email.html.includes(sentence));
        assert.ok(email.message.includes(sentence));
      }
      assert.match(email.html, /data-zingara-customer-email="true"/);
    }
  }
});

test("prepaid and contractual confirmations never imply dinner gratuity is owed again", async () => {
  for (const context of [
    { serviceFeeAmount: 100 },
    { gratuityCollectedAmount: 100 },
    { source: "corporate-direct" as const },
    { corporateRequestId: "synthetic-buyout" },
    { paymentStatus: "comp-vip" as const },
    { corporatePaymentBasis: "invoice-outstanding" as const },
  ]) {
    const email = await createZingaraTicketEmail({
      booking: { ...booking, ...context }, qrPayload: "TEST ONLY - NOT VALID FOR ADMISSION",
      show: { id: "", date: "2026-12-18", time: "18:00", label: "Synthetic", location: "cape-town" },
      venueSettings: defaultVenueSettings,
    });
    assert.ok(!email.message.includes(standardPaymentAndGratuity.full));
  }
});

test("booking and payment terms reuse exact Standard paragraphs with prepaid and contractual exclusions", () => {
  for (const slug of ["booking-terms", "payment-terms"]) {
    const section = royalDecrees.find((item) => item.slug === slug)!.sections.find((item) => item.heading === standardPaymentAndGratuity.heading)!;
    assert.deepEqual(section.body.slice(0, 2), [standardPaymentAndGratuity.deposit, standardPaymentAndGratuity.full]);
    assert.match(section.body[2], /not payable again/);
    assert.match(section.body[2], /retain their agreed terms/);
  }
});
