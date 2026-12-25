import { getBookingTicketState, type DemoBooking } from "./zingaraDemo";

export type VerificationTicket = { ticket_status: string; used?: boolean };
export type VerificationBooking = {
  booking_status: string; payment_status: string; total_amount: number;
  amount_paid: number; balance_outstanding: number; archived_at: string | null;
};
export type VerificationResult = {
  state: "verified" | "outstanding" | "ineligible" | "review";
  heading: string; message: string;
  admission: "eligible" | "used" | "ineligible" | "box-office";
  ticket: "valid" | "used" | "invalid" | "not-issued";
  recordedPaid: number | null; outstanding: number | null;
};
export type VerificationBadge = { label: string; tone: "green" | "amber" | "red"; icon: "check" | "notice" | "cross" };
export function verificationPresentation(result: VerificationResult, badges: VerificationBadge[]) {
  if (result.admission === "used") return { heading: "Ticket Already Used", tone: "red", icon: "cross", guidance: "This ticket cannot be used again. Contact Box Office." } as const;
  if (badges.some(badge => badge.label === "Ticket Cancelled"))
    return { heading: "Ticket Cancelled", tone: "red", icon: "cross", guidance: "Not valid for admission. Contact Box Office." } as const;
  if (["verified", "outstanding"].includes(result.state)) return { heading: "Booking Verified", tone: "green", icon: "check",
    guidance: result.admission === "eligible" ? "Admission is subject to your booking terms and entrance checks."
      : "Your balance follows your booking agreement. Contact Box Office about admission." } as const;
  return { heading: "Unable to Verify", tone: result.state === "ineligible" ? "red" : "amber", icon: "notice",
    guidance: result.state === "ineligible" ? "Not currently valid for admission. Contact Box Office." : "Contact Box Office to confirm admission before travelling." } as const;
}
export function bookingVerificationBadges(result: VerificationResult, paymentEvidenceVerified = false, cancelled = false, ticketChecked = true): VerificationBadge[] {
  const badges: VerificationBadge[] = [{ label: "Booking Verified", tone: "green", icon: "check" }];
  if (ticketChecked && result.ticket === "valid" && ["verified", "outstanding"].includes(result.state))
    badges.push({ label: "Ticket Verified", tone: "green", icon: "check" });
  if (paymentEvidenceVerified && result.recordedPaid !== null && result.recordedPaid > 0)
    badges.push({ label: "Payment Verified", tone: "green", icon: "check" });
  if (result.state === "outstanding" && result.outstanding !== null && result.outstanding > 0)
    badges.push({ label: "Balance Outstanding", tone: "amber", icon: "notice" });
  if (result.admission === "used") badges.push({ label: "Ticket Already Used", tone: "red", icon: "cross" });
  else if (result.state === "ineligible") badges.push({ label: cancelled ? ticketChecked ? "Ticket Cancelled" : "Booking Cancelled" : "Unable to Verify", tone: "red", icon: "cross" });
  else if (result.state === "review") badges.push({ label: "Unable to Verify", tone: "amber", icon: "notice" });
  return badges;
}

export const unableToVerify = "We could not verify those details. Please check them or contact Box Office. This does not mean a booking is fraudulent.";
export const officialBookingUrl = "https://book.zingara.co.za";
export const officialBoxOffice = { email: "boxoffice@zingara.co.za", phone: "021 891 0448" };
export function savedVerificationAmount(value: unknown) {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value))) return NaN;
  return Number(value);
}

