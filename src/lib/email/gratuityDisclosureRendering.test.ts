import assert from "node:assert/strict";
import test from "node:test";
import { createZingaraTicketEmail } from "./ticketEmail.ts";
import { defaultCommunicationTemplates, defaultVenueSettings, renderCommunicationTemplate, type DemoBooking } from "../zingaraDemo.ts";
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

test("approved confirmation opening omits operational time while retaining venue schedules", async () => {
  for (const location of ["cape-town", "johannesburg"] as const) {
    const show = { id: "", date: "2026-12-18", time: location === "cape-town" ? "18:00" : "17:00", label: "Synthetic", location };
    for (const trigger of ["reservation-confirmed", "complimentary-booking"]) {
      const template = defaultCommunicationTemplates.find(item => item.channel === "email" && item.trigger === trigger)!;
      const introMessage = renderCommunicationTemplate(template.body, booking, show);
      assert.doesNotMatch(introMessage, /at (17:00|18:00)/);
      const email = await createZingaraTicketEmail({ booking, show, introMessage, qrPayload: "TEST ONLY", venueSettings: defaultVenueSettings });
      assert.match(email.message, /Show Starts — 19:30/);
      if (location === "cape-town") {
        assert.match(email.message, /Canapés served: 17:30 to 18:30/);
        assert.match(email.html, /A welcome drink and canapés on arrival\./);
        assert.ok(email.html.indexOf("Grounds Open") < email.html.indexOf("Canapés served"));
        assert.ok(email.html.indexOf("Canapés served") < email.html.indexOf("Guest Seating"));
      } else {
        assert.doesNotMatch(email.html, /Canapés|canapés/);
        assert.match(email.html, /A welcome drink on arrival\./);
      }
    }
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
