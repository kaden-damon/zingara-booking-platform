"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { fetchSupabaseApi } from "@/lib/supabase/apiClient";
import VerificationAccessManagement from "./VerificationAccessManagement";
type Settings = { owner: boolean; activationApproved: boolean; settings: { public_enabled: boolean; retention_approved: boolean; retention_months: number; notification_templates_approved: boolean };
  access: Array<{ staff_profile_id: string }>; previewAccess: Array<{ staff_profile_id: string }>; privacyNotice: string; retentionProposal: string;
  notification: { enabled: boolean; subject: string; message: string; to: string[]; cc: string[] } };
const button = "rounded-full border border-[#D8C36A]/40 px-4 py-2 text-sm text-[#E1CE82] disabled:opacity-40 hover:bg-white/5";
export default function VerificationModuleControl() {
  const [data, setData] = useState<Settings | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [templates, setTemplates] = useState<Array<{ subject: string; html: string }>>([]);
  const [accessOpen, setAccessOpen] = useState(false);
  async function refresh() { setData(await fetchSupabaseApi<Settings>("/api/admin/verification-module", { cache: "no-store" })); }
  useEffect(() => { let active = true; fetchSupabaseApi<Settings>("/api/admin/verification-module", { cache: "no-store" }).then(d => { if (active) setData(d); }).catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, []);
  async function save(body: unknown) {
    setBusy(true); setError(""); try { await fetchSupabaseApi("/api/admin/verification-module", { method: "PATCH", body }); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "The setting could not be saved."); } finally { setBusy(false); }
  }
  return <section className="border-y border-[#D8C36A]/25 py-5 text-sm text-zinc-300">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold text-white">Booking Verification &amp; Scam Reports</h2><Link href="/admin/verification-preview" className={button}>Management preview</Link></div>
    <p role="alert" className="mt-3 text-red-200">{error}</p>
    {data && <><label className="my-4 flex items-center gap-3"><input type="checkbox" className="size-5 accent-[#D8C36A]" checked={data.settings.public_enabled} disabled={busy || !data.owner || (!data.activationApproved && !data.settings.public_enabled)} onChange={e => void save({ publicEnabled: e.target.checked })} />Public verification and scam reporting</label>
      {!data.activationApproved && <p className="text-xs text-[#E1CE82]">Public activation is locked pending management sign-off and verified release approval.</p>}
      {data.owner && <p className="my-4"><button className={button} disabled={busy} onClick={() => void save({ action: "clear-expired-sessions" })}>Clear expired verification records</button><span className="mt-2 block text-xs text-zinc-400">Only codes and sessions expired for over 24 hours. No case, evidence or booking is deleted.</span></p>}
      <details className="mt-4"><summary className="cursor-pointer text-[#E1CE82]">Notifications, privacy and retention approval</summary><div className="mt-3 space-y-3"><p>Notifications: OFF. Templates require approval.</p><p>TO: {data.notification.to.join(", ")}<br />CC: {data.notification.cc.join(", ")}</p><p><strong>{data.notification.subject}</strong><br />{data.notification.message}</p><p>{data.privacyNotice}</p><p>{data.retentionProposal}</p><p className="text-xs text-zinc-400">Legal holds are managed on each case. No automatic evidence deletion is enabled.</p></div></details>
      <button className={`my-4 ${button}`} disabled={busy} onClick={async () => { setBusy(true); setError("");
        try { const result = await fetchSupabaseApi<{ templates: Array<{ subject: string; html: string }> }>("/api/admin/verification-module?templates=true", { cache: "no-store" }); setTemplates(result.templates); }
        catch (e) { setError(e instanceof Error ? e.message : "Email previews could not be loaded."); } finally { setBusy(false); }
      }}>Preview emails</button>
      {templates.map(t => <details key={t.subject} className="my-3"><summary className="cursor-pointer text-[#E1CE82]">{t.subject}</summary><iframe sandbox="" title={t.subject} srcDoc={t.html} className="mt-3 h-[650px] w-full border-0" /></details>)}
      {data.owner && <details className="mt-4" onToggle={e => setAccessOpen(e.currentTarget.open)}><summary className="cursor-pointer text-[#E1CE82]">Staff access</summary>{accessOpen && <div className="mt-3"><VerificationAccessManagement /></div>}</details>}
    </>}
  </section>;
}
