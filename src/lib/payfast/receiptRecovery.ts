import type { SupabaseClient, User } from "@supabase/supabase-js";
import { getRolePermissions, type StaffProfileRow } from "@/lib/supabase/serverAdmin";
import { normalizeStaffVenueScope } from "@/lib/staffLocations";
import { normalizeShowLocation } from "@/lib/zingaraDemo";
import { createItnRecoveryRequest } from "./credentialTransition";

export async function recoverPayFastItnReceipt(
  client: SupabaseClient,
  receiptId: string,
  profile: StaffProfileRow,
  user: Pick<User, "id">,
  handler: (request: Request) => Promise<Response>,
) {
  const role = Array.isArray(profile.roles) ? profile.roles[0] : profile.roles;
  if (!profile.active || profile.user_id !== user.id || !getRolePermissions(role).includes("bookings:reconcile")) {
    return Response.json({ error: "Payment reconciliation access is required." }, { status: 403 });
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(receiptId)) {
    return Response.json({ error: "Choose a valid retained notification." }, { status: 400 });
  }
  const { data: receipt, error } = await client.from("payfast_itn_receipts")
    .select("id,receipt_hash,request_ip,evidence,processing_status,merchant_payment_id,provider_transaction_id")
    .eq("id", receiptId).maybeSingle();
  if (error) throw error;
  if (!receipt) return Response.json({ error: "Notification not found." }, { status: 404 });
  const { data: booking, error: bookingError } = await client.from("bookings")
    .select("id,show_id").eq("booking_reference", receipt.merchant_payment_id).maybeSingle();
  if (bookingError) throw bookingError;
  if (!booking) return Response.json({ error: "Booking not found." }, { status: 404 });
  const { data: show, error: showError } = await client.from("shows")
    .select("venue").eq("id", booking.show_id).maybeSingle();
  if (showError) throw showError;
  const location = normalizeShowLocation(show?.venue);
  const scope = normalizeStaffVenueScope(profile.venue_scope ?? []);
  if (!location || (!scope.includes("all") && !scope.includes(location))) {
    return Response.json({ error: "This performance is outside your assigned location." }, { status: 403 });
  }
  if (receipt.processing_status === "processed") return Response.json({ alreadyProcessed: true });
  let recoveryRequest: Request;
  try {
    recoveryRequest = createItnRecoveryRequest(receipt);
    const data = new URLSearchParams(await recoveryRequest.clone().text());
    if ((data.get("m_payment_id") || data.get("custom_str1")) !== receipt.merchant_payment_id ||
        data.get("pf_payment_id") !== receipt.provider_transaction_id) throw new Error("Notification identity changed.");
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Notification cannot be recovered." }, { status: 409 });
  }
  const { error: auditError } = await client.from("audit_events").insert({
    actor_staff_profile_id: profile.id, actor_auth_user_id: user.id,
    actor_name: profile.full_name, actor_role: role?.name ?? "", actor_location_scope: profile.venue_scope,
    action: "payment.itn-recovery-requested", entity_type: "payfast_itn_receipt",
    entity_reference: receiptId, entity_id: receiptId, outcome: "success",
    source_area: "PayFast reconciliation",
    reason: "Recheck retained provider notification through all original payment validations.",
    before_values: { processingStatus: receipt.processing_status },
    after_values: { validationRequired: true }, changed_fields: [],
  });
  if (auditError) throw auditError;
  return handler(recoveryRequest);
}
