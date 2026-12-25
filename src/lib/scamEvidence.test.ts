import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { prepareScamEvidence, scamEvidenceMaxBytes } from "./scamEvidence";
import { scamAlertContent, verificationCodeMessage } from "./verificationEmailContent";
test("evidence is bounded and re-encoded without active content or original names in paths", async () => {
  const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: "gold" } }).png().toBuffer();
  const result = await prepareScamEvidence(png, "../../fake<script>.png", "image/png");
  assert.equal((await sharp(result.preview).metadata()).format,"png"); assert.match(result.sha256,/^[0-9a-f]{64}$/);
  assert.ok(!result.filename.includes("/") && !result.filename.includes("<"));
  for (const [bytes,type] of [[Buffer.from("<svg onload='alert(1)'/>"),"image/png"],[Buffer.from("%PDF-1.7"),"application/pdf"],[Buffer.from([0xff,0xd8,0xff]),"image/jpeg"],[png,"image/jpeg"],[Buffer.alloc(scamEvidenceMaxBytes+1),"image/png"]] as const)
    await assert.rejects(prepareScamEvidence(bytes,"evidence",type));
});
test("notification content cannot receive evidence, contact claims or HTML", () => {
  const alert=scamAlertContent("SCAM-000001");
  assert.match(alert.message,/allegation, not a finding of fraud/);
  assert.doesNotMatch(alert.message,/amount|phone|receipt|screenshot/i);
  assert.throws(()=>scamAlertContent("<script>"));assert.throws(()=>verificationCodeMessage("<script>"));
  assert.match(verificationCodeMessage("123456"),/Only enter it at https:\/\/book.zingara.co.za\/verify/);
});
test("case references and operational controls keep the approved plain-language presentation", () => {
  const ui = readFileSync(new URL("../app/admin/FraudReportsWorkspace.tsx", import.meta.url), "utf8");
  for (const label of ["Amount reported", "Website", "Download report", "Save Changes", "History", "Advanced Options", "Keep this report and evidence"]) assert.ok(ui.includes(label), label);
  assert.doesNotMatch(ui, /Claimed paid|Reported URL|Not supplied|Export case|Save case|Activity history/);
  assert.match(ui, /font-sans[^"]*tabular-nums/);
  assert.match(ui, /<details[^>]*><summary[^>]*>Advanced Options/);
  assert.doesNotMatch(ui, /<details[^>]*open[^>]*><summary[^>]*>Advanced Options/);
  assert.match(ui, /legalHold: hold/);
  assert.match(scamAlertContent("SCAM-1000000").subject, /SCAM-1000000/);
});
test("Scam Reports reuses Reviews controls and keeps evidence and advanced actions private", () => {
  const root = new URL("../app/admin/", import.meta.url);
  const ui = readFileSync(new URL("FraudReportsWorkspace.tsx", root), "utf8");
  const reviews = readFileSync(new URL("ReviewsAdminWorkspace.tsx", root), "utf8");
  for (const source of [ui,reviews]) assert.match(source, /import \{ ActionIcon, FilterSelect, pageButtonClass \} from ".\/ReviewWorkspaceControls"/);
  assert.match(ui, />Scam Reports<\/h1>/);
  assert.match(ui, /isScamReportReviewed/);
  assert.match(ui, /\{selectedId && <div/);
  assert.match(ui, /Mark as Reviewed/);
  assert.doesNotMatch(ui, /nextStatus|Download image/);
  assert.match(ui, /URL.revokeObjectURL/);
  assert.match(ui, /Authorization:.*Bearer/);
  assert.match(ui, /Submitted evidence/);
  assert.match(ui, /text-amber-300/);
  assert.ok(ui.indexOf(">Advanced Options<") < ui.indexOf(">Download report<"));
  assert.match(ui, /getReviewPageCount/);
});
