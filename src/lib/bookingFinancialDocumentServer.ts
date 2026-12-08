import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bookingDocumentLines, documentCents, validateDocumentBilling, verifiedDocumentPayments, type DocumentBilling, type DocumentPayment, type FinancialDocumentSnapshot } from "./bookingFinancialDocument";
import { calculateXeroDocumentTotals, type XeroDocumentLineInput, type XeroLineAmountType } from "./xero/documentMath";
import { createBookingFinancialDocumentPdf } from "./bookingFinancialDocumentPdf";
import { createBrandedCustomerEmail } from "./email/customerEmail";
import { sendOperationalCustomerEmail } from "./email/smtp";
import { createBookingDocumentToken } from "./bookingDocumentAccess";
import { requireBookingFinancialDocumentsEnabled } from "./bookingFinancialDocumentFeature";

let emblemPromise: Promise<{ base64: string; width: number; height: number }> | undefined;
export async function renderCustomerFinancialDocument(snapshot: FinancialDocumentSnapshot) {
  requireBookingFinancialDocumentsEnabled();
  emblemPromise ??= (async () => {
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const image = await loadImage(`${process.cwd()}/public/brand/wax-seal.png`);
    const canvas = createCanvas(160, 160), drawing = canvas.getContext("2d");
    drawing.fillStyle = "white"; drawing.fillRect(0, 0, 160, 160); drawing.drawImage(image, 0, 0, 160, 160);
    return { base64: canvas.toBuffer("image/jpeg").toString("base64"), width: 160, height: 160 };
  })();
  return createBookingFinancialDocumentPdf(snapshot, await emblemPromise);
}

export async function loadBookingDocumentContext(client: SupabaseClient, lookup: { id: string } | { reference: string }) {
  requireBookingFinancialDocumentsEnabled();
  let query = client.from("bookings").select("id,customer_id,booking_reference,show_id,booking_source,booking_origin,corporate_request_id,guest_count,booking_status,payment_status,subtotal_amount,addons_total,discount_amount,service_fee,total_amount,amount_paid,balance_outstanding,notes,updated_at,archived_at");
  query = "id" in lookup ? query.eq("id", lookup.id) : query.eq("booking_reference", lookup.reference);
  const { data: booking, error } = await query.maybeSingle();
  if (error) throw error;
  if (!booking) throw new Error("The booking could not be verified.");
  const [showResult, customerResult] = await Promise.all([
    client.from("shows").select("venue,date,time").eq("id", booking.show_id).single(),
    client.from("customers").select("first_name,surname,email").eq("id", booking.customer_id).single(),
  ]);
  if (showResult.error || customerResult.error || !showResult.data || !customerResult.data) throw new Error("The booking details could not be verified.");
  let purchaser: { name?: string; email?: string } = {};
  if (booking.notes?.startsWith("__zingara_booking_meta__:")) {
    try { purchaser = JSON.parse(booking.notes.slice("__zingara_booking_meta__:".length)).customer ?? {}; } catch { /* Retain verified CRM fallback. */ }
  }
  const customer = customerResult.data;
  return { booking, show: showResult.data, billing: { name: purchaser.name || [customer.first_name, customer.surname].filter(Boolean).join(" "),
    email: purchaser.email || customer.email || "", address: "", vatNumber: "", vatRegistered: false } satisfies DocumentBilling };
}
export type BookingDocumentContext = Awaited<ReturnType<typeof loadBookingDocumentContext>>;

export async function bookingDocumentDefaults(client: SupabaseClient, context: BookingDocumentContext) {
  requireBookingFinancialDocumentsEnabled();
  const { data, error } = await client.from("customer_financial_documents").select("snapshot").eq("booking_id", context.booking.id).eq("kind", "invoice").maybeSingle();
  if (error) throw error;
  if (data) return { billing: (data.snapshot as FinancialDocumentSnapshot).billing, issued: true };
  const invoice = await existingInvoice(client, context);
  if (invoice?.xero_document_id && invoice.xero_document_number) return { billing: { ...context.billing, name: invoice.customer_name, email: invoice.customer_email || context.billing.email, address: invoice.billing_address || "" }, issued: true };
  return { billing: context.billing, issued: false };
}

async function existingInvoice(client: SupabaseClient, context: BookingDocumentContext) {
  const { booking } = context;
  const { data, error } = await client.from("xero_documents").select("id,local_reference,xero_document_number,xero_document_id,status,xero_status,customer_name,customer_email,billing_address,document_date,line_amount_type,lines,total_cents,guest_count,performance_date,performance_time")
    .eq("kind", "invoice")
    .or(`source_booking_id.eq.${booking.id},source_booking_reference.eq.${booking.booking_reference}${booking.corporate_request_id ? `,source_corporate_request_id.eq.${booking.corporate_request_id}` : ""}`)
    .not("status", "in", "(voided,superseded)").order("created_at", { ascending: false }).limit(2);
  if (error) throw error;
  const rows = (data ?? []).filter(row => !["VOIDED", "DELETED"].includes(row.xero_status?.toUpperCase() ?? ""));
  if (rows.length > 1) throw new Error("More than one accounting invoice is linked. Accounts must identify the issued invoice.");
  return rows[0] ?? null;
}

