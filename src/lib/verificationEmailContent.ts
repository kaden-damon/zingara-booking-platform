export function verificationCodeMessage(code: string) {
  if (!/^\d{6}$/.test(code)) throw new Error("INVALID_CODE_FORMAT");
  return `Your verification code is ${code}. It expires in 10 minutes.\n\nOnly enter it at https://book.zingara.co.za/verify. Do not share it with anyone. If you did not request it, ignore this email.`;
}
export function scamAlertContent(reference: string) {
  if (!/^SCAM-[A-F0-9]{32}$/.test(reference)) throw new Error("INVALID_REPORT_REFERENCE");
  return { subject: `New scam report: ${reference}`,
    message: `A new suspected scam report has been received: ${reference}.\n\nReview it in the secure Zingara Admin workspace. A report is an allegation, not a finding of fraud.\n\nhttps://book.zingara.co.za/admin?section=fraud-reports` };
}
