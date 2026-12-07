import Link from "next/link";
import BookingFinancialDocuments from "../components/BookingFinancialDocuments";

export default async function BookingDocumentsPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <main className="min-h-dvh bg-[#090909] px-5 py-12 text-white"><div className="mx-auto max-w-xl">
    <p className="mb-3 text-sm font-semibold text-[#D8C36A]">ZINGARA</p><h1 className="mb-8 text-3xl">Your documents</h1>
    {token ? <BookingFinancialDocuments token={token} /> : <Link className="inline-flex rounded-full border border-[#D8C36A] px-5 py-3 text-[#D8C36A]" href="/find-booking">Find My Booking</Link>}
    {token && <Link className="mt-6 inline-block text-sm text-[#D8C36A] underline" href="/find-booking">Find My Booking</Link>}
  </div></main>;
}
