import { handleScamSubmission } from "@/lib/scamSubmissionHandler";
export const dynamic = "force-dynamic";
export async function POST(request: Request) { return handleScamSubmission(request); }
