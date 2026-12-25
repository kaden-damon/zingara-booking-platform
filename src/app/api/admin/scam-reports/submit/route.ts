import { requireScamCaseAccess } from "@/lib/scamCaseAccess";
import { handleScamSubmission } from "@/lib/scamSubmissionHandler";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const auth = await requireScamCaseAccess(request);
  if (auth.error || !auth.staffProfile) return auth.error;
  return handleScamSubmission(request, auth.staffProfile.id);
}
