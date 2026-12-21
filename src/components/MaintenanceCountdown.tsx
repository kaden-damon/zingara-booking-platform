"use client";
import { useEffect, useState } from "react";
import { maintenanceSecondsRemaining } from "@/lib/maintenanceEstimate";

export default function MaintenanceCountdown({ enabledAt, staff = false }: { enabledAt: string | null; staff?: boolean }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [enabledAt]);
  const seconds = now === null ? null : maintenanceSecondsRemaining(enabledAt, now);
  return <div className="mt-4 text-[#D8C36A]">
    {seconds === null ? <p className="text-sm">Normal access will resume when maintenance ends.</p>
      : seconds > 0 ? <><p className="text-xs uppercase tracking-wide">Estimated time remaining</p><p className={`mt-1 font-medium tabular-nums ${staff ? "text-sm" : "text-base"}`}>{String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}</p></>
      : <p role="status" className="text-sm">Maintenance is still in progress. Please check back shortly.</p>}
  </div>;
}
