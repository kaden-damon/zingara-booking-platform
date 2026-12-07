import type { Metadata } from "next";
export const metadata: Metadata = { title: "Your Documents | Zingara", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default function DocumentLayout({ children }: { children: React.ReactNode }) { return children; }
