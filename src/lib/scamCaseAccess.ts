import type { SupabaseClient } from "@supabase/supabase-js";
import { requireActiveStaff } from "./supabase/serverAdmin";
import { hasPlatformOwnerBinding } from "./platformOwnerAccess";
import { privateVerificationResponse as reply } from "./verificationSecurity";

export type VerificationAccess = { canPreview: boolean; canManageLive: boolean };
export async function getVerificationAccess(client: SupabaseClient, profileId: string, userId: string): Promise<VerificationAccess> {
  const { data, error } = await client.rpc("verification_staff_access", { p_actor: profileId, p_user: userId });
  if (error) throw new Error("CASE_ACCESS_UNAVAILABLE");
  return { canPreview: data?.canPreview === true, canManageLive: data?.canManageLive === true };
}
export const canAccessScamDataset = (access: VerificationAccess, dataset: string) =>
  dataset === "preview" ? access.canPreview : dataset === "live" && access.canManageLive;
export async function requireScamCaseAccess(request: Request, dataset: "preview" | "live" | "either" = "live") {
  const auth = await requireActiveStaff(request);
  const denied = (error: Response) => ({ ...auth, error, owner: false, canPreview: false, canManageLive: false });
  if (auth.error || !auth.staffProfile || !auth.user || !auth.serviceClient) return denied(auth.error ?? reply({ error: "Please sign in." }, 401));
  if (process.env.BOOKING_VERIFICATION_PREVIEW_ENABLED !== "true") return denied(reply({ error: "This workspace is not available yet." }, 404));
  try {
    const access = await getVerificationAccess(auth.serviceClient, auth.staffProfile.id, auth.user.id);
    if (dataset === "either" ? !access.canPreview && !access.canManageLive : !canAccessScamDataset(access, dataset))
      return denied(reply({ error: "You do not have access to these reports." }, 403));
    return { ...auth, ...access, error: null, owner: hasPlatformOwnerBinding(auth.staffProfile, auth.user) };
  } catch { return denied(reply({ error: "Case access is temporarily unavailable." }, 503)); }
}
