import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { bookingFinancialDocumentsEnabled } from "./bookingFinancialDocumentFeature.ts";

function signature(payload: string) {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Secure document access is unavailable.");
  return createHmac("sha256", secret).update(`zingara-booking-financial-document-v1:${payload}`).digest("base64url");
}
export const documentCustomerFingerprint = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
export function createBookingDocumentToken(reference: string, email: string, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify([reference, documentCustomerFingerprint(email), Math.floor(now / 1000) + 30 * 86400])).toString("base64url");
  return `${payload}.${signature(payload)}`;
}
export function readBookingDocumentToken(token: string, now = Date.now()): { reference: string; customerFingerprint: string } | null {
  if (token.length > 600) return null;
  const [payload, supplied, extra] = token.split(".");
  if (!payload || !supplied || extra) return null;
  const expected = Buffer.from(signature(payload)), actual = Buffer.from(supplied);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const [reference, customerFingerprint, expiry] = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (typeof reference !== "string" || !/^[A-Za-z0-9-]{1,100}$/.test(reference) || !/^[a-f0-9]{64}$/.test(customerFingerprint) || !Number.isSafeInteger(expiry) || expiry <= now / 1000) return null;
    return { reference, customerFingerprint };
  } catch { return null; }
}
export function bookingDocumentEmailActions(reference: string, email: string) {
  // Document access must never make a booking confirmation fail during setup.
  if (!bookingFinancialDocumentsEnabled || !reference || !email || !process.env.SUPABASE_SERVICE_ROLE_KEY) return [];
  const token = createBookingDocumentToken(reference, email);
  return (["invoice", "receipt"] as const).map(kind => ({ label: kind === "invoice" ? "Download Invoice" : "Download Receipt", url: `/documents?token=${encodeURIComponent(token)}&kind=${kind}`, variant: "secondary" as const }));
}
