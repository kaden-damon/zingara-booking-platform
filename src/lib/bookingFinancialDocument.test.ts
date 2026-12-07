import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { bookingDocumentLines, validateDocumentBilling, verifiedDocumentPayments, type DocumentPayment, type FinancialDocumentSnapshot } from "./bookingFinancialDocument.ts";
import { createBookingDocumentToken, documentCustomerFingerprint, readBookingDocumentToken } from "./bookingDocumentAccess.ts";
import { createBookingFinancialDocumentPdf } from "./bookingFinancialDocumentPdf.ts";

const billing = { name: "Synthetic Guest", email: "guest@example.test", address: "1 Sample Road, Cape Town", vatRegistered: false, vatNumber: "" };
const booking = { booking_reference: "TEST-DOCUMENT", booking_source: "online", booking_origin: "customer_public", corporate_request_id: null, notes: null,
  subtotal_amount: 1000, addons_total: 0, discount_amount: 0, service_fee: 0, total_amount: 1000 };
const payment: DocumentPayment = { id: "sample-payment", amount: 500, method: "payfast", payment_status: "deposit_paid", payment_type: "deposit", processed_at: "2026-12-07T10:00:00Z", provider_gross_amount: 510, provider_transaction_id: "synthetic-provider", reference: "SAMPLE" };

