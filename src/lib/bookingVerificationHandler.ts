import { randomInt, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { after } from "next/server";
import { getServiceClient } from "./supabase/serverAdmin";
import { sendZingaraEmail } from "./email/smtp";
import { createBrandedCustomerEmail } from "./email/customerEmail";
import { verificationCodeHtml, verificationCodeMessage } from "./verificationEmailContent";
import { normalizeTicketReference } from "./zingaraDemo";
import { bookingVerificationBadges, projectBookingVerification, unableToVerify } from "./bookingVerification";
import { loadVerificationRecord, loadVerificationContact } from "./bookingVerificationRecords";
import { enforceVerificationLimit, hashVerificationCode, hashVerificationToken, newVerificationToken,
  privateVerificationResponse as reply, readBoundedBody, sameOriginRequest, verificationCookie, verificationEnabled } from "./verificationSecurity";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const genericChallenge = "If those details match a booking, we have requested a code to its saved email address.";
export async function handleBookingVerification(request: Request, previewActor?: string) {
  const preview = Boolean(previewActor);
  if (!preview && !verificationEnabled()) return reply({ error: "Verification is not available yet. Please contact Box Office." }, 503);
  if (!sameOriginRequest(request)) return reply({ error: unableToVerify }, 403);
  const client = getServiceClient();
  if (!client) return reply({ error: "Verification is temporarily unavailable." }, 503);
  const correlationId = randomUUID();
  try {
    if (!preview) {
      const { data, error } = await client.from("verification_module_settings").select("public_enabled").eq("id", true).single();
      if (error || !data.public_enabled) return reply({ error: "Verification is not available yet. Please contact Box Office." }, 503);
    }
    const blocked = await enforceVerificationLimit(client, request, preview ? "booking_verification_preview" : "booking_verification_ip", preview ? 120 : 30, previewActor ? [previewActor] : []);
    if (blocked) return blocked;
    let body;
    try { body = JSON.parse(new TextDecoder().decode(await readBoundedBody(request, 4096))); }
    catch { return reply({ error: unableToVerify }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: unableToVerify }, 400);
    const cookie = preview ? `${verificationCookie}-preview` : verificationCookie;
    if (body.action === "clear") {
      (await cookies()).set(cookie, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: preview ? "/api/admin/verification-preview" : "/api/verify", maxAge: 0 });
      return reply({ cleared: true });
    }
    if (body.action === "request-code") {
      const id = typeof body.requestId === "string" && uuid.test(body.requestId) ? body.requestId : randomUUID();
      const reference = typeof body.reference === "string" ? body.reference.trim().toUpperCase() : "";
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const prepare = async () => {
        if (!/^[A-Z0-9-]{4,100}$/.test(reference) || email.length > 254 || !email.includes("@")) return;
        const { data: limit, error: le } = await client.rpc("check_platform_rate_limit", {
          p_identity: hashVerificationToken(`${preview ? previewActor : "live"}:${reference}`), p_limit: 3,
          p_scope: "booking_verification_reference", p_window_seconds: 300,
        });
        if (le || !(Array.isArray(limit) ? limit[0] : limit)?.allowed) return;
        const record = await loadVerificationContact(client, { reference }, preview);
        if (!record?.contact || record.contact !== email) return;
        const code = String(randomInt(0, 1000000)).padStart(6, "0");
        const { data: claimed, error: claimError } = await client.from("booking_verification_challenges").upsert({
          id, booking_id: preview ? null : record.id, preview_booking_id: preview ? record.id : null,
          reviewer_id: previewActor ?? null, contact_hash: hashVerificationToken(email), code_hash: hashVerificationCode(id, code),
        }, { onConflict: "id", ignoreDuplicates: true }).select("id");
        if (claimError) throw claimError;
        if (!claimed?.length) return;
        const branded = preview ? null : await createBrandedCustomerEmail({ message: verificationCodeMessage(code), html: verificationCodeHtml(code), heading: "Your Verification Code", includeAgePolicy: false, includeSecurityNotice: false, includePrimaryCta: false });
        const sent = preview ? { ok: true } : await sendZingaraEmail({ to: record.contact,
          subject: "Your Zingara verification code", cc: null,
          message: verificationCodeMessage(code), html: branded?.html, attachments: branded?.attachments,
        });
        const { error: de } = await client.from("booking_verification_challenges").update({ delivery_status: sent.ok ? "sent" : "failed" }).eq("id", id);
        if (de) throw de;
        return preview ? code : undefined;
      };
      // Never make the public response timing/status depend on a contact match or SMTP.
      if (!preview) after(async () => { try { await prepare(); } catch { console.error("[Zingara verification] Code preparation failed", { correlationId }); } });
      const previewCode = preview ? await prepare() : undefined;
      return reply({ challengeId: id, message: genericChallenge, ...(previewCode ? { previewCode } : {}) });
    }
    if (body.action === "confirm-code") {
      if (typeof body.challengeId !== "string" || !uuid.test(body.challengeId) || typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) return reply({ error: unableToVerify }, 400);
      const { data: challenge, error } = await client.from("booking_verification_challenges").select("booking_id,preview_booking_id,reviewer_id").eq("id", body.challengeId).maybeSingle();
      if (error) throw error;
      if (!challenge || challenge.reviewer_id !== (previewActor ?? null)) return reply({ error: unableToVerify }, 400);
      const id = preview ? challenge.preview_booking_id : challenge.booking_id;
      const record = id ? await loadVerificationContact(client, { id }, preview) : null;
      if (!record?.contact) return reply({ error: unableToVerify }, 400);
      const token = newVerificationToken();
      const { data: accepted, error: ve } = await client.rpc("consume_booking_verification_code", {
        p_id: body.challengeId, p_hash: hashVerificationCode(body.challengeId, body.code),
        p_contact: hashVerificationToken(record.contact), p_session_hash: hashVerificationToken(token),
      });
      if (ve) throw ve;
      if (accepted !== true) return reply({ error: unableToVerify }, 400);
      (await cookies()).set(cookie, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: preview ? "/api/admin/verification-preview" : "/api/verify", maxAge: 1800 });
      return reply({ verified: true });
    }
    if (body.action !== "verify") return reply({ error: unableToVerify }, 400);
    const token = (await cookies()).get(cookie)?.value ?? "";
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return reply({ error: unableToVerify }, 401);
    const { data: session, error: se } = await client.from("booking_verification_sessions").select("booking_id,preview_booking_id,reviewer_id,contact_hash").eq("token_hash", hashVerificationToken(token)).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (se) throw se;
    if (!session || session.reviewer_id !== (previewActor ?? null)) return reply({ error: unableToVerify }, 401);
    const record = await loadVerificationRecord(client, { id: preview ? session.preview_booking_id : session.booking_id }, preview);
    if (!record?.contact || hashVerificationToken(record.contact) !== session.contact_hash) return reply({ error: unableToVerify }, 401);
    const supplied = typeof body.ticket === "string" ? body.ticket.trim() : "";
    if (supplied.length > 500) return reply({ error: unableToVerify }, 400);
    const result = projectBookingVerification({ booking: record.booking, tickets: record.tickets,
      performanceDate: record.date, paymentReview: record.paymentReview,
      suppliedTicket: supplied ? record.tickets.find(t => normalizeTicketReference(t.ticket_code) === normalizeTicketReference(supplied)) ?? null : undefined });
    return reply({ ...result, badges: bookingVerificationBadges(result, record.paymentEvidenceVerified === true, record.booking.booking_status === "cancelled", Boolean(supplied)),
      ticketChecked: Boolean(supplied),
      complimentary: record.booking.payment_status === "comp_vip" && record.booking.total_amount === 0 && record.booking.balance_outstanding === 0,
      reference: record.reference, date: record.date, time: record.time, venue: record.venue });
  } catch { console.error("[Zingara verification] Request failed", { correlationId });
    return reply({ error: "Verification is temporarily unavailable. Please contact Box Office.", correlationId }, 503); }
}
