import {
  getCustomerExperienceTimes,
  getCustomerExperienceScheduleRows,
  type CustomerExperienceTimes,
  type ExperienceLocation,
} from "@/lib/experienceTimes";
import type { DemoVenueSettings } from "@/lib/zingaraDemo";

export default function YourEvening({
  compact = false,
  className = "",
  location,
  settings,
  times: suppliedTimes,
}: {
  compact?: boolean;
  className?: string;
  location?: ExperienceLocation | null;
  settings?: DemoVenueSettings;
  times?: CustomerExperienceTimes | null;
}) {
  const times = suppliedTimes ?? (settings ? getCustomerExperienceTimes(settings, location) : null);

  if (!times) return null;

  return (
    <section
      aria-label="Your Evening"
      className={`rounded-2xl border border-[#D8C36A]/30 bg-black/35 ${compact ? "p-3" : "p-4 sm:p-5"} ${className}`}
    >
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#D8C36A]">
        Your Evening
      </p>
      <dl className={`mt-3 grid grid-cols-1 gap-2 ${times.canapesServed ? "min-[390px]:grid-cols-2 lg:grid-cols-4" : "min-[390px]:grid-cols-3"}`}>
        {getCustomerExperienceScheduleRows(times).map(([label, value]) => (
          <div key={label}>
            <dt className={`text-[0.62rem] font-semibold uppercase tracking-[0.12em] ${label === "Show Starts" ? "text-[#D8C36A]" : "text-zinc-500"}`}>
              {label}
            </dt>
            <dd className={`mt-1 ${label === "Show Starts" ? "text-lg font-bold text-[#F2D66C]" : "font-semibold text-white"}`}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
