"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { fetchSupabaseApi } from "@/lib/supabase/apiClient";
import { getSupabaseClient } from "@/lib/supabase/client";
import { clampReviewPage, getReviewPageCount } from "@/lib/reviews/reviewPagination";
import { isScamReportReviewed } from "@/lib/scamReports";
import type { VerificationAccess } from "@/lib/scamCaseAccess";
import { ActionIcon, FilterSelect, pageButtonClass } from "./ReviewWorkspaceControls";
import VerificationExperience, { type VerificationFixture } from "../verify/VerificationExperience";
const VerificationGallery = dynamic(() => import("./VerificationGallery"));
const VerificationFeedback = dynamic(() => import("./VerificationFeedback"));
const VerificationAccessManagement = dynamic(() => import("./VerificationAccessManagement"));

type ReportRow = { id: string; reference: string; status: string; reviewed_at: string | null; created_at: string; contact_name: string; website_host: string; reported_phone: string; reported_email: string; related_count: number };
type ReportDetails = {
  report: ReportRow & { dataset: string; contact_email: string; description: string; website: string; amount_paid: string | null; payment_method: string; revision: number; legal_hold: boolean };
  activity: Array<{ id: string; actor_id: string | null; actor: { full_name: string } | null; action: string; note: string; created_at: string; before_values?: { status?: string }; after_values?: { status?: string } }>;
  evidence: Array<{ id: string }>; historyLimited: boolean;
};
type ReportPage = { rows: ReportRow[]; total: number; pageSize: number };
const stamp = (value: string) => new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg" }).format(new Date(value));
const primary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-full bg-amber-300 px-4 text-sm font-semibold text-black hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-40";
const secondary = "min-h-10 rounded-full border border-white/15 px-4 text-xs font-semibold text-zinc-200 hover:border-amber-300/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-40";
const historyLabel = (action: string) => ({ "report-submitted": "Report received", "case-updated": "Changes saved", "case-viewed": "Report opened", "case-exported": "Report downloaded", "evidence-downloaded": "Image downloaded", "evidence-viewed": "Image opened", "report-reviewed": "Marked as reviewed" })[action as "report-submitted"] ?? "Report activity";
const legacyStatus = (value: string) => ({ new: "New", reviewing: "Under review", "awaiting-information": "Awaiting information", closed: "Closed" })[value as "new"] ?? value;

