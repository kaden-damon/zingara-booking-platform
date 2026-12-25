export const scamReportDisclaimer = "This does not confirm a booking, guarantee admission, establish fraud or guarantee recovery of money. Contact your bank or payment provider promptly, and consider reporting suspected criminal activity to the police.";
export const scamAcknowledgement = `Your report has been received. ${scamReportDisclaimer}`;
export const scamPrivacyNotice = "We use the details and evidence you provide to investigate suspected scams and contact you. Access is restricted to authorised staff. Relevant evidence may be shared with providers or authorities only after authorised review. Do not include passwords, OTPs, card details or banking login information.";
export const scamRetentionProposal = "Proposed: retain reports and evidence for 12 months after case closure, unless an authorised legal hold applies. Subject to management and legal approval.";
export const scamStatuses = ["new", "reviewing", "awaiting-information", "closed"] as const;
export function isScamReportReviewed(report: { status: string; reviewed_at?: string | null }) {
  return Boolean(report.reviewed_at) || report.status === "closed";
}
export type ScamStatus = typeof scamStatuses[number];
export type ScamReportInput = {
  contactEmail: string; contactName: string; description: string;
  website: string; reportedPhone: string; reportedEmail: string;
  paymentMethod: string; amountPaid: string; acknowledged: boolean;
};
function text(value: unknown, limit: number, required = false) {
  if (typeof value !== "string" || value.length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new Error("Please check the information entered.");
  const result = value.trim();
  if (required && !result) throw new Error("Please complete the required fields.");
  return result;
}
function email(value: unknown, required = false) {
  const result = text(value, 254, required).toLowerCase();
  if (result && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) throw new Error("Enter a valid email address.");
  return result;
}
export function parseScamReport(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Please check the report.");
  const v = value as Record<string, unknown>;
  if (v.acknowledged !== true) throw new Error("Please acknowledge the reporting notice.");
  const website = text(v.website ?? "", 1000);
  let websiteHost = "";
  if (website) {
    let url: URL;
    try { url = new URL(website); } catch { throw new Error("Enter a complete website address starting with https:// or http://."); }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Enter a website address without login details.");
    websiteHost = url.hostname.toLowerCase().replace(/^www\./, "");
  }
  const amount = text(v.amountPaid ?? "", 14);
  if (amount && !/^\d{1,10}(\.\d{1,2})?$/.test(amount)) throw new Error("Enter an amount with no more than two decimal places.");
  const reportedPhone = text(v.reportedPhone ?? "", 50);
  const phoneKey = reportedPhone.replace(/[^0-9]/g, "");
  if (reportedPhone && (phoneKey.length < 7 || phoneKey.length > 15)) throw new Error("Check the reported telephone number.");
  return {
    contactEmail: email(v.contactEmail, true), contactName: text(v.contactName ?? "", 120),
    description: text(v.description, 3000, true), website, websiteHost,
    reportedPhone, phoneKey: phoneKey.replace(/^00/, ""), reportedEmail: email(v.reportedEmail ?? ""),
    amountPaid: amount || null, paymentMethod: text(v.paymentMethod ?? "", 80),
  };
}
