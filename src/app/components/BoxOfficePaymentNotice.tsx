"use client";
import { useEffect, useRef, useState } from "react";
import { standardPaymentAndGratuity } from "@/lib/guestDisclosures";

export default function BoxOfficePaymentNotice() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const previousFocus = trigger.current;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
      if (event.key === "Tab") {
        const items = dialog.current?.querySelectorAll<HTMLElement>("a[href],button");
        const first = items?.[0], last = items?.[items.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("keydown", close); previousFocus?.focus(); };
  }, [open]);
  return <>
    <button ref={trigger} type="button" onClick={() => setOpen(true)} className="mt-3 rounded-full border border-[#D8C36A]/50 px-4 py-2 text-sm font-semibold text-[#F2D66C] focus-visible:outline-2 focus-visible:outline-[#D8C36A]">Pay in full upfront?</button>
    {open && <div className="fixed inset-0 z-[100] grid place-items-center bg-black/80 p-4" onClick={() => setOpen(false)}>
      <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="box-office-payment-title" onClick={event => event.stopPropagation()} className="w-full max-w-md rounded-lg border border-[#D8C36A]/50 bg-[#080808] p-5 text-white shadow-xl">
        <h2 id="box-office-payment-title" className="text-lg font-semibold text-[#F2D66C]">Box Office</h2>
        <p className="mt-3 text-sm leading-6">{standardPaymentAndGratuity.upfront}</p>
        <div className="mt-4 flex flex-wrap gap-3 text-sm text-[#F2D66C]"><a href="mailto:boxoffice@zingara.co.za">boxoffice@zingara.co.za</a><a href="tel:+27218910448">021 891 0448</a></div>
        <button type="button" autoFocus onClick={() => setOpen(false)} className="mt-5 rounded-full border border-[#D8C36A]/50 px-4 py-2 text-sm font-semibold text-[#F2D66C] focus-visible:outline-2 focus-visible:outline-[#D8C36A]">Close</button>
      </section>
    </div>}
  </>;
}
