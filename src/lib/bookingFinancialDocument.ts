import { calculateXeroDocumentTotals, type XeroCalculatedLine } from "./xero/documentMath.ts";
import { buildAuthoritativeBookingInvoiceDraft, directBookingInvoiceRevenueCategory } from "./xero/bookingInvoice.ts";
import { getPersistedBookingFeeAmount } from "./bookingFees.ts";

export type DocumentBilling = { name: string; email: string; address: string; vatNumber: string; vatRegistered: boolean };
export type DocumentPayment = {
  id: string; amount: number; method: string | null; payment_status: string;
  payment_type: string; processed_at: string | null; provider_gross_amount: number | null;
  provider_transaction_id: string | null; reference: string | null;
};
export type FinancialDocumentSnapshot = {
  kind: "invoice" | "receipt"; reference: string; issuedAt: string;
  bookingReference: string; venue: string; performanceDate: string; performanceTime: string;
  guests: number; billing: DocumentBilling; lines: XeroCalculatedLine[];
  subtotalCents: number; taxCents: number; totalCents: number;
  bookingValueCents: number; outstandingCents: number; bookingPaidCents: number;
  payments: Array<{ reference: string; date: string | null; method: string; appliedCents: number; feeCents: number; grossCents: number }>;
  refundCents: number; invoiceReference?: string; existingInvoice?: boolean;
};

export function documentCents(value: number) {
  if (!Number.isFinite(Number(value))) throw new Error("The recorded financial values could not be verified.");
  const result = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(result)) throw new Error("The recorded amount is too large.");
  return result;
}

export function validateDocumentBilling(input: Partial<DocumentBilling>, totalCents: number): DocumentBilling {
  const clean = (value: unknown, length: number) => {
    const text = typeof value === "string" ? value.trim() : "";
    if (text.length > length) throw new Error("The billing details are too long.");
    return text;
  };
  const billing = { name: clean(input.name, 200), email: clean(input.email, 320),
    address: clean(input.address, 1000), vatNumber: clean(input.vatNumber, 32), vatRegistered: input.vatRegistered === true };
  if (!billing.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(billing.email)) throw new Error("Enter your billing name and email address.");
  if (totalCents > 500000 && !billing.address) throw new Error("A billing address is required for invoices over R5,000.");
  if (billing.vatRegistered && !/^4\d{9}$/.test(billing.vatNumber)) throw new Error("Enter the recipient's 10-digit South African VAT number.");
  if (!billing.vatRegistered) billing.vatNumber = "";
  return billing;
}

export function verifiedDocumentPayments(payments: DocumentPayment[], reversedPaymentIds: string[], legacyEvidence: boolean,
  manualEvidence: Array<{ payment_id: string; received_on: string; bank_reference: string }> = []) {
  const seen = new Map<string, string>();
  return payments.flatMap(payment => {
    if (reversedPaymentIds.includes(payment.id) || !["fully_paid", "deposit_paid", "refunded"].includes(payment.payment_status) ||
      ["comp", "refund", "adjustment"].includes(payment.payment_type) || documentCents(payment.amount) <= 0) return [];
    const provider = payment.method === "payfast" && Boolean(payment.provider_transaction_id);
    const evidence = manualEvidence.find(row => row.payment_id === payment.id);
    const manual = Boolean(evidence || (payment.processed_at && ["manual_eft", "eft", "manual", "cash", "card"].includes(payment.method ?? "")));
    const imported = legacyEvidence && ["platform", "dineplan", "legacy_import", "imported"].includes(payment.method ?? "");
    if (!provider && !manual && !imported) return [];
    const key = provider ? `payfast:${payment.provider_transaction_id}` : payment.id;
    const appliedCents = documentCents(payment.amount);
    const grossCents = provider && payment.provider_gross_amount !== null ? documentCents(payment.provider_gross_amount) : appliedCents;
    if (grossCents < appliedCents) throw new Error("The payment amount and booking allocation do not reconcile.");
    const value = `${appliedCents}:${grossCents}`;
    if (seen.has(key)) {
      if (seen.get(key) !== value) throw new Error("Duplicate payment records need reconciliation before a receipt can be issued.");
      return [];
    }
    seen.set(key, value);
    return [{ reference: evidence?.bank_reference || payment.reference || payment.provider_transaction_id || `ZR-${payment.id.toUpperCase()}`, date: evidence?.received_on || payment.processed_at,
      method: provider ? "PayFast" : evidence ? "EFT" : imported ? "Imported payment (method not recorded)" : payment.method === "manual_eft" || payment.method === "eft" ? "EFT" : payment.method === "manual" ? "Manual payment (method not recorded)" : payment.method!,
      appliedCents, feeCents: grossCents - appliedCents, grossCents }];
  });
}

export function bookingDocumentLines(booking: {
  booking_reference: string; booking_source: string; booking_origin: string | null;
  corporate_request_id: string | null; notes: string | null; subtotal_amount: number;
  guest_count?: number;
  addons_total: number; discount_amount: number; service_fee: number; total_amount: number;
}) {
  const draft = buildAuthoritativeBookingInvoiceDraft({
    bookingReference: booking.booking_reference, bookingNotes: booking.notes,
    bookingFeeAmount: getPersistedBookingFeeAmount(booking.notes, Number(booking.subtotal_amount) - Number(booking.addons_total)),
    revenueCategory: directBookingInvoiceRevenueCategory({ bookingNotes: booking.notes,
      bookingOrigin: booking.booking_origin, bookingSource: booking.booking_source, corporateRequestId: booking.corporate_request_id }),
    subtotalAmount: Number(booking.subtotal_amount), addonsTotal: Number(booking.addons_total),
    discountAmount: Number(booking.discount_amount), serviceFee: Number(booking.service_fee), totalAmount: Number(booking.total_amount),
  });
  let lines = draft.lines;
  if (booking.notes?.startsWith("__zingara_booking_meta__:")) {
    try {
      const metadata = JSON.parse(booking.notes.slice("__zingara_booking_meta__:".length));
      const addons = Array.isArray(metadata.addons) ? metadata.addons as Array<{ name: string; price: number; quantity?: number; unitPrice?: number }> : [];
      const priced = addons.filter(addon => Number(addon.price) > 0);
      if (priced.length && priced.every(addon => typeof addon.name === "string" && addon.name.trim()) &&
        priced.reduce((sum, addon) => sum + documentCents(addon.price), 0) === documentCents(booking.addons_total)) {
        lines = lines.flatMap(line => line.mappingCategory === "addons" ? priced.map(addon => ({ ...line,
          description: `${addon.name}${addon.quantity ? ` (${addon.quantity})` : ""}`, unitPrice: (documentCents(addon.price) / 100).toFixed(2),
        })) : [line]);
      }
    } catch { /* Retain the verified aggregate, never infer missing add-on amounts. */ }
  }
  lines = lines.map(line => line.mappingCategory === "ticket_sales" && booking.guest_count ? { ...line, description: `Tickets - ${booking.guest_count} guests` } : line);
  const totals = calculateXeroDocumentTotals(lines, draft.lineAmountType);
  if (totals.totalCents !== documentCents(booking.total_amount)) throw new Error("The invoice components need to be verified before this invoice can be issued.");
  return totals;
}
