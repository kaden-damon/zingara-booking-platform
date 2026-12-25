"use client";
import { useEffect, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
async function resource(file: string) {
  const session = await getSupabaseClient()?.auth.getSession();
  if (!session?.data.session) throw new Error("Please sign in again.");
  const response = await fetch(`/api/admin/verification-preview/resources?file=${encodeURIComponent(file)}`, { cache: "no-store", headers: { Authorization: `Bearer ${session.data.session.access_token}` } });
  if (!response.ok) throw new Error((await response.json()).error ?? "Resource unavailable.");
  return response.blob();
}
export default function VerificationGallery() {
  const [html, setHtml] = useState(""), [error, setError] = useState(""), [version, setVersion] = useState(0), [busy, setBusy] = useState(false);
  useEffect(() => { let active = true; const urls: string[] = [];
    (async () => {
      const blob = await resource("gallery.zip"), { default: JSZip } = await import("jszip"), zip = await JSZip.loadAsync(blob);
      const source = await zip.file("index.html")?.async("string"); if (!source) throw new Error("Gallery unavailable.");
      const doc = new DOMParser().parseFromString(source, "text/html");
      const images = new Map<string, string>();
      for (const image of Array.from(doc.querySelectorAll("img"))) {
        const file = image.getAttribute("src") ?? "", entry = zip.file(file); if (!entry || !file.endsWith(".png")) throw new Error("Gallery image unavailable.");
        let url = images.get(file);
        if (!url) { url = URL.createObjectURL(new Blob([await entry.async("arraybuffer")], { type: "image/png" })); urls.push(url); images.set(file, url); }
        image.setAttribute("src", url);
      }
      for (const link of Array.from(doc.querySelectorAll("a"))) {
        const href = link.getAttribute("href") ?? "", url = images.get(href);
        if (url) { link.href = url; link.target = "_blank"; link.rel = "noopener"; }
        else if (href.startsWith("#")) link.setAttribute("href", `about:srcdoc${href}`);
      }
      const policy = doc.createElement("meta"); policy.httpEquiv = "Content-Security-Policy"; policy.content = "default-src 'none'; style-src 'unsafe-inline'; img-src blob: data:; base-uri 'none'; form-action 'none'"; doc.head.prepend(policy);
      if (active) setHtml("<!doctype html>" + doc.documentElement.outerHTML); else urls.forEach(url => URL.revokeObjectURL(url));
    })().catch(e => { if (active) setError(e.message); });
    return () => { active = false; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [version]);
  async function download(file: string, name: string) {
    setBusy(true); setError(""); try { const blob = await resource(file), url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
    catch (e) { setError(e instanceof Error ? e.message : "Download unavailable."); } finally { setBusy(false); }
  }
  return <section className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><h1 className="font-serif text-2xl text-white">Preview Gallery</h1><div className="flex flex-wrap gap-2">
    <button disabled={busy} className="min-h-10 rounded-full bg-amber-300 px-4 text-sm font-semibold text-black disabled:opacity-40" onClick={() => void download("Booking-Ticket-Verification.pdf", "Booking-Ticket-Verification.pdf")}>Download PDF</button>
    <button disabled={busy} className="min-h-10 rounded-full border border-white/15 px-4 text-sm text-zinc-200 disabled:opacity-40" onClick={() => void download("gallery.zip", "Booking-Ticket-Verification-Preview.zip")}>Download screenshots</button></div></div>
    {error && <p role="alert" className="text-sm text-red-200">{error}</p>}{html ? <iframe title="Approved screenshot gallery" sandbox="allow-same-origin allow-popups allow-downloads" srcDoc={html} className="h-[75vh] min-h-96 w-full border-0" />
      : error ? <button className="min-h-10 rounded-full border border-white/15 px-4 text-sm" onClick={() => { setError(""); setVersion(n => n + 1); }}>Retry gallery</button> : <p role="status" className="text-sm text-zinc-500">Loading gallery...</p>}
  </section>;
}
