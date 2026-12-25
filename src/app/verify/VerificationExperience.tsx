"use client";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import type { VerificationBadge, VerificationResult } from "@/lib/bookingVerification";
import { ActionIcon } from "../admin/ReviewWorkspaceControls";
import { officialBoxOffice, officialBookingUrl, verificationPresentation } from "@/lib/bookingVerification";
import { scamReportDisclaimer, scamPrivacyNotice } from "@/lib/scamReports";
import styles from "./verification.module.css";

type Result = VerificationResult & { reference: string; date: string; time: string; venue: string; badges: VerificationBadge[]; complimentary: boolean; ticketChecked: boolean };
export type VerificationFixture = { key: string; reference: string; email: string; ticket: string; venue: string };
async function requestJson(path: string, body: unknown, preview: boolean) {
  if (preview) {
    const { fetchSupabaseApi } = await import("@/lib/supabase/apiClient");
    return fetchSupabaseApi<Record<string, unknown>>(path, { method: "POST", body });
  }
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Please try again shortly.");
  return data;
}
const money = (value: number | null) => value === null ? "Requires review" : new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" }).format(value);
function StatusBadge({ badge }: { badge: VerificationBadge }) {
  return <span className={`${styles.badge} ${styles[badge.tone]}`} data-verification-badge={badge.label}
    title={badge.label === "Payment Verified" ? "Matched to Zingara's saved payment evidence." : undefined}><ActionIcon name={badge.icon} />{badge.label}</span>;
}
export default function VerificationExperience({ preview = false, fixtures = [] }: { preview?: boolean; fixtures?: VerificationFixture[] }) {
  const [reference, setReference] = useState(""); const [email, setEmail] = useState(""); const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState(""); const [previewCode, setPreviewCode] = useState(""); const [ticket, setTicket] = useState("");
  const [result, setResult] = useState<Result | null>(null); const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState(""); const [error, setError] = useState(""); const [reportOpen, setReportOpen] = useState(false);
  const [reportComplete, setReportComplete] = useState(false);
  const challengeRequest = useRef("");
  const endpoint = preview ? "/api/admin/verification-preview" : "/api/verify";
  async function act(action: "request-code" | "confirm-code" | "verify", event?: FormEvent) {
    event?.preventDefault(); if (busy) return;
    setBusy(true); setError(""); setMessage("");
    if (action === "verify") setResult(null);
    try {
      if (action === "request-code" && !challengeRequest.current) challengeRequest.current = crypto.randomUUID();
      const data = await requestJson(endpoint, { action, requestId: challengeRequest.current, reference, email, code, challengeId: challenge, ticket }, preview);
      if (action === "request-code") { setChallenge(String(data.challengeId)); setMessage(String(data.message)); setPreviewCode(String(data.previewCode ?? "")); setResult(null); setVerified(false); }
      if (action === "confirm-code") { setVerified(true); setPreviewCode(""); setCode(""); const checked = await requestJson(endpoint, { action: "verify", ticket }, preview); setResult(checked as unknown as Result); }
      if (action === "verify") setResult(data as unknown as Result);
    } catch (e) { setError(e instanceof Error ? e.message : "Please try again shortly."); }
    finally { setBusy(false); }
  }
  async function back() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      if (verified) await requestJson(endpoint, { action: "clear" }, preview);
      challengeRequest.current = ""; setResult(null); setVerified(false); setChallenge(""); setCode(""); setPreviewCode(""); setTicket(""); setMessage("");
    } catch { setError("Please try again."); } finally { setBusy(false); }
  }
  const presentation = result ? verificationPresentation(result, result.badges ?? []) : null;
  const heading = reportOpen ? reportComplete ? "Report Received" : "Report a Scam"
    : error ? "Unable to Verify" : presentation?.heading ?? (challenge ? "Enter Verification Code" : "Verify Your Booking");
  const mark = reportOpen ? reportComplete ? { tone: "green", icon: "check" } as const : null
    : error ? { tone: "amber", icon: "notice" } as const : presentation;
  const closeReport = () => { setReportOpen(false); setReportComplete(false); };
  return <div className={styles.experience}>
    {preview && <details className={styles.previewTools}><summary>Fictional booking</summary><label>Fictional booking<select value={reference} onChange={e => {
      const f = fixtures.find(f => f.reference === e.target.value); if (!f) return;
      challengeRequest.current = ""; setReference(f.reference); setEmail(f.email); setTicket(f.ticket); setChallenge(""); setResult(null); setVerified(false); setMessage(""); setError(""); setPreviewCode("");
    }}><option value="">Select a booking</option>{fixtures.map(f => <option key={f.key} value={f.reference}>{f.venue === "cape-town" ? "Cape Town" : "Johannesburg"} · {f.key.replace("preview-", "")}</option>)}</select></label></details>}
    <div className={styles.panel} data-guest-verification>
      <h1>{mark && <span className={`${styles.mark} ${styles[mark.tone]}`}><ActionIcon name={mark.icon} /></span>}{heading}</h1>
      <div hidden={reportOpen}>
        {!verified && <form onSubmit={e => void act(challenge ? "confirm-code" : "request-code", e)}>
          {!challenge ? <><label>Booking reference<input required autoComplete="off" maxLength={100} value={reference} onChange={e => { challengeRequest.current = ""; setReference(e.target.value); }} /></label>
            <label>Booking email<input required type="email" autoComplete="email" maxLength={254} value={email} onChange={e => { challengeRequest.current = ""; setEmail(e.target.value); }} /></label>
            <p className={styles.small}>Use the email saved on your booking.</p></>
            : <><label>Verification code<input className={styles.codeInput} required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e => setCode(e.target.value)} /></label>
              {previewCode && <p className={styles.notice}>Private preview code: <strong>{previewCode}</strong>. No email was sent.</p>}</>}
          <div className={styles.actions}><button disabled={busy} type="submit">{busy ? "Checking..." : challenge ? "Verify" : "Send code"}</button>
            {challenge && <button className={styles.link} type="button" disabled={busy} onClick={() => void back()}>Back</button>}</div>
        </form>}
        {message && !verified && !preview && <p role="status" className={styles.small}>{message}</p>}
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {verified && !result && <button disabled={busy} onClick={() => void act("verify")}>{busy ? "Checking..." : "Retry verification"}</button>}
        {result && <section className={styles.result} aria-live="polite" data-state={result.state}>
          <div className={styles.badges}>{(result.badges ?? []).filter(badge => badge.label !== presentation?.heading).map(badge => <StatusBadge key={badge.label} badge={badge} />)}</div>
          <div className={styles.bookingDetails}><p className={styles.reference}>{result.reference}</p>
            <p className={styles.performance}>{result.venue === "cape-town" ? "Cape Town" : result.venue === "johannesburg" ? "Johannesburg" : "Venue requires confirmation"} · {result.date} · {result.time}</p>
            {result.complimentary && <p className={styles.notice}>Complimentary booking.</p>}
            <dl><div><dt>Paid</dt><dd>{money(result.recordedPaid)}</dd></div><div><dt>Balance Due</dt><dd>{money(result.outstanding)}</dd></div></dl>
          </div>
          <p className={styles.guidance}>{presentation?.guidance}</p>
          <details className={styles.ticketCheck}><summary>{result.ticketChecked ? "Check another ticket" : "Check a ticket"}</summary><form onSubmit={e => void act("verify", e)}><label>Ticket code<input value={ticket} maxLength={500} autoComplete="off" onChange={e => setTicket(e.target.value)} /></label><button disabled={busy}>Check ticket</button></form></details>
        </section>}
        <div className={styles.actions}>{verified && <button className={styles.link} disabled={busy} type="button" onClick={() => void back()}>Back</button>}
          <button type="button" className={styles.link} disabled={busy} onClick={() => setReportOpen(true)}>Report a Scam</button></div>
      </div>
      {reportOpen && <ScamReportForm preview={preview} onComplete={() => setReportComplete(true)} onBack={closeReport} />}
      <footer><nav aria-label="Official Zingara links"><a href={officialBookingUrl}>book.zingara.co.za</a><Link href="/legal">Legal Centre</Link></nav>
        <p><a href={`mailto:${officialBoxOffice.email}`}>{officialBoxOffice.email}</a><a href="tel:+27218910448">{officialBoxOffice.phone}</a></p></footer>
    </div>
  </div>;
}
function ScamReportForm({ preview, onComplete, onBack }: { preview: boolean; onComplete: () => void; onBack: () => void }) {
  const [key] = useState(() => crypto.randomUUID()); const [files, setFiles] = useState<File[]>([]); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""); const [saved, setSaved] = useState<{ id: string; reference: string; uploadToken: string } | null>(null);
  const [complete, setComplete] = useState(false);
  const endpoint = preview ? "/api/admin/scam-reports/submit" : "/api/scam-reports";
  async function upload(report: NonNullable<typeof saved>) {
    const remaining: File[] = [];
    for (const file of files) {
      try {
        const headers: Record<string, string> = { "Content-Type": file.type, "x-report-id": report.id, "x-upload-token": report.uploadToken, "x-file-name": encodeURIComponent(file.name) };
        if (preview) { const { getSupabaseClient } = await import("@/lib/supabase/client"); const session = await getSupabaseClient()?.auth.getSession(); const token = session?.data.session?.access_token; if (!token) throw new Error("Please sign in again."); headers.Authorization = `Bearer ${token}`; }
        const response = await fetch(`${endpoint}?upload=true`, { method: "POST", headers, body: file, cache: "no-store" });
        if (!response.ok) throw new Error((await response.json()).error);
      } catch { remaining.push(file); }
    }
    setFiles(remaining);
    if (remaining.length) { setError("Your report is saved, but some images could not be added. Retry the remaining images within 30 minutes."); return; }
    setComplete(true); onComplete();
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (busy) return; setBusy(true); setError("");
    try {
      let report = saved;
      if (!report) {
        const form = new FormData(e.currentTarget);
        const data = await requestJson(endpoint, { ...Object.fromEntries(form), acknowledged: form.get("acknowledged") === "on", submissionKey: key }, preview);
        report = data as unknown as NonNullable<typeof saved>; setSaved(report);
      }
      await upload(report);
    } catch (e) { setError(e instanceof Error ? e.message : "Your report could not be saved. Please try again."); }
    finally { setBusy(false); }
  }
  if (complete && saved) return <section role="status"><p className={styles.reference}>{saved.reference}</p><p>{scamReportDisclaimer}</p><div className={styles.actions}><button className={styles.link} type="button" onClick={onBack}>Back</button></div></section>;
  return <form onSubmit={submit} className={styles.scamForm}>
    {!saved && <><div className={styles.columns}><label>Your name<input name="contactName" maxLength={120} autoComplete="name" /></label><label>Your email<input name="contactEmail" type="email" required maxLength={254} autoComplete="email" /></label></div>
      <label>What happened?<textarea required name="description" maxLength={3000} rows={4} /></label>
      <details><summary>Contact and payment details (optional)</summary>
        <label>Website or listing<input name="website" type="url" maxLength={1000} placeholder="https://" /></label>
        <div className={styles.columns}><label>Telephone or WhatsApp<input name="reportedPhone" type="tel" maxLength={50} /></label><label>Reported email<input name="reportedEmail" type="email" maxLength={254} /></label>
          <label>Amount paid (R)<input name="amountPaid" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" maxLength={14} /></label><label>Payment method<input name="paymentMethod" maxLength={80} /></label></div>
      </details>
      <details><summary>Supporting images (optional)</summary><label>Supporting images (optional)<input type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={e => {
        const selected = Array.from(e.target.files ?? []); if (selected.length > 5 || selected.some(f => f.size > 4194304)) { setError("Choose up to five images, each smaller than 4 MB."); e.target.value = ""; return; } setFiles(selected); setError("");
      }} /></label><p className={styles.small}>Up to five JPEG, PNG or WebP images, 4 MB each. Use screenshots of PDF tickets.</p></details>
      <p className={styles.small}>Do not include passwords, PINs, card or banking details.</p>
      <details><summary>Privacy and safety</summary><p className={styles.small}>{scamPrivacyNotice} <Link href="/royal-decrees/privacy-policy">Privacy Policy</Link></p></details>
      <label className={styles.check}><input type="checkbox" required name="acknowledged" />I understand that a report does not verify a booking, guarantee admission or establish fraud.</label></>}
    {saved && <p role="status">Report saved: {saved.reference}</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}<div className={styles.actions}><button disabled={busy}>{busy ? "Saving..." : saved ? "Retry images" : "Submit report"}</button><button className={styles.link} disabled={busy} type="button" onClick={onBack}>Back</button></div>
  </form>;
}
