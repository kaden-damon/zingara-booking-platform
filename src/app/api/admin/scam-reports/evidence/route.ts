import { canAccessScamDataset, requireScamCaseAccess } from "@/lib/scamCaseAccess";
import { scamEvidenceBucket } from "@/lib/scamEvidence";
import { privateVerificationResponse as reply } from "@/lib/verificationSecurity";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const auth = await requireScamCaseAccess(request, "either");
  if (auth.error || !auth.staffProfile || !auth.serviceClient) return auth.error;
  const client = auth.serviceClient; const params = new URL(request.url).searchParams;
  const id = params.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ error: "Evidence not found." }, 404);
  try {
    const { data: e, error } = await client.from("scam_report_evidence").select("id,report_id,preview_path,report:scam_reports!inner(dataset)").eq("id", id).eq("status", "ready").maybeSingle();
    if (error) throw error;
    if (!e) return reply({ error: "Evidence not found." }, 404);
    const report = Array.isArray(e.report) ? e.report[0] : e.report;
    if (!report || !canAccessScamDataset(auth, report.dataset)) return reply({ error: "You do not have access to this evidence." }, 403);
    const { data, error: de } = await client.storage.from(scamEvidenceBucket).download(e.preview_path);
    if (de || !data) throw new Error("EVIDENCE_UNAVAILABLE");
    const { error: ae } = await client.from("scam_report_activity").insert({ report_id: e.report_id, actor_id: auth.staffProfile.id, action: params.get("preview") === "true" ? "evidence-viewed" : "evidence-downloaded", after_values: { evidenceId: id } });
    if (ae) throw ae;
    return new Response(data, { headers: { "Content-Type": "image/png", "Content-Disposition": 'inline; filename="evidence.png"',
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Referrer-Policy": "no-referrer" } });
  } catch { return reply({ error: "Evidence could not be downloaded. Please try again." }, 503); }
}
