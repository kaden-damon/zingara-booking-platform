import type { SupabaseClient } from "@supabase/supabase-js";
import { requireActiveStaff } from "./supabase/serverAdmin";
import { hasPlatformOwnerBinding } from "./platformOwnerAccess";
import { privateVerificationResponse as reply } from "./verificationSecurity";

export async function hasScamCaseAccess(client: SupabaseClient, profileId: string) {
  const { data, error } = await client.from("scam_case_access").select("staff_profile_id").eq("staff_profile_id", profileId).maybeSingle();
  if (error) throw new Error("CASE_ACCESS_UNAVAILABLE");
  return Boolean(data);
}
export async function requireScamCaseAccess(request: Request) {
  const auth = await requireActiveStaff(request);
  const denied = (error: Response) => ({ ...auth, error, owner: false });
  if (auth.error || !auth.staffProfile || !auth.user || !auth.serviceClient) return denied(auth.error ?? reply({ error: "Please sign in." }, 401));
  if (process.env.BOOKING_VERIFICATION_PREVIEW_ENABLED !== "true") return denied(reply({ error: "This workspace is not available yet." }, 404));
  try {
    if (!await hasScamCaseAccess(auth.serviceClient, auth.staffProfile.id)) return denied(reply({ error: "You do not have access to these cases." }, 403));
    return { ...auth, error: null, owner: hasPlatformOwnerBinding(auth.staffProfile, auth.user) };
  } catch { return denied(reply({ error: "Case access is temporarily unavailable." }, 503)); }
}
