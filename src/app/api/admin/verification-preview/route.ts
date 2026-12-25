import { requireScamCaseAccess } from "@/lib/scamCaseAccess";
import { handleBookingVerification } from "@/lib/bookingVerificationHandler";
import { privateVerificationResponse as reply } from "@/lib/verificationSecurity";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const auth = await requireScamCaseAccess(request, "preview");
  if (auth.error || !auth.serviceClient) return auth.error;
  const { data, error } = await auth.serviceClient.from("booking_verification_preview_records").select("fixture_key,record").order("fixture_key");
  if (error) return reply({ error: "Preview records could not be loaded." }, 503);
  return reply({ fixtures: (data ?? []).map(row => ({ key: row.fixture_key, reference: row.record.reference,
    email: row.record.contact, ticket: row.record.tickets[0]?.ticket_code, venue: row.record.venue })) });
}
export async function POST(request: Request) {
  const auth = await requireScamCaseAccess(request, "preview");
  if (auth.error || !auth.staffProfile) return auth.error;
  return handleBookingVerification(request, auth.staffProfile.id);
}
