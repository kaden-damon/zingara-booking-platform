import sharp from "sharp";
import { createHash } from "node:crypto";
import { detectStaffIssueMediaType, sanitizeStaffIssueFilename } from "./staffIssueMedia";

export const scamEvidenceBucket = "scam-report-evidence";
export const scamEvidenceMaxBytes = 4 * 1024 * 1024;
export async function prepareScamEvidence(bytes: Uint8Array, filename: string, declared: string) {
  const type = detectStaffIssueMediaType(bytes);
  if (!bytes.length || bytes.length > scamEvidenceMaxBytes || !["image/jpeg", "image/png", "image/webp"].includes(type ?? "") || type !== declared)
    throw new Error("Choose a JPEG, PNG or WebP image smaller than 4 MB.");
  const decoder = sharp(bytes, { limitInputPixels: 12_000_000, failOn: "warning", animated: false });
  const metadata = await decoder.metadata();
  if (!metadata.width || !metadata.height || (metadata.pages ?? 1) > 1 || metadata.width > 6000 || metadata.height > 6000)
    throw new Error("Choose a single image no larger than 6000 pixels on either side.");
  // Only a bounded, decoded/re-encoded, metadata-free PNG is displayed in Admin.
  const preview = await decoder.rotate().resize({ width: 1800, height: 1800, fit: "inside", withoutEnlargement: true }).png().timeout({ seconds: 5 }).toBuffer();
  return { type: type!, filename: sanitizeStaffIssueFilename(filename).replace(/[<>"'`]/g, "-").slice(0, 160) || "evidence", preview,
    sha256: createHash("sha256").update(bytes).digest("hex") };
}