export async function getBookingFinancialDocument(client: SupabaseClient, context: BookingDocumentContext, kind: "invoice" | "receipt", input?: Partial<DocumentBilling>) {
  requireBookingFinancialDocumentsEnabled();
  const { booking, show } = context;
  const [{ data: paymentRows, error: paymentError }, { data: reversals, error: reversalError },
    { data: legacy, error: legacyError }, { data: refunds, error: refundError }, { data: manualEvidence, error: evidenceError }] = await Promise.all([
    client.from("payments").select("*").eq("booking_id", booking.id).order("id").limit(501),
    client.from("manual_payment_reversals").select("payment_id").eq("booking_id", booking.id),
    client.from("legacy_booking_payment_evidence").select("id,complimentary,source_payment_amount").eq("booking_id", booking.id).limit(2),
    client.from("payment_refunds").select("refund_amount,refund_status").eq("booking_id", booking.id).in("refund_status", ["accepted", "reconciliation_required"]).order("id"),
    client.from("manual_eft_payment_evidence").select("payment_id,received_on,bank_reference").eq("booking_id", booking.id),
  ]);
  if (paymentError || reversalError || legacyError || refundError || evidenceError) throw new Error("The payment evidence could not be loaded. Please try again.");
  if ((paymentRows?.length ?? 0) > 500) throw new Error("This booking has an extensive payment history. Accounts must prepare its complete document.");
  if (refunds?.some(row => row.refund_status === "reconciliation_required")) throw new Error("A refund is still being reconciled. Please contact Accounts for an accurate document.");
  const payments = verifiedDocumentPayments(paymentRows as DocumentPayment[], (reversals ?? []).map(row => row.payment_id), Boolean(legacy?.length === 1 && !legacy[0].complimentary && Number(legacy[0].source_payment_amount) > 0), manualEvidence ?? []);
  const appliedReceipts = payments.reduce((sum, payment) => sum + payment.appliedCents, 0);
  if (kind === "receipt" && appliedReceipts > documentCents(booking.amount_paid)) throw new Error("The payment records need reconciliation before an accurate receipt can be downloaded.");
  const refundCents = (refunds ?? []).reduce((sum, row) => sum + documentCents(row.refund_amount), 0);
  if (kind === "receipt" && refundCents > payments.reduce((sum, payment) => sum + payment.grossCents, 0)) throw new Error("The refund and receipt records need reconciliation before this receipt can be downloaded.");
  const { data: savedInvoice, error: savedError } = await client.from("customer_financial_documents").select("snapshot,source_xero_document_id")
    .eq("booking_id", booking.id).eq("kind", "invoice").maybeSingle();
  if (savedError) throw savedError;
  if (kind === "invoice" && savedInvoice) {
    if (savedInvoice.source_xero_document_id) {
      const { data: source, error: sourceError } = await client.from("xero_documents").select("status,xero_status,total_cents").eq("id", savedInvoice.source_xero_document_id).single();
      if (sourceError || !source || ["voided", "superseded"].includes(source.status) || ["VOIDED", "DELETED"].includes(source.xero_status?.toUpperCase() ?? "")) throw new Error("The original invoice is no longer current. Please contact Accounts for the replacement document.");
      if (Number(source.total_cents) !== Number(savedInvoice.snapshot.totalCents)) throw new Error("The original accounting invoice has changed. Accounts must verify the revised document.");
    }
    // Issued identity, recipient and tax lines never change on subsequent downloads.
    return { ...(savedInvoice.snapshot as FinancialDocumentSnapshot),
      bookingValueCents: documentCents(booking.total_amount), bookingPaidCents: documentCents(booking.amount_paid),
      outstandingCents: documentCents(booking.balance_outstanding), payments, refundCents };
  }
  if (kind === "receipt" && !payments.length) throw new Error("No verified payment receipt is available for this booking yet.");
  const invoice = kind === "invoice" ? await existingInvoice(client, context) : null;
  if (invoice && (!invoice.xero_document_id || !invoice.xero_document_number)) throw new Error("An invoice is already being prepared by Accounts. Please use the existing invoice once issued.");
  const billing = kind === "invoice" ? validateDocumentBilling(invoice ? {
    name: invoice.customer_name, email: invoice.customer_email ?? context.billing.email,
    address: invoice.billing_address ?? "", vatNumber: "", vatRegistered: false,
  } : { ...context.billing, ...input }, invoice ? Number(invoice.total_cents) : documentCents(booking.total_amount)) : (savedInvoice?.snapshot.billing as DocumentBilling | undefined) ?? context.billing;
  let totals;
  if (invoice) {
    totals = calculateXeroDocumentTotals(invoice.lines as XeroDocumentLineInput[], invoice.line_amount_type as XeroLineAmountType);
    if (totals.totalCents !== Number(invoice.total_cents)) throw new Error("The existing invoice totals could not be verified.");
  } else if (kind === "invoice") totals = bookingDocumentLines(booking);
  else {
    try { totals = bookingDocumentLines(booking); }
    catch { totals = { lines: [], subtotalCents: 0, taxCents: 0, totalCents: documentCents(booking.total_amount) }; }
  }
  const snapshot: FinancialDocumentSnapshot = {
    kind, reference: "", issuedAt: invoice?.document_date ?? new Date().toISOString(), bookingReference: booking.booking_reference,
    venue: show.venue, performanceDate: invoice?.performance_date ?? show.date, performanceTime: invoice?.performance_time ?? show.time, guests: invoice?.guest_count ?? booking.guest_count,
    billing, ...totals, bookingValueCents: documentCents(booking.total_amount),
    bookingPaidCents: documentCents(booking.amount_paid), outstandingCents: documentCents(booking.balance_outstanding),
    payments, refundCents, invoiceReference: savedInvoice?.snapshot.reference,
    existingInvoice: Boolean(invoice),
  };
  const key = kind === "invoice" ? "invoice" : createHash("sha256").update(JSON.stringify({ payments, refundCents, bookingValue: snapshot.bookingValueCents, paid: snapshot.bookingPaidCents, outstanding: snapshot.outstandingCents })).digest("hex");
  const { data, error: issueError } = await client.rpc("issue_customer_financial_document", {
    p_booking_id: booking.id, p_kind: kind, p_key: key, p_snapshot: snapshot,
    p_expected_updated_at: booking.updated_at, p_expected_payments: paymentRows,
    p_expected_refunds: refunds,
    p_source_xero_id: invoice?.id ?? null,
  });
  if (issueError) throw new Error("The booking or document changed. Refresh and try again; no duplicate document was issued.");
  const issued = Array.isArray(data) ? data[0] : data;
  if (!issued?.snapshot) throw new Error("The issued document could not be retrieved. Please try the download again.");
  return issued.snapshot as FinancialDocumentSnapshot;
}

