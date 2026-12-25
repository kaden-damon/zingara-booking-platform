import { randomUUID } from "node:crypto";
import { requireScamCaseAccess } from "@/lib/scamCaseAccess";
import { scamStatuses } from "@/lib/scamReports";
import { privateVerificationResponse as reply, readBoundedBody, sameOriginRequest } from "@/lib/verificationSecurity";
export const dynamic = "force-dynamic";
const fields = "id,reference,dataset,status,reviewed_at,reviewed_by,contact_name,contact_email,description,website,reported_phone,reported_email,amount_paid,payment_method,created_at,closed_at,legal_hold,revision";
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const dataset = params.get("dataset") === "live" ? "live" : "preview";
  const auth = await requireScamCaseAccess(request, dataset);
  if (auth.error || !auth.staffProfile || !auth.user || !auth.serviceClient) return auth.error;
  const client = auth.serviceClient;
  try {
    const id = params.get("id");
    if (id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ error: "Case not found." }, 404);
      const { data: report, error } = await client.from("scam_reports").select(fields).eq("id", id).eq("dataset", dataset).maybeSingle();
      if (error) throw error;
      if (!report) return reply({ error: "Case not found." }, 404);
      const { data: activity, error: ae } = await client.from("scam_report_activity").select("id,actor_id,actor:staff_profiles(full_name),action,note,created_at,before_values,after_values").eq("report_id", id).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(500);
      const { data: evidence, error: ee } = await client.from("scam_report_evidence").select("id,original_filename,content_type,byte_size,sha256,status,created_at").eq("report_id", id).eq("status", "ready").order("created_at");
      if (ae || ee) throw new Error("CASE_READ_FAILED");
      const { error: auditError } = await client.from("scam_report_activity").insert({ report_id: id, actor_id: auth.staffProfile.id, action: "case-viewed" });
      if (auditError) throw auditError;
      return reply({ report, activity, evidence, historyLimited: activity?.length === 500 });
    }
    const page = Number(params.get("page") ?? 1); const search = params.get("search")?.trim() ?? ""; const status = params.get("status") ?? "";
    if (!Number.isInteger(page) || page < 1 || page > 100000 || search.length > 200 || (status && status !== "reviewed" && !scamStatuses.includes(status as typeof scamStatuses[number]))) return reply({ error: "Please check the selected filters." }, 400);
    const { data, error } = await client.rpc("search_scam_reports", { p_actor: auth.staffProfile.id, p_user: auth.user.id, p_dataset: dataset, p_search: search, p_status: status, p_page: page });
    if (error) throw error;
    return reply(data);
  } catch { const correlationId = randomUUID(); console.error("[Zingara cases] Read failed", { correlationId, actor: auth.staffProfile.id });
    return reply({ error: "Cases could not be loaded. Please try again.", correlationId }, 503); }
}
export async function PATCH(request: Request) {
  const auth = await requireScamCaseAccess(request, "either");
  if (auth.error || !auth.staffProfile || !auth.user || !auth.serviceClient) return auth.error;
  if (!sameOriginRequest(request)) return reply({ error: "Please return to the case workspace." }, 403);
  try {
    const body = JSON.parse(new TextDecoder().decode(await readBoundedBody(request, 16_000)));
    const simpleAction = body.action === "save" || body.action === "review";
    if (!/^[0-9a-f-]{36}$/i.test(body.id) || !Number.isInteger(body.revision) || body.revision < 1 || (!simpleAction && !scamStatuses.includes(body.status)) || typeof body.legalHold !== "boolean" || typeof body.note !== "string" || body.note.length > 3000 || /\u0000/.test(body.note)) return reply({ error: "Please check the report details." }, 400);
    const { data, error } = await auth.serviceClient.rpc(simpleAction ? "review_scam_report_atomic" : "update_scam_report_atomic", { p_report: body.id, p_actor: auth.staffProfile.id, p_user: auth.user.id,
      p_revision: body.revision, ...(simpleAction ? { p_mark_reviewed: body.action === "review" } : { p_status: body.status }), p_note: body.note.trim(), p_hold: body.legalHold });
    if (error) {
      const correlationId = randomUUID();
      const code = ["STALE_CASE_REVISION", "FRAUD_CASE_ACCESS_REQUIRED", "CASE_NOT_FOUND"].find(c => error.message.includes(c)) ?? "CASE_SAVE_FAILED";
      console.error("[Zingara cases] Save failed", { correlationId, code, actor: auth.staffProfile.id, caseId: body.id, action: "save-case" });
      return reply({ error: code === "STALE_CASE_REVISION" ? "This report changed elsewhere. Reload it before saving; your note has not been sent." : code === "FRAUD_CASE_ACCESS_REQUIRED" ? "You do not have access to this report." : "The report could not be saved. Keep your note and try again.", correlationId }, code === "STALE_CASE_REVISION" ? 409 : code === "FRAUD_CASE_ACCESS_REQUIRED" ? 403 : 503);
    }
    return reply({ saved: true, revision: data.revision });
  } catch { return reply({ error: "Please check the case details. Your changes have not been saved." }, 400); }
}
