import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const ticket = readFileSync(new URL("../app/ticket/[reference]/ticket-client.tsx", import.meta.url), "utf8");
test("live ticket document actions reuse owner verification, never purchaser details from a shared ticket", () => {
  assert.match(ticket, /\["Invoice", "Receipt"\]/);
  assert.match(ticket, /\/find-booking\?reference=\$\{encodeURIComponent\(booking.reference\)\}/);
  assert.doesNotMatch(ticket, /createBookingDocumentToken|BookingFinancialDocuments|documentToken/);
  const route = readFileSync(new URL("../app/api/booking-documents/route.ts", import.meta.url), "utf8");
  assert.match(route, /readBookingDocumentToken\(body.token\)/);
  assert.match(route, /documentCustomerFingerprint\(context.billing.email\) !== access.customerFingerprint/);
  assert.match(route, /requireActiveStaff\(request\)/);
  assert.doesNotMatch(route, /ticketCode|guestTicket/);
});
test("payment completion retains the existing owner-verified shared billing and document actions", () => {
  const book = readFileSync(new URL("../app/book/page.tsx", import.meta.url), "utf8");
  assert.equal((book.match(/<BookingFinancialDocuments verification=\{\{ reference: bookingReference, email: customerInfo.email \}\} \/>/g) ?? []).length, 2);
  const lookup = readFileSync(new URL("../app/api/find-booking/route.ts", import.meta.url), "utf8");
  const verification = lookup.indexOf("if (!isVerified(");
  const token = lookup.indexOf("documentToken: bookingFinancialDocumentsEnabled && customerEmail");
  assert.ok(verification >= 0 && token > verification);
  const hold = readFileSync(new URL("./bookingFinancialDocumentFeature.ts", import.meta.url), "utf8");
  assert.match(hold, /bookingFinancialDocumentsEnabled: boolean = false/);
});
test("compact ticket retains QR identity, original actions and venue schedule components", () => {
  assert.match(ticket, /minmax\(0,1fr\)_240px/);
  assert.match(ticket, /order-first.*lg:order-last/);
  assert.match(ticket, /value=\{activeTicket.ticketCode\}/);
  for (const action of ["Customise Tickets", "Get Booking Updates", "Download Ticket", "Add to Apple Wallet", "Email Ticket", "Resend Ticket", "Regenerate"]) assert.ok(ticket.includes(action));
  assert.match(ticket, /<AgeRestrictionNotice compact/);
  assert.match(ticket, /<YourEvening[\s\S]*?location=\{showLocation\}[\s\S]*?compact/);
  assert.match(ticket, /onClick=\{\(\) => void saveTicket\(ticket\)\}/);
  assert.match(ticket, /await loadTicketData\(ticket.ticketCode\)/);
});
test("shareable ticket data cannot disclose purchaser verification contacts or erase hidden contacts", () => {
  const api = readFileSync(new URL("../app/api/tickets/[reference]/route.ts", import.meta.url), "utf8");
  assert.match(api, /customer: \{ name: payload.booking.customer.name, email: "", phone: "" \}/);
  assert.match(api, /activeTicket: guestContact\(payload.activeTicket\)/);
  assert.match(api, /guestTickets: payload.booking.guestTickets\?\.map\(guestContact\)/);
  assert.match(api, /corporatePaymentToken: undefined/);
  assert.match(ticket, /ticket.email === undefined && !form.email \? undefined : form.email/);
  assert.match(ticket, /ticket.mobile === undefined && !form.mobile \? undefined : form.mobile/);
});
test("ticket-based booking updates remain separate from financial-document access", () => {
  const push = readFileSync(new URL("../app/api/push-subscriptions/route.ts", import.meta.url), "utf8");
  assert.match(push, /\.eq\("booking_id", booking.id\).eq\("ticket_code", ticketCode\)/);
  assert.match(push, /\["issued", "valid", "checked_in"\]/);
  assert.match(push, /!validTicket && customer.email.trim\(\).toLowerCase\(\) !== normalizedEmail/);
  assert.match(ticket, /ticketCode: activeTicket\?\.ticketCode/);
  assert.doesNotMatch(push, /createBookingDocumentToken|documentToken/);
});
