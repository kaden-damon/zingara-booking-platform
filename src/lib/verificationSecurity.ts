import { createHash, createHmac, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getRateLimitIdentity } from "./rateLimit";

export const verificationCookie = "zingara-verification";
export function verificationEnabled() { return process.env.BOOKING_VERIFICATION_ENABLED === "true"; }
export const hashVerificationToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const newVerificationToken = () => randomBytes(32).toString("base64url");
export function hashVerificationCode(id: string, code: string) {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Verification is unavailable.");
  return createHmac("sha256", secret).update(`zingara-verification-v1:${id}:${code}`).digest("hex");
}
export function privateVerificationResponse(data: unknown, status = 200, headers: HeadersInit = {}) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow, noarchive", ...headers } });
}
export function sameOriginRequest(request: Request) {
  const origin = request.headers.get("origin");
  // Self-hosted Next may reconstruct request.url as localhost. Never trust Host
  // or forwarded host as the authority for a security-sensitive browser origin.
  const allowed = new Set(["https://book.zingara.co.za"]);
  for (const value of [process.env.NEXT_PUBLIC_SITE_URL, process.env.NEXT_PUBLIC_APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined]) {
    if (!value) continue;
    try { const url = new URL(value);
      if (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) allowed.add(url.origin);
    } catch { /* A malformed deployment setting must not open the origin guard. */ }
  }
  if (process.env.NODE_ENV !== "production") {
    const url = new URL(request.url);
    if (["localhost", "127.0.0.1"].includes(url.hostname)) allowed.add(url.origin);
  }
  return origin !== null && allowed.has(origin);
}
export async function readBoundedBody(request: Request, maximum: number) {
  if (Number(request.headers.get("content-length")) > maximum) throw new Error("BODY_TOO_LARGE");
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = []; let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maximum) { await reader.cancel(); throw new Error("BODY_TOO_LARGE"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  return body;
}
export async function enforceVerificationLimit(client: SupabaseClient, request: Request, scope: string, limit: number, parts: string[] = []) {
  // Reuse the durable limiter, but never fail open for ownership/evidence access.
  const { data, error } = await client.rpc("check_platform_rate_limit", {
    p_identity: hashVerificationToken(getRateLimitIdentity(request, ...parts)),
    p_limit: limit, p_scope: scope, p_window_seconds: 300,
  });
  if (error || !data) return privateVerificationResponse({ error: "Verification is temporarily unavailable. Please try again shortly." }, 503);
  const decision = Array.isArray(data) ? data[0] : data;
  if (decision.allowed !== true) return privateVerificationResponse({ error: "Please wait a few minutes before trying again." }, 429, { "Retry-After": String(Math.max(1, Number(decision.retry_after_seconds) || 300)) });
  return null;
}
