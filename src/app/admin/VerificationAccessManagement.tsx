"use client";
import { useEffect, useState } from "react";
import { fetchSupabaseApi } from "@/lib/supabase/apiClient";
type StaffAccess = { id: string; name: string; canPreview: boolean; canManageLive: boolean; owner: boolean };
export default function VerificationAccessManagement() {
  const [staff, setStaff] = useState<StaffAccess[] | null>(null), [pending, setPending] = useState("");
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  useEffect(() => { let active = true;
    fetchSupabaseApi<{ staff: StaffAccess[] }>("/api/admin/verification-module?staff=true", { cache: "no-store" })
      .then(data => { if (active) setStaff(data.staff); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  async function change(person: StaffAccess, scope: "preview" | "live", grant: boolean) {
    if (pending) return; setPending(person.id); setError(""); setMessage("");
    try {
      await fetchSupabaseApi("/api/admin/verification-module", { method: "PATCH", body: { target: person.id, scope, grant } });
      setStaff(rows => rows?.map(row => row.id === person.id ? { ...row, [scope === "preview" ? "canPreview" : "canManageLive"]: grant } : row) ?? null);
      setMessage("Access updated.");
    } catch (e) { setError(e instanceof Error ? e.message : "Access could not be saved."); } finally { setPending(""); }
  }
  return <section aria-label="Access Management" className="font-sans text-sm text-zinc-200">
    <h2 className="font-sans text-base font-semibold text-white">Access Management</h2>
    <p className="my-3 text-xs text-zinc-400">Preview access includes fictional records only. Manage Scam Reports includes genuine reports and evidence. Staff roles stay unchanged.</p>
    {error && <p role="alert" className="my-3 text-red-200">{error}</p>}{message && <p role="status" className="my-3 text-emerald-300">{message}</p>}
    {!staff ? <p className="text-zinc-500">{error ? "Access is unavailable." : "Loading staff..."}</p> : <div className="overflow-x-auto"><table className="w-full text-left text-xs">
      <thead><tr className="border-b border-white/15 text-zinc-400"><th className="py-3 pr-4 font-medium">Staff member</th><th className="px-3 py-3 text-center font-medium">Preview Access</th><th className="px-3 py-3 text-center font-medium">Manage Scam Reports</th></tr></thead>
      <tbody>{staff.map(person => <tr key={person.id} className="border-b border-white/10"><td className="py-3 pr-4">{person.name}</td>{(["preview", "live"] as const).map(scope => <td key={scope} className="px-3 py-3 text-center"><input type="checkbox" className="size-5 rounded accent-amber-300" aria-label={`${scope === "preview" ? "Preview Access" : "Manage Scam Reports"}: ${person.name}`} checked={scope === "preview" ? person.canPreview : person.canManageLive} disabled={Boolean(pending) || person.owner} onChange={e => void change(person, scope, e.currentTarget.checked)} /></td>)}</tr>)}</tbody>
    </table></div>}
  </section>;
}
