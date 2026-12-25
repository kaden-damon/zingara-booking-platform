import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { verificationEnabled } from "@/lib/verificationSecurity";
import { getServiceClient } from "@/lib/supabase/serverAdmin";
import VerificationExperience from "./VerificationExperience";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Verify Your Booking | Zingara", robots: { index: false, follow: false } };
export default async function VerifyPage() {
  if (!verificationEnabled()) notFound();
  const client = getServiceClient();
  if (!client) notFound();
  const { data, error } = await client.from("verification_module_settings").select("public_enabled").eq("id", true).single();
  if (error || !data.public_enabled) notFound();
  return <main className="min-h-screen bg-black px-5 py-10 sm:py-14"><VerificationExperience /></main>;
}
