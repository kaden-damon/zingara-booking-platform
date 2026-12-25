import { requireScamCaseAccess } from "@/lib/scamCaseAccess";
import { privateVerificationResponse as reply, readBoundedBody, sameOriginRequest, verificationEnabled } from "@/lib/verificationSecurity";
import { scamPrivacyNotice, scamRetentionProposal } from "@/lib/scamReports";
import { createBrandedCustomerEmail } from "@/lib/email/customerEmail";
import { scamAlertContent, verificationCodeHtml, verificationCodeMessage } from "@/lib/verificationEmailContent";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const auth = await requireScamCaseAccess(request, "either");
  if (auth.error || !auth.serviceClient) return auth.error;
  if (new URL(request.url).searchParams.get("access") === "true")
    return reply({ canPreview: auth.canPreview, canManageLive: auth.canManageLive, owner: auth.owner });
  if (new URL(request.url).searchParams.get("templates") === "true") {
    const messages = [{ subject: "Your Zingara verification code", message: verificationCodeMessage("123456"), html: verificationCodeHtml("123456"), heading: "Your Verification Code" },
      { ...scamAlertContent("SCAM-000001"), heading: "New Scam Report" }];
    const templates = [];
    for (const message of messages) {
      const rendered = await createBrandedCustomerEmail({ ...message, includeAgePolicy: false, includeSecurityNotice: false, includePrimaryCta: false });
      let html = rendered.html;
      for (const a of rendered.attachments) if (a.cid && Buffer.isBuffer(a.content)) html = html.replaceAll(`cid:${a.cid}`, `data:${a.contentType};base64,${a.content.toString("base64")}`);
      templates.push({ ...message, html });
    }
    return reply({ templates, sent: false });
  }
  if (new URL(request.url).searchParams.get("staff") === "true") {
    if (!auth.owner) return reply({ error: "Only the platform owner can configure case access." }, 403);
    const { data, error } = await auth.serviceClient.from("staff_profiles").select("id,full_name,preview:verification_preview_access!verification_preview_access_staff_profile_id_fkey(staff_profile_id),live:scam_case_access!scam_case_access_staff_profile_id_fkey(staff_profile_id)").eq("active", true).order("full_name");
    if (error) return reply({ error: "Staff could not be loaded." }, 503);
    const granted = (value: unknown) => Array.isArray(value) ? value.length > 0 : Boolean(value);
    return reply({ staff: (data ?? []).map(s => ({ id: s.id, name: s.full_name, canPreview: s.id === auth.staffProfile?.id || granted(s.preview), canManageLive: s.id === auth.staffProfile?.id || granted(s.live), owner: s.id === auth.staffProfile?.id })) });
  }
  if (!auth.owner && !auth.canManageLive) return reply({ error: "Settings are restricted to authorised report managers." }, 403);
  const { data: settings, error } = await auth.serviceClient.from("verification_module_settings").select("public_enabled,retention_approved,retention_months,notification_templates_approved,updated_at").eq("id", true).single();
  if (error) return reply({ error: "Module settings could not be loaded." }, 503);
  const { data: access, error: ae } = auth.owner ? await auth.serviceClient.from("scam_case_access").select("staff_profile_id,granted_at,granted_by") : { data: [], error: null };
  if (ae) return reply({ error: "Access settings could not be loaded." }, 503);
  const { data: previewAccess, error: pe } = auth.owner ? await auth.serviceClient.from("verification_preview_access").select("staff_profile_id,granted_at,granted_by") : { data: [], error: null };
  if (pe) return reply({ error: "Preview access could not be loaded." }, 503);
  return reply({ settings, access, previewAccess, owner: auth.owner, activationApproved: verificationEnabled(),
    privacyNotice: scamPrivacyNotice, retentionProposal: scamRetentionProposal,
    notification: { enabled: false, subject: "New scam report: {{report_reference}}",
      message: "A new suspected scam report has been received: {{report_reference}}. Review it in the secure Zingara Admin workspace. A report is an allegation, not a finding of fraud.",
      to: ["tracy@zingara.co.za", "fatima@zingara.co.za"], cc: ["kaden@kaden.co.za"] } });
}
export async function PATCH(request: Request) {
  const auth = await requireScamCaseAccess(request, "either");
  if (auth.error || !auth.serviceClient || !auth.staffProfile || !auth.user) return auth.error;
  if (!auth.owner || !sameOriginRequest(request)) return reply({ error: "Only the platform owner can change activation or case access." }, 403);
  try {
    const body = JSON.parse(new TextDecoder().decode(await readBoundedBody(request, 1024)));
    if (body.action === "clear-expired-sessions") {
      const { data, error } = await auth.serviceClient.rpc("cleanup_booking_verification_security");
      if (error) return reply({ error: "Expired verification records could not be cleared." }, 503);
      const audit = await auth.serviceClient.from("verification_module_activity").insert({ actor_id: auth.staffProfile.id, action: "expired-security-records-cleared", detail: data });
      if (audit.error) return reply({ error: "Expired records were cleared, but the audit entry needs review. Do not repeat the action." }, 503);
      return reply({ saved: true, cleared: data });
    }
    const access = typeof body.target === "string" && /^[0-9a-f-]{36}$/i.test(body.target) && typeof body.grant === "boolean";
    if (!access && typeof body.publicEnabled !== "boolean") return reply({ error: "Please check the setting." }, 400);
    if (!access && body.publicEnabled && !verificationEnabled()) return reply({ error: "Public activation is locked until management sign-off and the verified release are approved." }, 403);
    if (access && body.scope !== undefined && !["preview", "live"].includes(body.scope)) return reply({ error: "Please select the access type." }, 400);
    const { error } = access && body.scope === "preview"
      ? await auth.serviceClient.rpc("configure_verification_preview_access", { p_actor: auth.staffProfile.id, p_user: auth.user.id, p_target: body.target, p_grant: body.grant })
      : await auth.serviceClient.rpc("configure_verification_module", { p_actor: auth.staffProfile.id, p_user: auth.user.id,
        p_public: access ? false : body.publicEnabled, p_target: access ? body.target : null, p_grant: access ? body.grant : null });
    if (error) return reply({ error: "The setting was not saved. Owner access and staff security remain protected." }, 409);
    return reply({ saved: true });
  } catch { return reply({ error: "Please check the setting." }, 400); }
}
