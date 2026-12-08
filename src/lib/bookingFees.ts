export const includedBookingFeeAmount = 10;

export function getBookingFeeAmount(metadata: {
  commercialModel?: unknown;
  corporatePaymentBasis?: unknown;
  pricingProvenance?: { bookingFeeAmount?: unknown; paymentMethod?: unknown; feePolicyVersion?: unknown };
} | null | undefined, ticketGrossAmount: number) {
  const recorded = metadata?.pricingProvenance?.bookingFeeAmount;
  const amount = typeof recorded === "number" || typeof recorded === "string" && recorded.trim() !== "" ? Number(recorded) : NaN;
  if (Number.isFinite(amount) && amount >= 0) return amount;
  if (metadata?.commercialModel === "fixed-buyout-package" ||
    metadata?.corporatePaymentBasis === "invoice-outstanding" || metadata?.corporatePaymentBasis === "invoice-paid" ||
    metadata?.pricingProvenance?.paymentMethod === "eft" ||
    metadata?.pricingProvenance?.feePolicyVersion === "payment-method-v2") return 0;
  // Only unidentified legacy pricing retains the historical embedded-fee interpretation.
  return ticketGrossAmount > 0 ? includedBookingFeeAmount : 0;
}

export function getPersistedBookingFeeAmount(
  notes: unknown,
  ticketGrossAmount: number,
) {
  if (typeof notes === "string" && notes.startsWith("__zingara_booking_meta__:")) {
    try {
      const metadata = JSON.parse(notes.slice("__zingara_booking_meta__:".length));
      return getBookingFeeAmount(metadata, ticketGrossAmount);
    } catch {
      // Historical free-text notes retain the established fee interpretation.
    }
  }
  return ticketGrossAmount > 0 ? includedBookingFeeAmount : 0;
}
