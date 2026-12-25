import { requireScamCaseAccess } from "@/lib/scamCaseAccess";
import { enforceVerificationLimit, privateVerificationResponse as reply, readBoundedBody, sameOriginRequest } from "@/lib/verificationSecurity";
import { parseVerificationFeedback } from "@/lib/verificationManagement";
export const dynamic = "force-dynamic";
const action = "preview-feedback-submitted";
export async function GET(request: Request) {
  const auth = await requireScamCaseAccess(request, "preview");
  if (auth.error || !auth.serviceClient || !auth.staffProfile) return auth.error;
  const page = Number(new URL(request.url).searchParams.get("page") ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 100000) return reply({ error: "Please check the page number." }, 400);
  let query = auth.serviceClient.from("verification_module_activity").select("id,actor_id,reviewer:staff_profiles(full_name),detail,created_at", { count: "exact" }).eq("action", action);
  if (!auth.owner) query = query.eq("actor_id", auth.staffProfile.id);
  const { data, count, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).range((page - 1) * 25, page * 25 - 1);
  if (error) return reply({ error: "Feedback could not be loaded." }, 503);
  return reply({ owner: auth.owner, page, pageSize: 25, total: count ?? 0, rows: (data ?? []).map(row => {
    const person = Array.isArray(row.reviewer) ? row.reviewer[0] : row.reviewer;
    return { id: row.id, reviewer: person?.full_name ?? "Staff reviewer", section: row.detail.section, comment: row.detail.comment, createdAt: row.created_at };
  }) });
}
export async function POST(request: Request) {
  const auth = await requireScamCaseAccess(request, "preview");
  if (auth.error || !auth.serviceClient || !auth.staffProfile) return auth.error;
  if (!sameOriginRequest(request)) return reply({ error: "Please return to the private preview." }, 403);
  const limited = await enforceVerificationLimit(auth.serviceClient, request, "booking_verification_preview", 120, [auth.staffProfile.id]);
  if (limited) return limited;
  let body;
  try { body = parseVerificationFeedback(JSON.parse(new TextDecoder().decode(await readBoundedBody(request, 4096)))); }
  catch { return reply({ error: "Choose a section and enter up to 3,000 characters." }, 400); }
  const detail = { section: body.section, comment: body.comment };
  const { data, error } = await auth.serviceClient.from("verification_module_activity").upsert({ id: body.id, actor_id: auth.staffProfile.id, action, detail }, { onConflict: "id", ignoreDuplicates: true }).select("id");
  if (error) return reply({ error: "Feedback could not be saved. Keep your comment and retry." }, 503);
  if (!data?.length) {
    const { data: saved, error: readError } = await auth.serviceClient.from("verification_module_activity").select("actor_id,action,detail").eq("id", body.id).maybeSingle();
    if (readError) return reply({ error: "Please retry with the same comment." }, 503);
    if (!saved || saved.actor_id !== auth.staffProfile.id || saved.action !== action || saved.detail.section !== detail.section || saved.detail.comment !== detail.comment)
      return reply({ error: "This submission has already been saved. Refresh before sending another comment." }, 409);
  }
  return reply({ saved: true });
}
