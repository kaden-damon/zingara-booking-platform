export const includedBookingFeeAmount = 10;

export function getBookingFeeAmount(metadata: {
  commercialModel?: unknown;
  corporatePaymentBasis?: unknown;
  partySize?: unknown;
  pricePerPerson?: unknown;
  agreedPriceSource?: unknown;
  source?: unknown;
  valueAllocation?: { otherAmount?: unknown };
  pricingProvenance?: { agreedPricePerPerson?: unknown; bookingFeeAmount?: unknown; paymentMethod?: unknown; feePolicyVersion?: unknown };
} | null | undefined, ticketGrossAmount: number) {
  const savedUnitPrice = metadata?.pricingProvenance?.agreedPricePerPerson ?? (
    metadata?.pricingProvenance?.bookingFeeAmount == null && metadata?.agreedPriceSource === "standard-zone"
      ? metadata.pricePerPerson
      : undefined
  );
  const tickets = Number(savedUnitPrice) * Number(metadata?.partySize);
  // A separately collected provider fee is not part of the saved ticket obligation.
  if (metadata?.valueAllocation?.otherAmount === 0) return 0;
  if (metadata?.commercialModel !== "fixed-buyout-package" &&
    ["online", "admin"].includes(String(metadata?.source)) && tickets > 0 &&
    Math.round(tickets * 100) === Math.round(ticketGrossAmount * 100)) return 0;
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
