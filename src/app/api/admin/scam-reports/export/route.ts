import { createHash } from "node:crypto";
import { canAccessScamDataset, requireScamCaseAccess } from "@/lib/scamCaseAccess";
import { scamEvidenceBucket } from "@/lib/scamEvidence";
import { privateVerificationResponse as reply } from "@/lib/verificationSecurity";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const auth = await requireScamCaseAccess(request, "either");
  if (auth.error || !auth.serviceClient || !auth.staffProfile) return auth.error;
  const client = auth.serviceClient; const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ error: "Case not found." }, 404);
  try {
    const { data: r, error } = await client.from("scam_reports").select("id,reference,dataset,status,reviewed_at,reviewed_by,contact_name,contact_email,description,website,reported_phone,reported_email,amount_paid,payment_method,created_at,closed_at,legal_hold").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!r) return reply({ error: "Case not found." }, 404);
    if (!canAccessScamDataset(auth, r.dataset)) return reply({ error: "You do not have access to this report." }, 403);
    const { data: files, error: ee } = await client.from("scam_report_evidence").select("id,storage_path,preview_path,sha256,original_filename").eq("report_id", id).eq("status", "ready");
    if (ee) throw ee;
    const { default: JSZip } = await import("jszip"); const zip = new JSZip();
    zip.file("report.json", JSON.stringify(r, null, 2));
    // Supabase caps each response; page explicitly so older audit events survive export.
    const history = [];
    for (let offset = 0; ; offset += 500) {
      const { data: page, error: he } = await client.from("scam_report_activity").select("id,actor_id,action,note,before_values,after_values,created_at")
        .eq("report_id", id).order("created_at").order("id").range(offset, offset + 499);
      if (he) throw he;
      history.push(...(page ?? [])); if (!page || page.length < 500) break;
    }
    zip.file("activity-history.json", JSON.stringify(history, null, 2));
    const manifest = [];
    for (const f of files ?? []) {
      const source = await client.storage.from(scamEvidenceBucket).download(f.storage_path);
      const preview = await client.storage.from(scamEvidenceBucket).download(f.preview_path);
      if (source.error || preview.error || !source.data || !preview.data) throw new Error("EXPORT_STORAGE_FAILED");
      const bytes = new Uint8Array(await source.data.arrayBuffer());
      if (createHash("sha256").update(bytes).digest("hex") !== f.sha256) throw new Error("EVIDENCE_INTEGRITY_FAILED");
      zip.file(`${f.id}/source.bin`, bytes); zip.file(`${f.id}/preview.png`, await preview.data.arrayBuffer());
      manifest.push({ id: f.id, originalFilename: f.original_filename, sha256: f.sha256 });
    }
    zip.file("evidence-manifest.json", JSON.stringify(manifest, null, 2));
    zip.file("READ-ME.txt", "Confidential allegations, not findings of fraud. Authorised review only. source.bin preserves the submitted bytes and must be treated as untrusted. preview.png is the decoded image. Do not forward without authorised review. No external complaint has been submitted.");
    const { error: ae } = await client.from("scam_report_activity").insert({ report_id: id, actor_id: auth.staffProfile.id, action: "case-exported" });
    if (ae) throw ae;
    return new Response(await zip.generateAsync({ type: "arraybuffer" }), { headers: {
      "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${r.reference}.zip"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } });
  } catch { return reply({ error: "The evidence export could not be completed. No external report was sent." }, 503); }
}
