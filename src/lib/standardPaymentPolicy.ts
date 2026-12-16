export const publicStandardPaymentPolicy = "deposit-only-v1" as const;
export const standardDepositPerGuest = 550;

// Only newly saved public bookings opt in. Existing agreements are not inferred.
export function getPublicStandardDepositDue(booking: {
  publicPaymentPolicy?: string;
  paymentPolicy?: string;
  partySize: number;
  totalPrice: number;
  amountPaid?: number;
}) {
  if (booking.publicPaymentPolicy !== publicStandardPaymentPolicy || booking.paymentPolicy === "full-payment-only") return undefined;
  return Math.max(0, Math.round((Math.min(booking.totalPrice, booking.partySize * standardDepositPerGuest) - (booking.amountPaid ?? 0)) * 100) / 100);
}