export async function emailBookingFinancialDocument(client: SupabaseClient, context: BookingDocumentContext, snapshot: FinancialDocumentSnapshot, requestId: string) {
  requireBookingFinancialDocumentsEnabled();
  const recipient = context.billing.email;
  if (!recipient) throw new Error("The booking has no verified customer email address.");
  const subject = `Zingara ${snapshot.kind} - ${snapshot.reference}`;
  const url = `/documents?token=${encodeURIComponent(createBookingDocumentToken(context.booking.booking_reference, context.billing.email))}&kind=${snapshot.kind}`;
  const branded = await createBrandedCustomerEmail({ subject, heading: snapshot.kind === "invoice" ? "Your invoice" : "Your receipt",
    message: `Your ${snapshot.kind} for booking ${context.booking.booking_reference} is attached.\nRetrieve your documents later: https://book.zingara.co.za${url}`,
    ctaLabel: snapshot.kind === "invoice" ? "Download Invoice" : "Download Receipt", ctaUrl: url, includeAgePolicy: false });
  const { error: claimError } = await client.from("communications").insert({ id: requestId, booking_id: context.booking.id,
    customer_id: context.booking.customer_id, show_id: context.booking.show_id, type: "custom_message", channel: "email",
    subject, message: branded.message, status: "sending", sent_at: null });
  if (claimError) throw new Error("This email request has already been recorded. Check Communications before retrying.");
  const result = await sendOperationalCustomerEmail({ ...branded, customerId: context.booking.customer_id, kind: "booking_update", subject, to: recipient,
    attachments: [...branded.attachments, { cid: `${snapshot.reference}@book.zingara.co.za`, content: Buffer.from(await renderCustomerFinancialDocument(snapshot)), contentType: "application/pdf", contentDisposition: "attachment", filename: `${snapshot.reference}.pdf` }] });
  const { error: logError } = await client.from("communications").update({ status: result.ok ? "sent" : result.suppressed ? "suppressed" : "failed", sent_at: result.ok ? new Date().toISOString() : null }).eq("id", requestId);
  if (logError) throw new Error("The email outcome could not be logged. Check Communications before retrying.");
  if (!result.ok) throw new Error(result.suppressed ? "Customer email preferences prevent this delivery." : "The email could not be sent. Check Communications before retrying.");
}
