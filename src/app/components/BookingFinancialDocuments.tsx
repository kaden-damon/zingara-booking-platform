"use client";

import { useEffect, useId, useRef, useState } from "react";
import { fetchSupabaseApi } from "@/lib/supabase/apiClient";
import type { DocumentBilling } from "@/lib/bookingFinancialDocument";
import { bookingFinancialDocumentsEnabled } from "@/lib/bookingFinancialDocumentFeature";

const button = "inline-flex min-h-10 max-w-full items-center justify-center rounded-full border border-[#D8C36A]/40 px-4 py-2 text-xs font-semibold text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D8C36A] disabled:cursor-wait disabled:opacity-50";
const field = "mt-1 min-h-11 w-full rounded-full border border-[#D8C36A]/35 bg-black px-4 py-2 text-white outline-none focus:border-[#F2D66C]";
type Context = { billing: DocumentBilling; totalCents: number; canEmail: boolean; issued: boolean };

type Props = {
  bookingReference?: string; token?: string; verification?: { reference: string; email: string };
};

export default function BookingFinancialDocuments(props: Props) {
  return bookingFinancialDocumentsEnabled ? <EnabledBookingFinancialDocuments {...props} /> : null;
}

function EnabledBookingFinancialDocuments({ bookingReference, token, verification }: Props) {
  const [access, setAccess] = useState(token ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [context, setContext] = useState<Context | null>(null);
  const [billing, setBilling] = useState<DocumentBilling>({ name: "", email: "", address: "", vatNumber: "", vatRegistered: false });
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const [emailInvoice, setEmailInvoice] = useState(false);
  const emailRequest = useRef<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const busyRef = useRef(false);
  useEffect(() => { busyRef.current = busy; }, [busy]);
  const addressId = useId();
  const messageIsError = !busy && Boolean(message) && !["Document downloaded.", "Email sent."].includes(message);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    form.current?.querySelector<HTMLInputElement>("input")?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !busyRef.current) { event.preventDefault(); setOpen(false); }
      if (event.key !== "Tab") return;
      const fields = [...(form.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled)") ?? [])].filter(element => element.offsetParent !== null);
      const first = fields[0], last = fields[fields.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); previous?.focus(); };
  }, [open]);

  async function request<T>(body: Record<string, unknown>) {
    let secure = access;
    if (!secure && verification) {
      const response = await fetch("/api/find-booking", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingReference: verification.reference, emailAddress: verification.email, verificationType: "email" }), cache: "no-store" });
      const result = await response.json();
      if (!response.ok || !result.documentToken) throw new Error(result.error || "Use Find My Booking to verify your document access.");
      secure = result.documentToken; setAccess(secure);
    }
    const payload = { ...body, ...(secure ? { token: secure } : { bookingReference }) };
    if (secure) {
      const response = await fetch("/api/booking-documents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The document could not be prepared.");
      return result as T;
    }
    return fetchSupabaseApi<T>("/api/booking-documents", { method: "POST", body: payload });
  }
  async function perform(kind: "invoice" | "receipt", email = false) {
    if (busy) return;
    setBusy(true); setMessage(email ? "Sending document..." : "Preparing document...");
    try {
      if (email) emailRequest.current ??= crypto.randomUUID();
      const result = await request<{ sent?: boolean; pdf?: string; filename?: string }>({ action: email ? "email" : "download", kind, billing: kind === "invoice" ? billing : undefined, requestId: emailRequest.current });
      if (result.sent) { emailRequest.current = null; setMessage("Email sent."); }
      else if (result.pdf && result.filename) {
        const blob = new Blob([Uint8Array.from(atob(result.pdf), character => character.charCodeAt(0))], { type: "application/pdf" });
        const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
        anchor.href = url; anchor.download = result.filename; anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 30000); setMessage("Document downloaded.");
      }
      setOpen(false);
    } catch (error) { setMessage(error instanceof Error ? error.message : "The document could not be prepared. Please try again."); }
    finally { setBusy(false); }
  }
  async function invoice(email = false) {
    if (busy) return;
    setBusy(true); setMessage("");
    try {
      const next = await request<Context>({ action: "context" });
      setContext(next); setBilling(next.billing); setDetails(next.totalCents > 500000); setEmailInvoice(email); setOpen(true);
    } catch (error) { setMessage(error instanceof Error ? error.message : "The invoice could not be opened."); }
    finally { setBusy(false); }
  }
  async function receiptEmail() {
    if (busy) return;
    setBusy(true); setMessage("");
    try { const next = await request<Context>({ action: "context" }); setContext(next); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Document access could not be verified."); setBusy(false); return; }
    setBusy(false); void perform("receipt", true);
  }
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-3">
      <button className={button} disabled={busy} type="button" onClick={() => void invoice()}>Download Invoice</button>
      <button className={button} disabled={busy} type="button" onClick={() => void perform("receipt")}>Download Receipt</button>
      {bookingReference && !token && !verification && <>
        <button className={button} disabled={busy} type="button" onClick={() => void invoice(true)}>Email Invoice</button>
        <button className={button} disabled={busy} type="button" onClick={() => void receiptEmail()}>Email Receipt</button>
      </>}
    </div>
    {message && <p role={messageIsError ? "alert" : "status"} aria-live="polite" className={`text-xs ${messageIsError ? "text-rose-200" : "text-zinc-400"}`}>{busy && <span className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-r-transparent align-middle" />}{message}</p>}
    {open && context && <div className="fixed inset-0 z-[200] flex items-center justify-center overflow-y-auto bg-black/85 p-4">
      <form ref={form} role="dialog" aria-modal="true" aria-labelledby="invoice-billing-heading" className="my-auto max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#D8C36A]/40 bg-[#0b0b0b] p-5 text-white shadow-2xl sm:p-7"
        onSubmit={event => { event.preventDefault(); void perform("invoice", emailInvoice); }}>
        <div className="mb-5 flex items-center justify-between gap-3"><h3 id="invoice-billing-heading" className="text-xl font-semibold">Invoice</h3>
          <button className={button} type="button" disabled={busy} onClick={() => setOpen(false)}>Close</button></div>
        <div className="space-y-4">
          <label className="block text-sm">Name<input className={field} readOnly={context.issued} required maxLength={200} autoComplete="billing name" value={billing.name} onChange={event => setBilling({ ...billing, name: event.target.value })} /></label>
          <label className="block text-sm">Email<input className={field} readOnly={context.issued} required type="email" maxLength={320} autoComplete="email" value={billing.email} onChange={event => setBilling({ ...billing, email: event.target.value })} /></label>
          <label className="flex items-center gap-3 text-sm"><input type="checkbox" disabled={context.issued} checked={details} onChange={event => setDetails(event.target.checked)} className="h-5 w-5 shrink-0 appearance-none rounded-full border border-[#D8C36A] checked:border-4 checked:bg-[#D8C36A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D8C36A]" />Add billing details to my invoice</label>
          {details && <>
            <label className="block text-sm">Billing name or company name<input className={field} readOnly={context.issued} required maxLength={200} value={billing.name} onChange={event => setBilling({ ...billing, name: event.target.value })} /></label>
            <div className="text-sm"><label htmlFor={addressId}>Billing address{context.totalCents > 500000 ? " (required)" : ""}</label><textarea id={addressId} className={`${field} rounded-2xl`} readOnly={context.issued} required={context.totalCents > 500000} maxLength={1000} rows={3} autoComplete="billing street-address" value={billing.address} onChange={event => setBilling({ ...billing, address: event.target.value })} /></div>
            <label className="flex items-center gap-3 text-sm"><input type="checkbox" disabled={context.issued} checked={billing.vatRegistered} onChange={event => setBilling({ ...billing, vatRegistered: event.target.checked })} className="h-5 w-5 appearance-none rounded-full border border-[#D8C36A] checked:border-4 checked:bg-[#D8C36A]" />VAT-registered recipient</label>
            {billing.vatRegistered && <label className="block text-sm">VAT registration number<input className={field} readOnly={context.issued} required pattern="4[0-9]{9}" inputMode="numeric" maxLength={10} value={billing.vatNumber} onChange={event => setBilling({ ...billing, vatNumber: event.target.value })} /></label>}
          </>}
          {!details && context.totalCents > 500000 && <p className="text-sm text-[#D8C36A]">A billing address is required for invoices over R5,000.</p>}
          <button type="submit" className={`${button} w-full bg-[#D8C36A] text-black`} disabled={busy || (!details && context.totalCents > 500000) || (emailInvoice && !context.canEmail)}>{busy ? "Preparing invoice..." : emailInvoice ? "Email Invoice" : "Download Invoice"}</button>
        </div>
      </form>
    </div>}
  </div>;
}
