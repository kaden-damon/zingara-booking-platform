import { getServiceClient, getRolePermissions, requireActiveStaff } from "@/lib/supabase/serverAdmin";
import { hasBookingOperationalAuthority } from "@/lib/bookingOperationalAuthority";
import { normalizeStaffVenueScope } from "@/lib/staffLocations";
import { checkRateLimit, rateLimitResponse } from "@/lib/rateLimit";
import { emailBookingFinancialDocument, getBookingFinancialDocument, loadBookingDocumentContext, bookingDocumentDefaults, renderCustomerFinancialDocument } from "@/lib/bookingFinancialDocumentServer";
import { readBookingDocumentToken, documentCustomerFingerprint } from "@/lib/bookingDocumentAccess";
import type { DocumentBilling } from "@/lib/bookingFinancialDocument";
import { recordAuditEvent } from "@/lib/supabase/serverAudit";
import { bookingFinancialDocumentsEnabled, bookingFinancialDocumentsUnavailable } from "@/lib/bookingFinancialDocumentFeature";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function POST(request: Request) {
  if (!bookingFinancialDocumentsEnabled) return Response.json({ code: "BOOKING_FINANCIAL_DOCUMENTS_DISABLED", error: bookingFinancialDocumentsUnavailable }, { status: 503, headers });
  const client = getServiceClient();
  if (!client) return Response.json({ error: "Documents are temporarily unavailable." }, { status: 503, headers });
  try {
    if (Number(request.headers.get("content-length") ?? 0) > 12000) return Response.json({ error: "The request is too large." }, { status: 413, headers });
    const body = await request.json() as { token?: string; bookingReference?: string; action?: string; kind?: string; billing?: Partial<DocumentBilling>; requestId?: string };
    const limit = await checkRateLimit(request, { scope: "booking_financial_documents", limit: 30, windowSeconds: 300 }, [], client);
    if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);
    let context;
    let staffAuth: Awaited<ReturnType<typeof requireActiveStaff>> | null = null;
    let canEmail = false;
    if (body.token) {
      const access = readBookingDocumentToken(body.token);
      if (!access) return Response.json({ error: "This secure link has expired. Use Find My Booking to retrieve your documents." }, { status: 403, headers });
      context = await loadBookingDocumentContext(client, { reference: access.reference });
      if (documentCustomerFingerprint(context.billing.email) !== access.customerFingerprint) return Response.json({ error: "This document link is no longer valid." }, { status: 403, headers });
    } else {
      const auth = await requireActiveStaff(request);
      if (auth.error) return auth.error;
      staffAuth = auth;
      const role = Array.isArray(auth.staffProfile.roles) ? auth.staffProfile.roles[0] : auth.staffProfile.roles;
      const permissions = getRolePermissions(role);
      if (!permissions.includes("bookings:manage") && !permissions.includes("bookings:reconcile")) return Response.json({ error: "Booking access is required." }, { status: 403, headers });
      if (!body.bookingReference || body.bookingReference.length > 100) return Response.json({ error: "Choose a booking." }, { status: 400, headers });
      context = await loadBookingDocumentContext(client, { reference: body.bookingReference });
      const scope = normalizeStaffVenueScope(auth.staffProfile.venue_scope);
      if (!hasBookingOperationalAuthority(auth.staffProfile) && !scope.includes("all") && !scope.includes(context.show.venue)) return Response.json({ error: "This venue is outside your access." }, { status: 403, headers });
      canEmail = permissions.includes("communications:manage");
    }
    if (body.action === "context") return Response.json({ ...await bookingDocumentDefaults(client, context), totalCents: Math.round(Number(context.booking.total_amount) * 100), canEmail }, { headers });
    if (body.kind !== "invoice" && body.kind !== "receipt") return Response.json({ error: "Choose Invoice or Receipt." }, { status: 400, headers });
    if (body.action !== "download" && body.action !== "email") return Response.json({ error: "Choose a document action." }, { status: 400, headers });
    if (body.action === "email" && (!canEmail || !/^[0-9a-f-]{36}$/i.test(body.requestId ?? ""))) return Response.json({ error: "Authorised communication access is required." }, { status: 403, headers });
    const snapshot = await getBookingFinancialDocument(client, context, body.kind, body.billing);
    if (body.action === "email") {
      await emailBookingFinancialDocument(client, context, snapshot, body.requestId!);
      await recordAuditEvent(client, staffAuth?.staffProfile, staffAuth?.user, { action: `booking.${body.kind}.emailed`,
        entityType: "booking", entityId: context.booking.id, entityReference: context.booking.booking_reference,
        entityLocation: context.show.venue, outcome: "success", sourceArea: "booking-documents", request,
        afterValues: { documentReference: snapshot.reference, totalCents: snapshot.totalCents } });
      return Response.json({ sent: true }, { headers });
    }
    await recordAuditEvent(client, staffAuth?.staffProfile, staffAuth?.user, { action: `booking.${body.kind}.downloaded`,
      entityType: "booking", entityId: context.booking.id, entityReference: context.booking.booking_reference,
      entityLocation: context.show.venue, outcome: "success", sourceArea: "booking-documents", request,
      afterValues: { documentReference: snapshot.reference, totalCents: snapshot.totalCents } });
    return Response.json({ filename: `${snapshot.reference}.pdf`, pdf: Buffer.from(await renderCustomerFinancialDocument(snapshot)).toString("base64") }, { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The document could not be prepared.";
    const safe = /billing|recipient|invoice|document|payment|refund|booking|email|Accounts|Communications/i.test(message) && !/[{}]/.test(message);
    return Response.json({ error: safe ? message : "The document could not be prepared. Please try again." }, { status: 409, headers });
  }
}
