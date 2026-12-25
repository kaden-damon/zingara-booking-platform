"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { fetchSupabaseApi } from "@/lib/supabase/apiClient";
import { getSupabaseClient } from "@/lib/supabase/client";
import { scamStatuses, type ScamStatus } from "@/lib/scamReports";
import VerificationExperience, { type VerificationFixture } from "../verify/VerificationExperience";

type CaseRow = { id: string; reference: string; status: ScamStatus; created_at: string; contact_name: string; website_host: string; reported_phone: string; reported_email: string; payment_method: string; related_count: number; legal_hold: boolean };
type CaseDetails = { report: CaseRow & { dataset: string; contact_email: string; description: string; website: string; amount_paid: string | null; revision: number; closed_at: string | null };
  activity: Array<{ id: string; actor_id: string | null; actor: { full_name: string } | null; action: string; note: string; created_at: string }>;
  evidence: Array<{ id: string; original_filename: string; sha256: string }>; historyLimited: boolean };
const stamp = (value: string) => new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg" }).format(new Date(value));
const input = "w-full rounded-full border border-white/20 bg-black px-4 py-2.5 text-sm text-white outline-none focus:border-[#D8C36A]";
const button = "rounded-full border border-[#D8C36A]/50 px-4 py-2 text-sm text-[#E1CE82] transition hover:bg-[#D8C36A]/10 focus-visible:outline-2 focus-visible:outline-[#D8C36A] disabled:opacity-40";
const statusLabel = (status: ScamStatus) => ({ new: "New", reviewing: "Under review", "awaiting-information": "Awaiting information", closed: "Closed" })[status];
const historyLabel = (action: string) => ({ "report-submitted": "Report received", "case-updated": "Report updated", "case-viewed": "Report opened", "case-exported": "Report downloaded", "evidence-downloaded": "Image downloaded" })[action as "report-submitted"] ?? "Report activity";
export default function FraudReportsWorkspace() {
  const [tab, setTab] = useState<"cases" | "verify">("cases"); const [dataset, setDataset] = useState("preview");
  const [fixtures, setFixtures] = useState<VerificationFixture[] | null>(null); const [search, setSearch] = useState(""); const [status, setStatus] = useState("");
  const [page, setPage] = useState(1); const [rows, setRows] = useState<CaseRow[]>([]); const [total, setTotal] = useState(0);
  const [details, setDetails] = useState<CaseDetails | null>(null); const [note, setNote] = useState(""); const [nextStatus, setNextStatus] = useState<ScamStatus>("new"); const [hold, setHold] = useState(false);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [message, setMessage] = useState("");
  const load = useCallback(async (at: number) => {
    const data = await fetchSupabaseApi<{ rows: CaseRow[]; total: number }>(`/api/admin/scam-reports?${new URLSearchParams({ dataset, search, status, page: String(at) })}`, { cache: "no-store" });
    setRows(data.rows); setTotal(data.total); setPage(at);
  }, [dataset, search, status]);
  useEffect(() => { let active = true;
    fetchSupabaseApi<{ fixtures: VerificationFixture[] }>("/api/admin/verification-preview", { cache: "no-store" })
      .then(data => { if (active) setFixtures(data.fixtures); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  // Load only on workspace entry or dataset changes; no background polling.
  useEffect(() => { let active = true;
    fetchSupabaseApi<{ rows: CaseRow[]; total: number }>(`/api/admin/scam-reports?dataset=${dataset}`, { cache: "no-store" })
      .then(data => { if (active) { setRows(data.rows); setTotal(data.total); setPage(1); setDetails(null); } }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [dataset]);
  async function open(id: string) {
    setBusy(true); setError(""); setMessage("");
    try { const data = await fetchSupabaseApi<CaseDetails>(`/api/admin/scam-reports?${new URLSearchParams({ id, dataset })}`, { cache: "no-store" });
      setDetails(data); setNextStatus(data.report.status); setHold(data.report.legal_hold); setNote("");
    } catch (e) { setError(e instanceof Error ? e.message : "Case could not be opened."); } finally { setBusy(false); }
  }
  async function save() {
    if (!details || busy) return; setBusy(true); setError("");
    try { await fetchSupabaseApi("/api/admin/scam-reports", { method: "PATCH", body: { id: details.report.id, revision: details.report.revision, status: nextStatus, legalHold: hold, note } });
      await open(details.report.id); await load(page); setMessage("Changes saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Case not saved. Keep your note and try again."); } finally { setBusy(false); }
  }
  async function download(path: string, filename: string) {
    setBusy(true); setError("");
    try { const session = await getSupabaseClient()?.auth.getSession(); const token = session?.data.session?.access_token;
      if (!token) throw new Error("Please sign in again.");
      const response = await fetch(path, { cache: "no-store", headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error((await response.json()).error);
      const url = URL.createObjectURL(await response.blob()); const a = document.createElement("a"); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError(e instanceof Error ? e.message : "Download unavailable."); } finally { setBusy(false); }
  }
  return <section className="font-sans text-zinc-200">
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#D8C36A]/25 pb-4"><h1 className="font-serif text-3xl text-white">Booking &amp; Ticket Verification</h1><Link href="/admin" className={button}>Admin</Link></header>
    <p className="my-4 text-sm text-[#E1CE82]">Private management preview. Fictional booking checks and simulated reports are separate from genuine records. No emails or external reports are sent.</p>
    <nav className="mb-6 flex gap-3" aria-label="Verification workspace"><button className={button} aria-pressed={tab === "cases"} onClick={() => setTab("cases")}>Scam Reports</button><button className={button} aria-pressed={tab === "verify"} onClick={() => setTab("verify")}>Verify a Booking</button></nav>
    <p className="my-3 text-sm text-red-200" role="alert">{error}</p><p role="status" className="text-sm text-emerald-200">{message}</p>
    {!fixtures ? <p className="text-sm">{error ? "Access could not be confirmed. Sign in with an authorised staff account." : "Checking secure access…"}</p>
    : tab === "verify" ? <VerificationExperience preview fixtures={fixtures} />
    : <>
      <form className="flex flex-wrap gap-3 border-y border-white/10 py-4" onSubmit={e => { e.preventDefault(); setError(""); void load(1).catch(e => setError(e.message)); }}>
        <label className="min-w-40 flex-1 text-xs">Search<input className={`mt-1 ${input}`} value={search} maxLength={200} onChange={e => setSearch(e.target.value)} placeholder="Reference, name or reported contact" /></label>
        <label className="text-xs">Status<select className={`mt-1 pr-8 ${input}`} value={status} onChange={e => setStatus(e.target.value)}><option value="">All statuses</option>{scamStatuses.map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></label>
        <label className="text-xs">Records<select className={`mt-1 pr-8 ${input}`} value={dataset} onChange={e => { setDataset(e.target.value); setSearch(""); setStatus(""); }}><option value="preview">Simulated reports</option><option value="live">Genuine reports</option></select></label><button className={`${button} self-end`}>Search</button>
      </form>
      <p className="my-3 text-xs text-zinc-400">{total} reports · Times shown in SAST. Matching indicators suggest a possible connection, not guilt.</p>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>{rows.length === 0 && <p className="py-6 text-zinc-400">No reports match these filters.</p>}{rows.map(r => <button key={r.id} disabled={busy} onClick={() => void open(r.id)} className={`block w-full border-b border-white/10 px-1 py-4 text-left text-sm hover:bg-white/5 ${details?.report.id === r.id ? "border-l-2 border-l-[#D8C36A] pl-3" : ""}`}>
          <span className="flex flex-wrap justify-between gap-2"><strong className="font-sans tabular-nums text-[#E1CE82]">{r.reference}</strong><span className={`rounded-full border px-2 py-0.5 text-xs ${r.status === "closed" ? "border-emerald-400/30 text-emerald-200" : r.status === "awaiting-information" ? "border-amber-300/30 text-amber-200" : "border-white/20 text-zinc-300"}`}>{statusLabel(r.status)}</span></span><span className="mt-1 block text-xs text-zinc-400">{stamp(r.created_at)}</span><span className="mt-2 block break-words">{r.contact_name || "-"}</span>
          <span className="block break-words text-zinc-400">{[r.website_host, r.reported_phone, r.reported_email].filter(Boolean).join(" · ") || "-"}</span>{r.related_count > 0 && <span className="mt-2 block text-xs text-amber-200">{r.related_count} potentially related reports</span>}</button>)}
          <div className="mt-4 flex items-center gap-3"><button className={button} disabled={page <= 1 || busy} onClick={() => void load(page - 1).catch(e => setError(e.message))}>Previous</button><span className="text-xs">Page {page}</span><button className={button} disabled={page * 25 >= total || busy} onClick={() => void load(page + 1).catch(e => setError(e.message))}>Next</button></div>
        </div>
        {details && <article className="min-w-0 rounded-lg border border-white/15 bg-zinc-950 p-4 text-sm"><p className="font-sans text-lg font-semibold tabular-nums text-[#E1CE82]">{details.report.reference}</p><p className="mt-2 text-xs text-zinc-400">{details.report.dataset === "preview" ? "Simulated report" : "Genuine report"} · {stamp(details.report.created_at)}</p>
          <dl className="my-4 grid grid-cols-[115px_minmax(0,1fr)] gap-2 break-words"><dt>Contact</dt><dd>{details.report.contact_name} · {details.report.contact_email}</dd><dt>Website</dt><dd>{details.report.website || "-"}</dd><dt>Telephone</dt><dd>{details.report.reported_phone || "-"}</dd><dt>Email</dt><dd>{details.report.reported_email || "-"}</dd><dt>Amount reported</dt><dd>{details.report.amount_paid === null ? "-" : `R${details.report.amount_paid}`} · {details.report.payment_method || "-"}</dd></dl>
          <p className="whitespace-pre-wrap break-words">{details.report.description}</p><p className="mt-3 text-xs text-zinc-400">Reported payments are not verified receipts. Website addresses are not opened automatically.</p>
          <div className="my-4 flex flex-wrap gap-2">{details.evidence.map(e => <button className={button} disabled={busy} key={e.id} onClick={() => void download(`/api/admin/scam-reports/evidence?id=${e.id}`, "evidence.png")}>Download image</button>)}<button className={button} disabled={busy} onClick={() => void download(`/api/admin/scam-reports/export?id=${details.report.id}`, `${details.report.reference}.zip`)}>Download report</button></div>
          <label className="block text-xs">Status<select className={`my-2 pr-8 ${input}`} value={nextStatus} onChange={e => setNextStatus(e.target.value as ScamStatus)}>{scamStatuses.map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></label>
          <details className="my-4"><summary className="cursor-pointer text-[#E1CE82]">Advanced Options</summary><label className="mt-3 flex items-center gap-3"><input className="size-5 accent-[#D8C36A]" type="checkbox" checked={hold} onChange={e => setHold(e.target.checked)} />Keep this report and evidence</label><p className="mt-2 text-xs text-zinc-400">Prevents deletion under the retention policy while an investigation needs the records. This change is recorded in History.</p></details>
          <label className="block text-xs">Internal note<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={3000} rows={3} className="mt-2 w-full rounded-lg border border-white/20 bg-black p-3 text-sm text-white" /></label><button className={`my-3 ${button}`} disabled={busy} onClick={() => void save()}>Save Changes</button>
          <details className="mt-5 border-t border-white/10 pt-4"><summary className="cursor-pointer text-[#E1CE82]">History</summary>{details.historyLimited && <p>Showing the latest 500 events. Download the report for its full history.</p>}{details.activity.map(a => <p key={a.id} className="mt-3 whitespace-pre-wrap break-words text-xs"><strong>{stamp(a.created_at)} · {historyLabel(a.action)}</strong><br />By: {a.actor?.full_name ?? (a.actor_id ? "Authorised staff" : "Public submission")}{a.note ? `\n${a.note}` : ""}</p>)}</details>
        </article>}
      </div>
    </>}
  </section>;
}
