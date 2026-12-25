import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { bookingVerificationBadges, projectBookingVerification, verificationPresentation } from "./bookingVerification";
import { verificationCodeHtml, verificationCodeMessage } from "./verificationEmailContent";
import { createBrandedCustomerEmail } from "./email/customerEmail";
import { sanitizeEmailHtml } from "./email/html";
import { scamAcknowledgement, scamReportDisclaimer, scamPrivacyNotice } from "./scamReports";

const booking = { booking_status: "confirmed", payment_status: "fully_paid", total_amount: 3000, amount_paid: 3000, balance_outstanding: 0, archived_at: null };
const project = (changes = {}, used = false) => projectBookingVerification({ booking: { ...booking, ...changes }, tickets: [{ ticket_status: "valid", used }], performanceDate: "2027-01-10", now: new Date("2026-12-25T10:00:00Z") });
test("concise result headings preserve authenticity, admission and saved amounts", () => {
  for (const [result, cancelled, heading] of [
    [project(), false, "Booking Verified"],
    [project({ payment_status: "deposit_paid", amount_paid: 1100, balance_outstanding: 1900 }), false, "Booking Verified"],
    [project({ payment_status: "comp_vip", total_amount: 0, amount_paid: 0 }), false, "Booking Verified"],
    [project({ booking_status: "cancelled" }), true, "Ticket Cancelled"],
    [project({}, true), false, "Ticket Already Used"],
    [project({ archived_at: "2026-12-25" }), false, "Unable to Verify"],
    [project({ payment_status: "refunded" }), false, "Unable to Verify"],
  ] as const) {
    const before = JSON.stringify(result);
    assert.equal(verificationPresentation(result, bookingVerificationBadges(result, true, cancelled)).heading, heading);
    assert.equal(JSON.stringify(result), before);
  }
  const deposit = project({ payment_status: "deposit_paid", amount_paid: 1100, balance_outstanding: 1900 });
  assert.equal(deposit.admission, "box-office");
  assert.match(verificationPresentation(deposit, []).guidance, /booking agreement.*admission/);
});
test("public steps use the approved short controls and one scenario heading", () => {
  const ui = readFileSync(new URL("../app/verify/VerificationExperience.tsx", import.meta.url), "utf8");
  for (const label of ["Enter Verification Code", "Verify Your Booking", "Report Received", ">Paid<", ">Balance Due<", ">Back<"]) assert.ok(ui.includes(label), label);
  assert.match(ui, /challenge \? "Verify" : "Send code"/);
  assert.equal((ui.match(/<h1\b/g) ?? []).length, 1);
  assert.doesNotMatch(ui, /Recorded payments|>Outstanding<|Use different details|Back to verification|Start again/);
  assert.match(ui, /badge\.label !== presentation\?\.heading/);
  assert.match(ui, /if \(action === "verify"\) setResult\(null\)/);
  assert.match(ui, /if \(verified\) await requestJson\(endpoint, \{ action: "clear" \}, preview\)/);
  assert.match(ui, /setPreviewCode\(""\); setTicket\(""\); setMessage\(""\)/);
});
test("collapsible scam details preserve the complete privacy and acknowledgement notices", () => {
  const ui = readFileSync(new URL("../app/verify/VerificationExperience.tsx", import.meta.url), "utf8");
  assert.match(ui, /<details><summary>Privacy and safety<\/summary><p[^>]*>\{scamPrivacyNotice\}/);
  assert.match(ui, /type="checkbox" required name="acknowledged"/);
  assert.match(ui, /I understand that a report does not verify a booking, guarantee admission or establish fraud\./);
  assert.match(scamPrivacyNotice, /restricted to authorised staff/);
  assert.match(scamPrivacyNotice, /only after authorised review/);
  assert.equal(scamAcknowledgement, `Your report has been received. ${scamReportDisclaimer}`);
  assert.match(scamReportDisclaimer, /guarantee recovery.*Contact your bank.*police/);
});
test("PIN HTML accepts only six digits and uses the measured Reviews gold", () => {
  for (const invalid of ["", "12345", "1234567", "<script>", "12345x", "123456\n"]) assert.throws(() => verificationCodeHtml(invalid));
  const html = verificationCodeHtml("123456");
  assert.match(html, /data-verification-pin="true"[^>]*color:#ffd230[^>]*font-size:38px[^>]*>123456<\/div>/);
  assert.match(html, /text-align:center/);
  assert.match(html, /Expires 10 minutes after it was requested\. Do not share this code\./);
  assert.equal(sanitizeEmailHtml(html), html);
});
test("actual verification email renderer retains seal, heading, plain text and legal footer", async () => {
  const message = verificationCodeMessage("123456");
  const email = await createBrandedCustomerEmail({ message, html: verificationCodeHtml("123456"), heading: "Your Verification Code", includeAgePolicy: false, includeSecurityNotice: false, includePrimaryCta: false });
  assert.equal(email.message, message);
  assert.match(email.html, /data-zingara-customer-email="true"/);
  assert.match(email.html, /cid:zingara-brand-seal@book.zingara.co.za/);
  assert.ok(email.attachments.some(a => a.cid === "zingara-brand-seal@book.zingara.co.za" && a.content.length > 0));
  assert.equal((email.html.match(/Your Verification Code/g) ?? []).length, 1);
  for (const route of ["terms-and-conditions", "booking-terms", "booking-and-cancellation-policy", "privacy-policy"]) assert.ok(email.html.includes(`/royal-decrees/${route}`));
  assert.match(email.message, /code is 123456\. It expires in 10 minutes/);
});
test("PIN expiry and actual send/preview share the installed ten-minute ownership contract", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261225080000_booking_verification_and_scam_reports.sql", import.meta.url), "utf8");
  assert.match(sql, /expires_at timestamptz not null default now\(\) \+ interval '10 minutes'/);
  const handler = readFileSync(new URL("./bookingVerificationHandler.ts", import.meta.url), "utf8");
  const preview = readFileSync(new URL("../app/api/admin/verification-module/route.ts", import.meta.url), "utf8");
  assert.match(handler, /preview \? null : await createBrandedCustomerEmail\(\{ message: verificationCodeMessage\(code\), html: verificationCodeHtml\(code\)/);
  assert.match(preview, /html: verificationCodeHtml\("123456"\)/);
  assert.match(handler, /preview \? \{ ok: true \} : await sendZingaraEmail/);
  assert.match(handler, /subject: "Your Zingara verification code", cc: null/);
});
