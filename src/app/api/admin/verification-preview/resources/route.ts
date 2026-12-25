import { requireScamCaseAccess } from "@/lib/scamCaseAccess";
import { readVerificationPreviewResource } from "@/lib/verificationPreviewResources";
import { privateVerificationResponse as reply } from "@/lib/verificationSecurity";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const auth = await requireScamCaseAccess(request, "preview");
  if (auth.error) return auth.error;
  const filename = new URL(request.url).searchParams.get("file") ?? "";
  try {
    const resource = await readVerificationPreviewResource(filename);
    if (!resource) return reply({ error: "Resource not found." }, 404);
    return new Response(new Uint8Array(resource.bytes), { headers: { "Content-Type": resource.type, "Content-Length": String(resource.bytes.length),
      "Content-Disposition": `${filename.endsWith(".zip") ? "attachment" : "inline"}; filename="${filename}"`,
      "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow, noarchive", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src blob: data:; base-uri 'none'; frame-ancestors 'none'; sandbox" } });
  } catch { return reply({ error: "Preview resources could not be loaded. Please retry." }, 503); }
}
export async function HEAD(request: Request) {
  const response = await GET(request);
  return new Response(null, { status: response.status, headers: response.headers });
}
