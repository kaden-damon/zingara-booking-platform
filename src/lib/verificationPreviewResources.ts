import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import JSZip from "jszip";
type ResourceManifest = { gallerySha256: string; guideSha256: string; entries: string[] };
let bundle: Promise<{ zipBytes: Buffer; guide: Buffer; zip: JSZip; manifest: ResourceManifest }> | undefined;
async function loadBundle() {
  bundle ??= (async () => {
    const folder = path.join(process.cwd(), "private", "verification-preview");
    const manifest: ResourceManifest = JSON.parse(await readFile(path.join(folder, "resources.json"), "utf8"));
    const zipBytes = await readFile(path.join(folder, "gallery.zip")), guide = await readFile(path.join(folder, "Booking-Ticket-Verification.pdf"));
    const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
    if (hash(zipBytes) !== manifest.gallerySha256 || hash(guide) !== manifest.guideSha256) throw new Error("PREVIEW_RESOURCE_INTEGRITY");
    return { zipBytes, guide, zip: await JSZip.loadAsync(zipBytes), manifest };
  })();
  return bundle;
}
export async function readVerificationPreviewResource(filename: string) {
  if (!/^[A-Za-z0-9_.-]{1,120}$/.test(filename)) return null;
  const files = await loadBundle();
  if (filename === "gallery.zip") return { bytes: files.zipBytes, type: "application/zip" };
  if (filename === "Booking-Ticket-Verification.pdf") return { bytes: files.guide, type: "application/pdf" };
  if (!files.manifest.entries.includes(filename)) return null;
  const entry = files.zip.file(filename);
  if (!entry) throw new Error("PREVIEW_RESOURCE_MISSING");
  return { bytes: await entry.async("nodebuffer"), type: filename.endsWith(".png") ? "image/png" : filename.endsWith(".html") ? "text/html; charset=utf-8" : "application/json" };
}
