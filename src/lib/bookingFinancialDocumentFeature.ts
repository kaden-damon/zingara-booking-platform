// Departmental approval hold, authorised by Kaden on 8 December 2026.
// Reactivate only after explicit approval; shared by UI, links and server guards.
export const bookingFinancialDocumentsEnabled: boolean = false;
export const bookingFinancialDocumentsUnavailable = "Invoices and receipts are temporarily unavailable. Please contact the Box Office.";

export function requireBookingFinancialDocumentsEnabled() {
  if (!bookingFinancialDocumentsEnabled) throw new Error(bookingFinancialDocumentsUnavailable);
}
