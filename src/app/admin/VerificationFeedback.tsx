"use client";
import { useEffect, useRef, useState } from "react";
import { fetchSupabaseApi } from "@/lib/supabase/apiClient";
import { verificationReviewSections } from "@/lib/verificationManagement";
type FeedbackPage = { owner: boolean; total: number; pageSize: number; rows: Array<{ id: string; reviewer: string; section: string; comment: string; createdAt: string }> };
const button = "min-h-10 rounded-full border border-white/15 px-4 text-sm text-zinc-200 hover:border-amber-300/50 disabled:opacity-40";
export default function VerificationFeedback() {
  const [section, setSection] = useState("guest"), [comment, setComment] = useState(""), [page, setPage] = useState(1), [version, setVersion] = useState(0);
  const [data, setData] = useState<FeedbackPage | null>(null), [error, setError] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState(false);
  const submission = useRef("");
  useEffect(() => { let active = true;
    fetchSupabaseApi<FeedbackPage>(`/api/admin/verification-preview/feedback?page=${page}`, { cache: "no-store" }).then(result => { if (active) setData(result); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [page, version]);
  return <section className="space-y-5 font-sans text-sm text-zinc-200"><h1 className="font-serif text-2xl text-white">Feedback</h1>
    <form onSubmit={async e => { e.preventDefault(); if (busy) return; setBusy(true); setError(""); setMessage("");
      try { submission.current ||= crypto.randomUUID(); await fetchSupabaseApi("/api/admin/verification-preview/feedback", { method: "POST", body: { id: submission.current, section, comment } });
        submission.current = ""; setComment(""); setMessage("Feedback saved."); setPage(1); setVersion(n => n + 1);
      } catch (e) { setError(e instanceof Error ? e.message : "Feedback could not be saved."); } finally { setBusy(false); }
    }} className="max-w-2xl space-y-4">
      <label className="block">Section<select className="mt-2 block w-full rounded-lg border border-white/15 bg-zinc-950 py-2 pl-3 pr-8 text-white" value={section} onChange={e => setSection(e.target.value)}>{verificationReviewSections.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
      <label className="block">Comments or suggestions<textarea required maxLength={3000} rows={4} className="mt-2 block w-full rounded-xl border border-white/15 bg-black/20 p-3 text-white focus:border-amber-300" value={comment} onChange={e => setComment(e.target.value)} /></label>
      <button type="submit" disabled={busy || !comment.trim()} className="min-h-10 rounded-full bg-amber-300 px-4 font-semibold text-black disabled:opacity-40">{busy ? "Saving..." : "Submit feedback"}</button>
    </form>
    {error && <p role="alert" className="text-red-200">{error}</p>}{message && <p role="status" className="text-emerald-300">{message}</p>}
    <h2 className="font-sans text-base font-semibold text-white">{data?.owner ? "All feedback" : "Your feedback"}</h2>
    {!data ? <p className="text-zinc-500">Loading feedback...</p> : !data.rows.length ? <p className="text-zinc-500">No feedback yet.</p> : data.rows.map(row => <article key={row.id} className="border-b border-white/10 pb-4"><p className="text-xs text-zinc-400">{row.reviewer} · {new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg" }).format(new Date(row.createdAt))} SAST · {verificationReviewSections.find(([key]) => key === row.section)?.[1] ?? row.section}</p><p className="mt-2 whitespace-pre-wrap break-words">{row.comment}</p></article>)}
    {data && data.total > 25 && <nav aria-label="Feedback pages" className="flex items-center gap-3"><button className={button} disabled={page <= 1} onClick={() => setPage(n => n - 1)}>Previous</button><span>{page} of {Math.ceil(data.total / data.pageSize)}</span><button className={button} disabled={page * data.pageSize >= data.total} onClick={() => setPage(n => n + 1)}>Next</button></nav>}
  </section>;
}
