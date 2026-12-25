import type { SupabaseClient } from "@supabase/supabase-js";
import { savedVerificationAmount, type VerificationBooking } from "./bookingVerification";
import { documentCents, verifiedDocumentPayments, type DocumentPayment } from "./bookingFinancialDocument";

export type VerificationRecord = {
  id: string; reference: string; contact: string;
  booking: VerificationBooking; date: string; time: string; venue: string;
  tickets: Array<{ id: string; ticket_code: string; ticket_status: string; used: boolean }>;
  paymentReview: boolean;
  paymentEvidenceVerified?: boolean;
};
const relationRows = <T,>(value: T | T[] | null | undefined): T[] => value == null ? [] : Array.isArray(value) ? value : [value];
export function verificationReceiptsMatch(paid: number, rows: Array<DocumentPayment & {
  manualEvidence?: { payment_id: string; received_on: string; bank_reference: string } | Array<{ payment_id: string; received_on: string; bank_reference: string }>;
  reversals?: { payment_id: string } | Array<{ payment_id: string }>; refunds?: { refund_status: string } | Array<{ refund_status: string }>;
}>, legacyEvidence: boolean) {
  if (!Number.isFinite(paid) || paid <= 0 || rows.length > 500 ||
    rows.some(row => relationRows(row.refunds).some(r => ["accepted", "reconciliation_required"].includes(r.refund_status)))) return false;
  try {
    const verified = verifiedDocumentPayments(rows.filter(r => ["fully_paid", "deposit_paid"].includes(r.payment_status)),
      rows.flatMap(r => relationRows(r.reversals)).map(r => r.payment_id), legacyEvidence, rows.flatMap(r => relationRows(r.manualEvidence)));
    return verified.length > 0 && verified.reduce((sum, row) => sum + row.appliedCents, 0) === documentCents(paid);
  } catch { return false; }
}
export async function loadVerificationContact(client: SupabaseClient, selector: { reference: string } | { id: string }, preview: boolean) {
  if (preview) { const record = await loadVerificationRecord(client, selector, true); return record ? { id: record.id, contact: record.contact } : null; }
  let query = client.from("bookings").select("id,customer_id");
  query = "id" in selector ? query.eq("id", selector.id) : query.eq("booking_reference", selector.reference);
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const customer = await client.from("customers").select("email").eq("id", data.customer_id).maybeSingle();
  if (customer.error) throw customer.error;
  return { id: data.id, contact: customer.data?.email?.trim().toLowerCase() ?? "" };
}
export async function loadVerificationRecord(client: SupabaseClient, selector: { reference: string } | { id: string }, preview: boolean): Promise<VerificationRecord | null> {
  if (preview) {
    let query = client.from("booking_verification_preview_records").select("record");
    query = "id" in selector ? query.eq("id", selector.id) : query.eq("record->>reference", selector.reference);
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    return data?.record as VerificationRecord ?? null;
  }
  let query = client.from("bookings").select("id,booking_reference,customer_id,show_id,booking_status,payment_status,total_amount,amount_paid,balance_outstanding,archived_at,legacyEvidence:legacy_booking_payment_evidence(complimentary,source_payment_amount)").limit(2, { referencedTable: "legacyEvidence" });
  query = "id" in selector ? query.eq("id", selector.id) : query.eq("booking_reference", selector.reference);
  const { data: b, error } = await query.maybeSingle();
  if (error) throw error;
  if (!b) return null;
  const { data: customer, error: ce } = await client.from("customers").select("email").eq("id", b.customer_id).maybeSingle();
  const { data: show, error: se } = await client.from("shows").select("date,time,venue").eq("id", b.show_id).maybeSingle();
  const { data: tickets, error: te } = await client.from("tickets").select("id,ticket_code,ticket_status").eq("booking_id", b.id);
  const { data: usage, error: ue } = await client.from("ticket_validations").select("ticket_id").eq("booking_id", b.id).in("result", ["checked_in", "already_used"]);
  const { data: reviews, error: re } = await client.from("payfast_reconciliation_actions").select("id").eq("booking_id", b.id).eq("action_type", "provider_reversal").eq("status", "open").limit(1);
  if (ce || se || te || ue || re || !show) throw new Error("VERIFICATION_READ_FAILED");
  let paymentEvidenceVerified = false;
  if (Number(b.amount_paid) > 0 && !reviews?.length && b.payment_status !== "refunded") {
    const { data: payments, error: pe } = await client.from("payments").select("id,amount,method,payment_status,payment_type,processed_at,provider_gross_amount,provider_transaction_id,reference,manualEvidence:manual_eft_payment_evidence(payment_id,received_on,bank_reference),reversals:manual_payment_reversals(payment_id),refunds:payment_refunds(refund_status)")
      .eq("booking_id", b.id).in("refunds.refund_status", ["accepted", "reconciliation_required"])
      .limit(501).limit(1, { referencedTable: "manualEvidence" }).limit(1, { referencedTable: "reversals" }).limit(1, { referencedTable: "refunds" });
    const legacy = relationRows<{ complimentary: boolean; source_payment_amount: number }>(b.legacyEvidence);
    if (!pe) paymentEvidenceVerified = verificationReceiptsMatch(savedVerificationAmount(b.amount_paid), payments ?? [],
      legacy.length === 1 && !legacy[0].complimentary && Number(legacy[0].source_payment_amount) > 0);
  }
  return {
    id: b.id, reference: b.booking_reference, contact: customer?.email?.trim().toLowerCase() ?? "", ...show,
    booking: { ...b, total_amount: savedVerificationAmount(b.total_amount), amount_paid: savedVerificationAmount(b.amount_paid), balance_outstanding: savedVerificationAmount(b.balance_outstanding) },
    tickets: (tickets ?? []).map(t => ({ ...t, used: (usage ?? []).some(u => u.ticket_id === t.id) })),
    paymentReview: Boolean(reviews?.length), paymentEvidenceVerified,
  };
}
