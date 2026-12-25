export function verificationCodeMessage(code: string) {
  if (!/^\d{6}$/.test(code)) throw new Error("INVALID_CODE_FORMAT");
  return `Your verification code is ${code}. It expires in 10 minutes.\n\nOnly enter it at https://book.zingara.co.za/verify. Do not share it with anyone. If you did not request it, ignore this email.`;
}
export function verificationCodeHtml(code: string) {
  verificationCodeMessage(code);
  return `<div style="text-align:center;font-family:Arial,Helvetica,sans-serif;">
    <p style="margin:0;color:#fffaf0;font-size:15px;line-height:1.5;">Enter this code to verify your booking.</p>
    <div data-verification-pin="true" style="margin:20px 0;color:#ffd230;font-size:38px;font-weight:600;line-height:1.2;letter-spacing:0;">${code}</div>
    <p style="margin:0 0 16px;color:#d4d4d8;font-size:14px;line-height:1.5;">Expires 10 minutes after it was requested. Do not share this code.</p>
    <p style="margin:0 0 16px;color:#a1a1aa;font-size:13px;line-height:1.5;">Only enter it at <a href="https://book.zingara.co.za/verify" style="color:#ffd230;">book.zingara.co.za/verify</a>.</p>
    <p style="margin:0;color:#a1a1aa;font-size:12px;line-height:1.5;">Did not request this? Ignore this email.</p>
  </div>`;
}
export function scamAlertContent(reference: string) {
  if (!/^SCAM-\d{6,}$/.test(reference)) throw new Error("INVALID_REPORT_REFERENCE");
  return { subject: `New scam report: ${reference}`,
    message: `A new suspected scam report has been received: ${reference}.\n\nReview it in the secure Zingara Admin workspace. A report is an allegation, not a finding of fraud.\n\nhttps://book.zingara.co.za/admin?section=fraud-reports` };
}
