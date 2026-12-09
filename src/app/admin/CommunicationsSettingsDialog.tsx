"use client";

import { useEffect, useRef, type ReactNode } from "react";

export default function CommunicationsSettingsDialog({ title, onClose, children }: {
  title: string; onClose: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={(event) => { event.preventDefault(); onClose(); }}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-4xl overflow-auto rounded-lg border border-[#D8C36A]/35 bg-zinc-950 p-4 text-white shadow-2xl backdrop:bg-black/80 sm:p-5">
    <div className="mb-4 flex items-center justify-between gap-3 border-b border-white/10 pb-3">
      <h3 className="text-base font-semibold">{title}</h3>
      <button type="button" onClick={onClose} className="min-h-10 rounded-full border border-white/15 px-4 text-sm text-zinc-200 hover:border-[#D8C36A] focus-visible:ring-2 focus-visible:ring-[#D8C36A]">Close</button>
    </div>
    {children}
  </dialog>;
}