// Read-only companion to the existing entrance policy, not a check-in action.
export function projectBookingVerification(input: {
  booking: VerificationBooking; tickets: VerificationTicket[];
  performanceDate: string; now?: Date; paymentReview?: boolean;
  suppliedTicket?: VerificationTicket | null;
}): VerificationResult {
  const b = input.booking;
  const money = [b.total_amount, b.amount_paid, b.balance_outstanding];
  const invalidMoney = money.some(value => !Number.isFinite(value) || value < 0);
  const base: VerificationResult = {
    state: "review", heading: "Booking Requires Review", admission: "box-office",
    message: "Your booking record was found. Please contact Box Office before travelling.",
    ticket: "not-issued", recordedPaid: invalidMoney ? null : b.amount_paid, outstanding: invalidMoney ? null : b.balance_outstanding,
  };
  const terminal = new Set(["cancelled", "refunded", "expired", "void"]);
  const parsedDate = new Date(`${input.performanceDate}T00:00:00Z`);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(input.performanceDate) && Number.isFinite(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === input.performanceDate;
  const candidates = input.suppliedTicket === undefined ? input.tickets : input.suppliedTicket ? [input.suppliedTicket] : [];
  const valid = candidates.some(t => ["valid", "issued"].includes(t.ticket_status) && !t.used);
  const used = candidates.length > 0 && candidates.every(t => t.used || t.ticket_status === "checked_in");
  base.ticket = input.suppliedTicket === null ? "invalid" : used ? "used" : valid ? "valid" : candidates.length ? "invalid" : "not-issued";
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(input.now ?? new Date());
  const part = (type: string) => day.find(p => p.type === type)?.value;
  const today = `${part("year")}-${part("month")}-${part("day")}`;
  if (terminal.has(b.booking_status) || terminal.has(b.payment_status) ||
      (validDate && input.performanceDate < today)) {
    return { ...base, state: "ineligible", heading: "Not Eligible for Admission", admission: "ineligible", ticket: used ? "used" : "invalid", message: "This booking is not currently eligible for admission. Please contact Box Office." };
  }
  const knownBooking = ["confirmed", "checked_in", "completed", "no_show", "waitlisted", "pending_payment", "new", "pending"];
  const knownPayment = ["fully_paid", "deposit_paid", "partially_paid", "unpaid", "pending_payment", "comp_vip", "paid"];
  if (b.archived_at || invalidMoney || input.paymentReview || !knownBooking.includes(b.booking_status) || !knownPayment.includes(b.payment_status) || !validDate) return base;
  if (b.total_amount > 0 && b.amount_paid === 0 && b.balance_outstanding === 0 && b.payment_status !== "comp_vip") return base;
  const entranceState = getBookingTicketState({
    status: b.booking_status.replaceAll("_", "-") as DemoBooking["status"],
    paymentStatus: b.payment_status.replaceAll("_", "-") as DemoBooking["paymentStatus"],
    totalPrice: b.total_amount, balanceDue: b.balance_outstanding,
  });
  if (used) return { ...base, heading: "Ticket Already Used", ticket: "used", admission: "used", message: "This ticket has already been used. It cannot be used for another admission." };
  if (entranceState === "Checked In") return { ...base, message: "This booking has recorded entry. Please contact Box Office to confirm this ticket's admission arrangements." };
  if (input.suppliedTicket === null || (input.suppliedTicket && terminal.has(input.suppliedTicket.ticket_status)))
    return { ...base, state: "ineligible", heading: "Unable to Verify Ticket", admission: "ineligible", message: "We could not confirm this ticket as valid for your booking. Please contact Box Office." };
  if (b.balance_outstanding > 0 && ["confirmed", "new", "pending_payment", "pending"].includes(b.booking_status))
    return { ...base, state: "outstanding", heading: "Booking Verified: Payment Outstanding", message: b.payment_status === "deposit_paid" && b.amount_paid > 0
      ? "Your booking and recorded deposit are verified. The remaining balance follows your booking agreement. Box Office can confirm admission arrangements."
      : "Your booking record is verified, with payment outstanding. Please contact Box Office to confirm admission arrangements." };
  if (entranceState !== "Active" || !valid) return base;
  return { ...base, heading: "Booking Verified", state: b.balance_outstanding > 0 ? "outstanding" : "verified", admission: "eligible",
    message: b.balance_outstanding > 0
      ? "Your booking and ticket are valid. A recorded balance remains payable under your booking agreement."
      : "Your booking and ticket are valid. Admission remains subject to the existing booking terms and entrance checks." };
}
