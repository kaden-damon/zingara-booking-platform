import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { bookingFinancialDocumentsEnabled, bookingFinancialDocumentsUnavailable, requireBookingFinancialDocumentsEnabled } from "./bookingFinancialDocumentFeature.ts";
import { bookingDocumentEmailActions } from "./bookingDocumentAccess.ts";

test("departmental approval hold fails closed and omits new email actions", () => {
  assert.equal(bookingFinancialDocumentsEnabled, false);
  assert.throws(requireBookingFinancialDocumentsEnabled, { message: bookingFinancialDocumentsUnavailable });
  assert.deepEqual(bookingDocumentEmailActions("SYNTHETIC", "guest@example.invalid"), []);
});

test("document API blocks all actions before client, authentication or document work", () => {
  const route = readFileSync(new URL("../app/api/booking-documents/route.ts", import.meta.url), "utf8");
  assert.ok(route.indexOf("if (!bookingFinancialDocumentsEnabled)") < route.indexOf("const client = getServiceClient()"));
  assert.match(route, /BOOKING_FINANCIAL_DOCUMENTS_DISABLED/);
  assert.match(route, /status: 503, headers/);
});

test("both UI entry points are gated while accounting document controls are retained", () => {
  const component = readFileSync(new URL("../app/components/BookingFinancialDocuments.tsx", import.meta.url), "utf8");
  assert.match(component, /bookingFinancialDocumentsEnabled \? <EnabledBookingFinancialDocuments/);
  const ticket = readFileSync(new URL("../app/ticket/[reference]/ticket-client.tsx", import.meta.url), "utf8");
  assert.match(ticket, /bookingFinancialDocumentsEnabled && <div aria-label="Booking financial documents"/);
  const admin = readFileSync(new URL("../app/admin/BookingDocumentsSection.tsx", import.meta.url), "utf8");
  for (const label of ["Quotes &amp; Invoices", "View PDF", "Download PDF", "Create Invoice Draft"]) assert.ok(admin.includes(label));
  assert.match(admin, /\/api\/admin\/xero\?bookingDocumentsReference=/);
});