test("full invoice billing is required only above the SARS threshold; VAT-registered recipients supply their VAT number", () => {
  assert.equal(validateDocumentBilling({ ...billing, address: "" }, 500000).address, "");
  assert.throws(() => validateDocumentBilling({ ...billing, address: "" }, 500001), /billing address/);
  assert.throws(() => validateDocumentBilling({ ...billing, vatRegistered: true }, 600000), /VAT number/);
  assert.equal(validateDocumentBilling({ ...billing, vatRegistered: true, vatNumber: "4123456789" }, 600000).vatNumber, "4123456789");
  assert.equal(validateDocumentBilling({ ...billing, vatNumber: "unverified" }, 600000).vatNumber, "");
});
test("invoice uses existing inclusive VAT and non-VAT gratuity with exact cents", () => {
  const totals = bookingDocumentLines({ ...booking, service_fee: 125, total_amount: 1125 });
  assert.equal(totals.totalCents, 112500);
  assert.equal(totals.lines.find(line => line.mappingCategory === "gratuity")?.taxCents, 0);
  assert.equal(totals.subtotalCents + totals.taxCents, totals.totalCents);
  assert.throws(() => bookingDocumentLines({ ...booking, total_amount: 999 }), /reconcile/);
});
test("receipt keeps deposit, balance and actual gross fees separate without adding unpaid money", () => {
  const rows = verifiedDocumentPayments([payment, { ...payment, id: "balance", amount: 250, provider_gross_amount: 260, provider_transaction_id: "balance", payment_type: "balance" }], [], false);
  assert.equal(rows.length, 2);
  assert.equal(rows.reduce((sum, row) => sum + row.appliedCents, 0), 75000);
  assert.equal(rows.reduce((sum, row) => sum + row.grossCents, 0), 77000);
  assert.equal(rows.reduce((sum, row) => sum + row.feeCents, 0), 2000);
});
test("failed/pending/COMP/adjustment/unknown evidence and duplicates cannot become receipts", () => {
  for (const overrides of [{ payment_status: "pending_payment" }, { payment_status: "cancelled" }, { payment_type: "comp" }, { payment_type: "adjustment" }, { method: "platform" }, { method: "unknown", provider_transaction_id: null }]) {
    assert.equal(verifiedDocumentPayments([{ ...payment, ...overrides }], [], false).length, 0);
  }
  assert.equal(verifiedDocumentPayments([payment, { ...payment, id: "duplicate" }], [], false).length, 1);
  assert.equal(verifiedDocumentPayments([payment], [payment.id], false).length, 0);
  assert.equal(verifiedDocumentPayments([{ ...payment, payment_status: "refunded" }], [], false).length, 1);
});
test("legacy receipts require linked evidence and never fabricate payment dates or methods", () => {
  const legacy = { ...payment, method: "platform", processed_at: null, provider_transaction_id: null, provider_gross_amount: null };
  assert.equal(verifiedDocumentPayments([legacy], [], false).length, 0);
  const result = verifiedDocumentPayments([legacy], [], true)[0];
  assert.equal(result.date, null); assert.match(result.method, /not recorded/); assert.equal(result.grossCents, 50000);
});
test("manual receipts need a recorded processing date and never invent a provider fee", () => {
  const manual = { ...payment, method: "manual_eft", provider_transaction_id: null, provider_gross_amount: null };
  assert.equal(verifiedDocumentPayments([manual], [], false)[0].feeCents, 0);
  assert.equal(verifiedDocumentPayments([{ ...manual, processed_at: null }], [], false).length, 0);
});
test("document-only tokens are scoped, signed, time-limited and contain no customer email", () => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-document-test-key-only";
  const token = createBookingDocumentToken("TEST-ONE", billing.email, 1000000);
  assert.deepEqual(readBookingDocumentToken(token, 1000001), { reference: "TEST-ONE", customerFingerprint: documentCustomerFingerprint(billing.email) });
  assert.equal(readBookingDocumentToken(`${token}x`, 1000001), null);
  assert.equal(readBookingDocumentToken(token, 1000000 + 31 * 86400000), null);
  assert.equal(readBookingDocumentToken("untrusted", 1000001), null);
  assert.ok(!Buffer.from(token.split(".")[0], "base64url").toString().includes(billing.email));
});
export function financialDocumentFixture(kind: "invoice" | "receipt", venue = "cape-town"): FinancialDocumentSnapshot {
  return { kind, reference: kind === "invoice" ? "ZINV-SYNTHETIC" : "ZREC-SYNTHETIC", issuedAt: "2026-12-07T12:00:00Z",
    bookingReference: booking.booking_reference, venue, performanceDate: "2026-12-18", performanceTime: venue === "cape-town" ? "18:00" : "17:00", guests: 2,
    billing, ...bookingDocumentLines(booking), bookingValueCents: 100000, bookingPaidCents: 50000, outstandingCents: 50000,
    payments: verifiedDocumentPayments([payment], [], false), refundCents: 0 };
}
test("PDFs show reference, exact values and payment history, never unrelated reference-customer details", () => {
  for (const kind of ["invoice", "receipt"] as const) {
    const pdf = new TextDecoder().decode(createBookingFinancialDocumentPdf(financialDocumentFixture(kind)));
    assert.match(pdf, /%PDF-1.4/); assert.match(pdf, /TEST-DOCUMENT/); assert.match(pdf, /4450323193/);
    assert.match(pdf, /Synthetic Guest/); assert.doesNotMatch(pdf, /OpenAI|PW6LTANA|Kaden Damon/);
    if (kind === "receipt") { assert.match(pdf, /Payment history/); assert.match(pdf, /R510\.00/); }
  }
});
test("long invoice and receipt documents paginate while retaining all line items and totals", () => {
  const fixture = financialDocumentFixture("receipt");
  fixture.lines = Array.from({ length: 65 }, (_, index) => ({ ...fixture.lines[0], description: `Synthetic line ${index + 1} with sufficient details to wrap without being truncated` }));
  const pdf = new TextDecoder().decode(createBookingFinancialDocumentPdf(fixture));
  assert.ok((pdf.match(/\/Type \/Page\b/g)?.length ?? 0) > 1);
  assert.match(pdf, /Synthetic line 65/); assert.match(pdf, /Payment history/); assert.match(pdf, /Amount paid/);
});
test("PDF presentation retains immutable amounts across venues, deposits, full payments and refunds", () => {
  for (const venue of ["cape-town", "johannesburg"]) for (const kind of ["invoice", "receipt"] as const) {
    for (const state of ["deposit", "paid", "refunded"]) {
      const snapshot = financialDocumentFixture(kind, venue);
      snapshot.guests = 5;
      snapshot.lines[0] = { ...snapshot.lines[0], description: "Tickets - 5 guests" };
      if (state !== "deposit") {
        snapshot.bookingPaidCents = 100000; snapshot.outstandingCents = 0;
        snapshot.payments[0] = { ...snapshot.payments[0], appliedCents: 100000, grossCents: 101000 };
      }
      if (state === "refunded") snapshot.refundCents = 25000;
      const original = JSON.stringify(snapshot);
      const pdf = new TextDecoder().decode(createBookingFinancialDocumentPdf(snapshot));
      assert.equal(JSON.stringify(snapshot), original);
      assert.match(pdf, /Booking total/); assert.match(pdf, /Payments applied/); assert.match(pdf, /Outstanding balance/);
      assert.match(pdf, /\(5\) Tj/); assert.match(pdf, /R198\.00/); assert.match(pdf, /R1,000\.00/);
      assert.doesNotMatch(pdf, /Original invoice|Booking payments|Verified payments|Net receipts/);
      if (kind === "receipt") {
        assert.match(pdf, /Payment method/); assert.match(pdf, /Receipt number/); assert.match(pdf, /Booking fees paid/);
        assert.match(pdf, /R10\.00/); assert.match(pdf, /PayFast/);
        assert.doesNotMatch(pdf, /Visa|Mastercard/);
        if (state === "refunded") { assert.match(pdf, /Net amount paid/); assert.match(pdf, /R760\.00/); }
        else assert.doesNotMatch(pdf, /\(Refunds\)/);
      }
    }
  }
});
test("other applied credits remain separate from cash and unknown ticket quantities stay aggregated", () => {
  const snapshot = financialDocumentFixture("receipt");
  snapshot.bookingPaidCents = 70000;
  snapshot.lines[0] = { ...snapshot.lines[0], description: "Tickets - 3 guests" };
  const pdf = new TextDecoder().decode(createBookingFinancialDocumentPdf(snapshot));
  assert.match(pdf, /Other applied credits/); assert.match(pdf, /R200\.00/);
  assert.match(pdf, /\(1\) Tj/); assert.doesNotMatch(pdf, /R333\.33/);
  snapshot.payments = Array.from({ length: 45 }, (_, index) => ({ ...snapshot.payments[0], reference: `Recorded payment ${index + 1}` }));
  const long = new TextDecoder().decode(createBookingFinancialDocumentPdf(snapshot));
  assert.match(long, /Recorded payment 45/);
  assert.ok((long.match(/\(Payment method\)/g)?.length ?? 0) > 1);
});
test("storage is append-only, private, persistent and cannot enqueue competing Xero invoices", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261207180000_customer_financial_documents.sql", import.meta.url), "utf8");
  assert.match(sql, /enable row level security/); assert.match(sql, /from public,anon,authenticated/);
  assert.match(sql, /unique\(booking_id,kind,document_key\)/); assert.match(sql, /customer_financial_one_invoice_idx/);
  assert.match(sql, /before update or delete/); assert.match(sql, /EXISTING_ACCOUNTING_DOCUMENT/);
  assert.doesNotMatch(sql, /insert into public\.xero_sync_outbox|update public\.bookings|update public\.payments/i);
  const server = readFileSync(new URL("./bookingFinancialDocumentServer.ts", import.meta.url), "utf8");
  assert.match(server, /Array\.isArray\(data\) \? data\[0\] : data/);
  assert.match(server, /if \(!issued\?\.snapshot\)/);
});

test("document polish preserves issuance and places the heading before compact actions", () => {
  const panel = readFileSync(new URL("../app/admin/BookingDocumentsSection.tsx", import.meta.url), "utf8");
  const rendering = panel.slice(panel.indexOf("  return ("));
  assert.ok(rendering.indexOf("Financial Documents") < rendering.indexOf("<BookingFinancialDocuments"));
  assert.match(rendering, /mt-4 flex flex-wrap items-center justify-between gap-3 border-t/);
  const ui = readFileSync(new URL("../app/components/BookingFinancialDocuments.tsx", import.meta.url), "utf8");
  assert.match(ui, /flex flex-wrap gap-3/);
  assert.match(ui, /role=\{messageIsError \? "alert" : "status"\}/);
  const sql = readFileSync(new URL("../../supabase/migrations/20261207190000_customer_document_numbering_start.sql", import.meta.url), "utf8");
  assert.match(sql, /previous_value >= 1000000 then return/);
  assert.match(sql, /floor\(random\(\) \* 7000000\)/);
  assert.match(sql, /start with %s restart with %s/);
  assert.doesNotMatch(sql, /update |delete |zingara_invoice_draft_number_seq|setval\(/i);
});
