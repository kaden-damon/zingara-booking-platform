"use client";

import { useState } from "react";

export default function GuestDepositLinkControl({ guestCount, busy, onCreate }: {
  guestCount: number;
  busy: boolean;
  onCreate: (guests: number) => void;
}) {
  const [guests, setGuests] = useState("");
  const quantity = Number(guests);
  return <div className="flex max-w-full flex-wrap items-end gap-2">
    <label className="grid gap-1 text-xs text-zinc-300">
      Guests requiring deposit
      <input type="number" min="1" max={guestCount} step="1" value={guests}
        onChange={event => setGuests(event.target.value)}
        className="w-24 rounded-lg border border-white/15 bg-black px-2 py-1.5 text-white" />
    </label>
    <button type="button" disabled={busy || !Number.isInteger(quantity) || quantity < 1 || quantity > guestCount}
      onClick={() => onCreate(quantity)}
      className="rounded-full border border-[#D8C36A]/40 px-3 py-1.5 text-xs font-semibold text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black focus-visible:outline-2 focus-visible:outline-[#D8C36A] disabled:opacity-50">
      {busy ? "Creating..." : "Create Deposit Link"}
    </button>
  </div>;
}
