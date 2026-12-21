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
  return <div className="mt-4 text-[#D8C36A]">
    {seconds === null ? <p className="text-sm">Normal access will resume when maintenance ends.</p>
      : seconds > 0 ? <><p className="text-xs uppercase tracking-wide">Estimated time remaining</p><p className="mt-1 text-4xl font-semibold tabular-nums sm:text-5xl">{String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}</p></>
      : <p role="status" className="text-sm">Maintenance is still in progress. Please check back shortly.</p>}
  </div>;
}
