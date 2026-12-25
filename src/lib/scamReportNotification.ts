import type { SupabaseClient } from "@supabase/supabase-js";
import { scamAlertContent } from "./verificationEmailContent";
import { createBrandedCustomerEmail } from "./email/customerEmail";
import { sendZingaraEmail } from "./email/smtp";
import { insertCommunicationPayload } from "./email/communicationIdempotency";
import { loadManagementEmailRoute, staffEmailDispatch, completeStaffEmailDelivery } from "./email/staffEmailNotifications";

export async function sendScamReportAlert(client: SupabaseClient, id: string) {
  if (process.env.FRAUD_REPORT_NOTIFICATIONS_APPROVED !== "true") return;
  const { data: settings, error: se } = await client.from("verification_module_settings").select("notification_templates_approved").eq("id", true).single();
  if (se || !settings.notification_templates_approved) return;
  const { data: report, error: re } = await client.from("scam_reports").select("id,reference,dataset").eq("id", id).single();
  if (re || report.dataset !== "live") return;
  const route = await loadManagementEmailRoute(client, "scam-report");
  if (!route.enabled || !route.to.length) return;
  // This outbox claim deliberately never retries an uncertain SMTP outcome.
  const { data: claim, error } = await client.from("staff_email_notification_deliveries").upsert({ notification_key: "scam-report",
    event_key: `scam-report:${id}`, status: "processing", to_staff_profile_ids: route.to.map(s => s.id), cc_staff_profile_ids: route.cc.map(s => s.id),
  }, { onConflict: "notification_key,event_key", ignoreDuplicates: true }).select("id").maybeSingle();
  if (error) throw error;
  if (!claim) return;
  const content = scamAlertContent(report.reference);
  const branded = await createBrandedCustomerEmail({ ...content, heading: "New Scam Report", includeAgePolicy: false, includeSecurityNotice: false,
    ctaLabel: "Review in Admin", ctaUrl: "https://book.zingara.co.za/admin?section=fraud-reports" });
  const result = await sendZingaraEmail({ to: route.to.map(s => s.email), cc: route.cc.map(s => s.email), ...content,
    html: branded.html, attachments: branded.attachments, dispatch: staffEmailDispatch(client, "scam-report", { deliveryId: claim.id }) });
  await completeStaffEmailDelivery(client, claim.id, result.ok ? { status: "sent" } : { status: result.suppressed ? "suppressed" : "failed", error: "Notification not confirmed; review delivery evidence before retrying." });
  await insertCommunicationPayload(client, { booking_id: null, customer_id: null, show_id: null,
    channel: "email", type: "custom_message", subject: content.subject, message: content.message,
    status: result.ok ? "sent" : result.suppressed ? "suppressed" : "failed", sent_at: new Date().toISOString() });
}