async function privateFile(path: string) {
  const session = await getSupabaseClient()?.auth.getSession();
  const token = session?.data.session?.access_token;
  if (!token) throw new Error("Please sign in again.");
  const response = await fetch(path, { cache: "no-store", headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error((await response.json()).error || "The file could not be loaded.");
  return response.blob();
}

function EvidencePreview({ id, number }: { id: string; number: number }) {
  const [url, setUrl] = useState(""); const [error, setError] = useState(false); const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true, objectUrl = "";
    privateFile(`/api/admin/scam-reports/evidence?id=${id}&preview=true`).then(blob => {
      if (blob.type !== "image/png") throw new Error("Invalid preview");
      objectUrl = URL.createObjectURL(blob);
      if (active) setUrl(objectUrl); else URL.revokeObjectURL(objectUrl);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [id, retry]);
  return <div className="min-w-0">{url
    // eslint-disable-next-line @next/next/no-img-element -- Authenticated private blob, never a public optimisation URL.
    ? <img src={url} alt={`Submitted evidence ${number}`} width={600} height={400} className="max-h-72 w-full rounded-lg bg-black/20 object-contain" />
    : <div className="grid aspect-[3/2] place-content-center rounded-lg bg-white/[0.02] text-center text-xs text-zinc-500">{error ? <><p>Image could not be loaded.</p><button className={secondary} onClick={() => { setError(false); setRetry(n => n + 1); }}>Retry</button></> : "Loading image..."}</div>}
  </div>;
}

export default function FraudReportsWorkspace() {
  const [access, setAccess] = useState<(VerificationAccess & { owner: boolean }) | null>(null);
  const [tab, setTab] = useState<"reports" | "verify" | "gallery" | "feedback" | "settings">("reports");
  const [fixtures, setFixtures] = useState<VerificationFixture[] | null>(null);
  const [dataset, setDataset] = useState("preview"), [status, setStatus] = useState("new");
  const [search, setSearch] = useState(""), [debouncedSearch, setDebouncedSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false), [page, setPage] = useState(1);
  const [pageDraft, setPageDraft] = useState<string | null>(null), [invalidPage, setInvalidPage] = useState(false);
  const [result, setResult] = useState<ReportPage>({ rows: [], total: 0, pageSize: 10 });
  const [selectedId, setSelectedId] = useState<string | null>(null), [details, setDetails] = useState<ReportDetails | null>(null);
  const [note, setNote] = useState(""), [hold, setHold] = useState(false);
  const [busy, setBusy] = useState(false), [resolvedQuery, setResolvedQuery] = useState("");
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);
  const selectionRequest = useRef(0); const detailsRef = useRef<HTMLDivElement>(null);
  const clearSelection = useCallback(() => { selectionRequest.current++; setSelectedId(null); setDetails(null); setNote(""); setMessage(""); }, []);
  useEffect(() => { let active = true;
    fetchSupabaseApi<VerificationAccess & { owner: boolean }>("/api/admin/verification-module?access=true", { cache: "no-store" })
      .then(data => { if (active) { setAccess(data); setDataset(data.canPreview ? "preview" : "live"); } })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (search.trim() === debouncedSearch) return;
    const timer = window.setTimeout(() => { setDebouncedSearch(search.trim()); setPage(1); clearSelection(); }, 300);
    return () => window.clearTimeout(timer);
  }, [search, debouncedSearch, clearSelection]);
  const queryKey = JSON.stringify([dataset, debouncedSearch, status, page, refresh]);
  const loading = resolvedQuery !== queryKey;
  useEffect(() => {
    if (!access || tab !== "reports") return; let active = true;
    fetchSupabaseApi<ReportPage>(`/api/admin/scam-reports?${new URLSearchParams({ dataset, search: debouncedSearch, status, page: String(page) })}`, { cache: "no-store" })
      .then(data => { if (active) { const next = clampReviewPage(page, data.total, data.pageSize); if (next !== page) setPage(next); else setResult(data); } })
      .catch(e => { if (active) { setError(e.message); setResult({ rows: [], total: 0, pageSize: 10 }); } }).finally(() => { if (active) setResolvedQuery(queryKey); });
    return () => { active = false; };
  }, [access, tab, dataset, debouncedSearch, status, page, refresh, queryKey]);
  async function open(id: string) {
    const request = ++selectionRequest.current; setSelectedId(id); setDetails(null); setError(""); setMessage("");
    try {
      const data = await fetchSupabaseApi<ReportDetails>(`/api/admin/scam-reports?${new URLSearchParams({ id, dataset })}`, { cache: "no-store" });
      if (request !== selectionRequest.current) return;
      setDetails(data); setHold(data.report.legal_hold); setNote("");
      if (window.innerWidth < 1280) requestAnimationFrame(() => detailsRef.current?.scrollIntoView({ block: "start", behavior: "instant" }));
    } catch (e) { if (request === selectionRequest.current) setError(e instanceof Error ? e.message : "Report could not be opened."); }
  }
  async function save(markReviewed = false) {
    if (!details || busy) return; setBusy(true); setError("");
    const selectedRequest = selectionRequest.current;
    try {
      await fetchSupabaseApi("/api/admin/scam-reports", { method: "PATCH", body: { id: details.report.id, revision: details.report.revision, action: markReviewed ? "review" : "save", legalHold: hold, note } });
      if (selectedRequest !== selectionRequest.current) { setRefresh(n => n + 1); return; }
      if (markReviewed && status === "new") clearSelection(); else await open(details.report.id);
      setRefresh(n => n + 1); setMessage(markReviewed ? "Report reviewed." : "Changes saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Changes could not be saved. Keep your note and try again."); }
    finally { setBusy(false); }
  }
  async function download() {
    if (!details || busy) return; setBusy(true); setError("");
    try {
      const blob = await privateFile(`/api/admin/scam-reports/export?id=${details.report.id}`);
      const url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = `${details.report.reference}.zip`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError(e instanceof Error ? e.message : "Download unavailable."); } finally { setBusy(false); }
  }
  async function showVerification() {
    setError("");
    try {
      if (!fixtures) { const data = await fetchSupabaseApi<{ fixtures: VerificationFixture[] }>("/api/admin/verification-preview", { cache: "no-store" }); setFixtures(data.fixtures); }
      setTab("verify");
    } catch (e) { setError(e instanceof Error ? e.message : "Preview could not be opened."); }
  }
  function changeFilter(nextFilter: string, nextDataset = dataset) { setStatus(nextFilter); setDataset(nextDataset); setPage(1); setPageDraft(null); setInvalidPage(false); clearSelection(); }
  const pageCount = getReviewPageCount(result.total, result.pageSize);
  const paginationBusy = loading || busy || search.trim() !== debouncedSearch;
  function navigateToPage(next: number) { setPage(clampReviewPage(next, result.total, result.pageSize)); setPageDraft(null); setInvalidPage(false); clearSelection(); }
  const reviewed = details ? isScamReportReviewed(details.report) : false;
  return <section className="space-y-5 font-sans text-zinc-200">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>{tab === "reports" && <h1 className="font-serif text-2xl font-semibold text-white">Scam Reports</h1>}{access && tab === "reports" && <p className="mt-1 text-xs text-amber-300">{dataset === "preview" ? "Simulated reports" : "Genuine reports"}</p>}</div>
      <div className="flex gap-2">{access?.owner && <button className={secondary} aria-pressed={tab === "settings"} onClick={() => { setTab("settings"); setError(""); setMessage(""); }}>Settings</button>}<Link href="/admin" className={`inline-flex items-center ${secondary}`}>Admin</Link></div>
    </header>
    {access && <nav aria-label="Management preview" className="flex flex-wrap gap-1 border-b border-white/10 pb-3">{([
      ["verify", "Guest Experience"], ["reports", "Scam Reports"], ["gallery", "Preview Gallery"], ["feedback", "Feedback"],
    ] as const).filter(([key]) => key === "reports" || access.canPreview).map(([key, name]) => <button key={key} type="button" aria-pressed={tab === key} className={`min-h-10 rounded-lg px-3 text-sm font-semibold ${tab === key ? "bg-amber-300 text-black" : "text-zinc-400 hover:text-white"}`} onClick={() => {
      setError(""); setMessage(""); if (key === "verify") void showVerification(); else { setTab(key); if (key === "reports") setRefresh(n => n + 1); }
    }}>{name}</button>)}</nav>}
    {error && <p role="alert" className="border-l-2 border-red-400 pl-3 text-sm text-red-200">{error}</p>}
    {message && <p role="status" className="text-sm text-emerald-300">{message}</p>}
    {!access ? <p className="text-sm text-zinc-500">{error ? "Sign in with an authorised staff account." : "Checking access..."}</p>
      : tab === "verify" && fixtures ? <VerificationExperience preview fixtures={fixtures} />
      : tab === "gallery" && access.canPreview ? <VerificationGallery />
      : tab === "feedback" && access.canPreview ? <VerificationFeedback />
      : tab === "settings" && access.owner ? <section className="space-y-4"><h1 className="font-serif text-2xl text-white">Settings</h1><VerificationAccessManagement /></section>
      : <>
        <div className="flex flex-col gap-3 border-y border-white/10 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex overflow-x-auto rounded-xl border border-white/10 p-1" aria-label="Report status">{[["", "All"], ["new", "New"], ["reviewed", "Reviewed"]].map(([value, label]) => <button key={value} type="button" aria-pressed={status === value} className={`whitespace-nowrap rounded-lg px-4 py-2 text-xs font-semibold uppercase tracking-[0.08em] ${status === value ? "bg-amber-300 text-black" : "text-zinc-400 hover:text-white"}`} onClick={() => changeFilter(value)}>{label}</button>)}</div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-3 lg:w-72 lg:flex-none"><span className="sr-only">Search reports</span><span className="text-zinc-500"><ActionIcon name="search" /></span><input type="search" className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-zinc-600" value={search} maxLength={200} onChange={e => setSearch(e.target.value)} placeholder="Search reports" /></label>
            <button type="button" aria-expanded={filtersOpen} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/10 px-3 text-xs font-semibold text-zinc-200 hover:border-amber-300/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300" onClick={() => setFiltersOpen(v => !v)}><ActionIcon name="filter" />Filters</button>
          </div>
        </div>
        {filtersOpen && <div className="flex flex-wrap gap-2">{access.canPreview && access.canManageLive && <FilterSelect label="Records" value={dataset} onChange={value => changeFilter(status, value)} options={[["preview", "Simulated reports"], ["live", "Genuine reports"]]} />}<button className={secondary} onClick={() => { setSearch(""); changeFilter("new", access.canPreview ? "preview" : "live"); }}><span className="inline-flex items-center gap-2"><ActionIcon name="reset" />Reset</span></button></div>}
        <div className="grid gap-5 xl:grid-cols-[minmax(320px,0.8fr)_minmax(0,1.2fr)]">
          <div className="min-w-0 space-y-2" aria-label="Report list">
            {loading ? <p className="py-4 text-sm text-zinc-500">Loading reports...</p> : !result.rows.length ? <p className="py-4 text-sm text-zinc-500">No reports match these filters.</p> : result.rows.map(r => <button key={r.id} type="button" disabled={busy || search.trim() !== debouncedSearch} aria-pressed={selectedId === r.id} onClick={() => void open(r.id)} className={`w-full rounded-xl border p-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${selectedId === r.id ? "border-amber-300/70 bg-amber-300/[0.06]" : "border-white/10 bg-white/[0.02] hover:border-white/25"}`}>
              <span className="flex flex-wrap justify-between gap-2"><strong className="font-sans text-sm tabular-nums text-amber-300">{r.reference}</strong><span className="text-xs text-zinc-400">{isScamReportReviewed(r) ? "Reviewed" : "New"}</span></span>
              <span className="mt-1 block truncate text-sm text-white">{r.contact_name || "-"}</span><span className="mt-1 block text-xs text-zinc-500">{stamp(r.created_at)} SAST</span>
              <span className="mt-2 block truncate text-sm text-zinc-400">{[r.website_host, r.reported_phone, r.reported_email].filter(Boolean).join(" · ") || "-"}</span>{r.related_count > 0 && <span title="Shared details suggest a possible connection, not a finding of fraud." className="mt-2 block text-xs text-amber-300">{r.related_count} possible match{r.related_count === 1 ? "" : "es"}</span>}
            </button>)}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 text-xs text-zinc-500"><span aria-live="polite">{result.total} matching report{result.total === 1 ? "" : "s"}</span>
              <nav aria-label="Reports pagination" className="flex flex-wrap items-center gap-1">
                <button className={pageButtonClass} disabled={paginationBusy || page <= 1} onClick={() => navigateToPage(1)}>First</button><button className={pageButtonClass} disabled={paginationBusy || page <= 1} onClick={() => navigateToPage(page - 1)}>Previous</button>
                <form className="inline-flex items-center gap-1 whitespace-nowrap" onSubmit={e => { e.preventDefault(); const value = (pageDraft ?? String(page)).trim(); const next = /^\d+$/.test(value) ? Number(value) : NaN; if (!Number.isSafeInteger(next) || next < 1 || next > pageCount) setInvalidPage(true); else navigateToPage(next); }}>
                  <label className="sr-only" htmlFor="scam-page-number">Page number</label><input id="scam-page-number" className="min-h-10 w-10 rounded-lg border border-white/10 bg-black/20 px-1 text-center text-base tabular-nums text-white outline-none focus:border-amber-300 disabled:opacity-30" inputMode="numeric" aria-invalid={invalidPage || undefined} disabled={paginationBusy || pageCount <= 1} value={pageDraft ?? String(page)} onChange={e => { setPageDraft(e.target.value); setInvalidPage(false); }} /><span>of {pageCount}</span>
                </form><button className={pageButtonClass} disabled={paginationBusy || page >= pageCount} onClick={() => navigateToPage(page + 1)}>Next</button><button className={pageButtonClass} disabled={paginationBusy || page >= pageCount} onClick={() => navigateToPage(pageCount)}>Last</button>
              </nav>{invalidPage && <p role="status" className="basis-full text-red-300">Enter a whole page number from 1 to {pageCount}.</p>}
            </div>
          </div>
          {selectedId && <div ref={detailsRef} role="region" aria-label="Report details" className="min-w-0 scroll-mt-24 self-start rounded-xl border border-white/10 bg-black/20 p-5 sm:p-6">
            {!details ? error ? <button className={secondary} onClick={() => void open(selectedId)}>Retry report</button> : <p className="text-sm text-zinc-500">Loading report...</p> : <>
              <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-sans text-lg font-semibold tabular-nums text-amber-300">{details.report.reference}</p><p className="mt-1 text-xs text-zinc-500">{stamp(details.report.created_at)} SAST</p></div><button className={secondary} disabled={busy} onClick={clearSelection}>Close</button></div>
              <dl className="my-5 grid gap-4 text-sm sm:grid-cols-2">{[["Contact", details.report.contact_name], ["Contact email", details.report.contact_email], ["Website", details.report.website], ["Telephone", details.report.reported_phone], ["Email", details.report.reported_email], ["Amount reported", details.report.amount_paid === null ? "-" : `R${Number(details.report.amount_paid).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`], ["Payment method", details.report.payment_method]].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs uppercase text-zinc-500">{label}</dt><dd className="mt-1 break-words text-zinc-200">{value || "-"}</dd></div>)}</dl>
              <p className="mb-5 whitespace-pre-wrap break-words text-sm leading-6 text-zinc-200">{details.report.description}</p>
              {details.evidence.length > 0 && <div className="mb-5 grid gap-3 sm:grid-cols-2" aria-label="Submitted evidence">{details.evidence.map((e, index) => <EvidencePreview key={e.id} id={e.id} number={index + 1} />)}</div>}
              <div className="flex flex-wrap items-center gap-3">{reviewed ? <span className="text-sm font-semibold text-emerald-300">Reviewed</span> : <button className={primary} disabled={busy} onClick={() => void save(true)}><ActionIcon name="check" />Mark as Reviewed</button>}</div>
              <label className="mt-5 block text-xs font-semibold uppercase text-zinc-500">Internal note<textarea className="mt-2 min-h-24 w-full rounded-xl border border-white/15 bg-black/30 p-3 text-sm font-normal normal-case text-white outline-none focus:border-amber-300" value={note} maxLength={3000} onChange={e => setNote(e.target.value)} placeholder="Optional" /></label>
              <button className={`mt-3 ${secondary}`} disabled={busy || (!note.trim() && hold === details.report.legal_hold)} onClick={() => void save()}>Save Changes</button>
              <details className="mt-5 border-t border-white/10 pt-4"><summary className="cursor-pointer text-sm font-semibold text-amber-300">History</summary>{details.historyLimited && <p className="mt-2 text-xs text-zinc-500">Latest 500 events. Download the report for its full history.</p>}{details.activity.map(a => <div key={a.id} className="mt-3 text-xs"><p className="text-zinc-500">{stamp(a.created_at)} SAST · {a.actor?.full_name ?? (a.actor_id ? "Authorised staff" : "Report submitted")}</p><p className="mt-1 whitespace-pre-wrap break-words">{historyLabel(a.action)}{a.note ? ` · ${a.note}` : ""}</p>{a.before_values?.status && a.after_values?.status && a.before_values.status !== a.after_values.status && <p className="mt-1 text-zinc-400">{legacyStatus(a.before_values.status)} to {legacyStatus(a.after_values.status)}</p>}</div>)}</details>
              <details className="mt-4 border-t border-white/10 pt-4"><summary className="cursor-pointer text-sm font-semibold text-amber-300">Advanced Options</summary><button className={`my-3 ${secondary}`} disabled={busy} onClick={() => void download()}>Download report</button><label className="flex items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-amber-300" checked={hold} onChange={e => setHold(e.target.checked)} />Keep this report and evidence</label><p className="mt-2 text-xs text-zinc-500">Protects these records from retention deletion. Changes are recorded in History.</p></details>
            </>}
          </div>}
        </div>
      </>}
  </section>;
}
