import type { Metadata } from "next";
import { notFound } from "next/navigation";
import FraudReportsWorkspace from "../FraudReportsWorkspace";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Zingara Management Preview", robots: { index: false, follow: false, noarchive: true } };
export default function ManagementPreviewPage() {
  if (process.env.BOOKING_VERIFICATION_PREVIEW_ENABLED !== "true") notFound();
  return <main className="min-h-screen bg-black px-5 py-8 text-white sm:px-8"><div className="mx-auto max-w-6xl"><FraudReportsWorkspace /></div></main>;
}
