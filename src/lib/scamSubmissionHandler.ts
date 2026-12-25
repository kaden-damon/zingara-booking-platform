import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { sendScamReportAlert } from "./scamReportNotification";
import { getServiceClient } from "./supabase/serverAdmin";
import { parseScamReport, scamAcknowledgement } from "./scamReports";
import { scamEvidenceBucket, scamEvidenceMaxBytes, prepareScamEvidence } from "./scamEvidence";
import { enforceVerificationLimit, hashVerificationCode, hashVerificationToken, privateVerificationResponse as reply,
  readBoundedBody, sameOriginRequest, verificationEnabled } from "./verificationSecurity";

export async function handleScamSubmission(request: Request, previewActor?: string) {
  if (!sameOriginRequest(request)) return reply({ error: "Please return to the official reporting form." }, 403);
  if (!previewActor && !verificationEnabled()) return reply({ error: "Reporting is not available yet. Please contact Box Office." }, 503);
  const client = getServiceClient();
  if (!client) return reply({ error: "Reporting is temporarily unavailable." }, 503);
  const correlationId = randomUUID();
  try {
    if (!previewActor) {
      const { data, error } = await client.from("verification_module_settings").select("public_enabled").eq("id", true).single();
      if (error || !data.public_enabled) return reply({ error: "Reporting is not available yet." }, 503);
    }
    const blocked = await enforceVerificationLimit(client, request, "scam_report_submission", 12);
    if (blocked) return blocked;
    if (new URL(request.url).searchParams.get("upload") === "true") {
      const reportId = request.headers.get("x-report-id") ?? "";
      const token = request.headers.get("x-upload-token") ?? "";
      if (!/^[0-9a-f-]{36}$/i.test(reportId) || !/^[0-9a-f]{64}$/.test(token)) return reply({ error: "Please submit the report before adding evidence." }, 400);
      const { data: report, error: re } = await client.from("scam_reports").select("id,dataset,preview_actor").eq("id", reportId)
        .eq("upload_token_hash", hashVerificationToken(token)).gt("upload_expires_at", new Date().toISOString()).maybeSingle();
      if (re) throw re;
      if (!report || report.dataset !== (previewActor ? "preview" : "live") || report.preview_actor !== (previewActor ?? null)) return reply({ error: "Evidence access could not be verified." }, 403);
      let bytes: Uint8Array; let prepared;
      try {
        bytes = await readBoundedBody(request, scamEvidenceMaxBytes);
        prepared = await prepareScamEvidence(bytes, decodeURIComponent(request.headers.get("x-file-name") ?? "evidence"), request.headers.get("content-type") ?? "");
      } catch { return reply({ error: "Choose a single JPEG, PNG or WebP image smaller than 4 MB, up to 6000 pixels per side." }, 400); }
      const { data: e, error } = await client.rpc("reserve_scam_evidence", { p_report: reportId, p_token: hashVerificationToken(token),
        p_id: randomUUID(), p_name: prepared.filename, p_type: prepared.type, p_size: bytes.length, p_sha: prepared.sha256 });
      if (error) return reply({ error: "Evidence could not be added. The upload window may have expired or the five-image limit was reached." }, 409);
      if (e.status === "ready") return reply({ saved: true });
      // Deterministic per-evidence paths make an interrupted upload safely retryable.
      const source = await client.storage.from(scamEvidenceBucket).upload(e.storage_path, bytes, { contentType: "application/octet-stream", upsert: true });
      const preview = await client.storage.from(scamEvidenceBucket).upload(e.preview_path, prepared.preview, { contentType: "image/png", upsert: true });
      if (source.error || preview.error) throw new Error("EVIDENCE_STORAGE_FAILED");
      const { error: savedError } = await client.from("scam_report_evidence").update({ status: "ready" }).eq("id", e.id);
      if (savedError) throw savedError;
      return reply({ saved: true });
    }
    let body; let input;
    try {
      body = JSON.parse(new TextDecoder().decode(await readBoundedBody(request, 32_000)));
      input = parseScamReport(body);
      if (typeof body.submissionKey !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.submissionKey)) throw new Error("Please reload the form and try again.");
    } catch (error) { return reply({ error: error instanceof SyntaxError ? "Please check the report." : error instanceof Error ? error.message : "Please check the report." }, 400); }
    const uploadToken = hashVerificationCode(body.submissionKey, "scam-evidence");
    const { data, error } = await client.rpc("submit_scam_report", { p_key: body.submissionKey,
      p_fingerprint: hashVerificationToken(JSON.stringify(input)), p_upload_hash: hashVerificationToken(uploadToken),
      p_dataset: previewActor ? "preview" : "live", p_actor: previewActor ?? null, p_input: input });
    if (error) return reply({ error: "This report could not be saved. Keep your details and try again with the same form." }, 503);
    if (!previewActor) after(async () => { try { await sendScamReportAlert(client, data.id); }
      catch { console.error("[Zingara scam alert] Delivery requires review", { correlationId }); } });
    return reply({ ...data, uploadToken, message: scamAcknowledgement });
  } catch { console.error("[Zingara scam report] Request failed", { correlationId });
    return reply({ error: "Reporting is temporarily unavailable. Your existing report is not changed. Please try again.", correlationId }, 503); }
}
