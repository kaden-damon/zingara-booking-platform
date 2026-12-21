"use client";
import { useEffect, useState } from "react";
import { maintenanceSecondsRemaining } from "@/lib/maintenanceEstimate";

export default function MaintenanceCountdown({ enabledAt }: { enabledAt: string | null }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [enabledAt]);
  const seconds = now === null ? null : maintenanceSecondsRemaining(enabledAt, now);
  return <div className="mt-5 text-[#D8C36A]">
    {seconds === null ? <p className="text-sm">We will reopen as soon as maintenance is complete.</p>
      : seconds > 0 ? <><p className="text-xs uppercase tracking-wide">Estimated time remaining</p><p className="mt-1 text-3xl tabular-nums">{String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}</p></>
      : <p role="status" className="text-sm">Maintenance is taking a little longer than expected. Thank you for your patience. Bookings will reopen when maintenance is complete.</p>}
  </div>;
}
