import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { StaffProfileRow } from "./serverAdmin";
import { tryRecordAuditEvent } from "./serverAudit";
import { mapBookingAmendmentError } from "../bookingAmendmentErrors";

// Failure-only append: no extra authentication, reads or financial payload logging.
export async function recordBookingAmendmentFailure(
  auth: { serviceClient: SupabaseClient; staffProfile: StaffProfileRow; user: User },
  request: Request, bookingReference: string, action: string, error: unknown, correlationId?: string | null,
) {
  const mapped = mapBookingAmendmentError(error);
  const sqlState = error && typeof error === "object" && "code" in error &&
    /^[A-Z0-9]{5}$/.test(String(error.code)) ? String(error.code) : null;
  const reportedCode = error && typeof error === "object" && "message" in error
    ? String(error.message).match(/^[A-Z][A-Z0-9_]{4,80}(?=$|\|)/)?.[0] : null;
  const code = mapped?.code ?? reportedCode ?? sqlState ?? "UNCLASSIFIED_BOOKING_AMENDMENT_FAILURE";
  const requestId = correlationId ?? request.headers.get("x-vercel-id") ?? request.headers.get("x-request-id") ?? crypto.randomUUID();
  console.warn("[Zingara Booking] Amendment rejected", {
    bookingReference, action, staffProfileId: auth.staffProfile.id, requestId, code, sqlState,
  });
  await tryRecordAuditEvent(auth.serviceClient, auth.staffProfile, auth.user, {
    action: "booking.amendment-failed", entityReference: bookingReference, entityType: "booking",
    outcome: "failed", reason: code, request, requestId, sourceArea: "Bookings",
    afterValues: { attemptedAction: action, code, sqlState },
  });
}
