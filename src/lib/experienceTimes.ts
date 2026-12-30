import type { DemoVenueSettings } from "./zingaraDemo";

export type ExperienceLocation = "cape-town" | "johannesburg";
export type CustomerExperienceTimes = {
  canapesServed?: string;
  groundsOpen: string;
  guestSeating: string;
  showStarts: string;
};

const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

// Guest display only. The scheduled reminder keeps its configured lead time.
export function getNyeExperienceTimes(date: string, location: ExperienceLocation | null): CustomerExperienceTimes | null {
  if (date !== "2026-12-31" || !location) return null;
  return {
    groundsOpen: "18:00", guestSeating: "19:00", showStarts: "20:00",
    ...(location === "cape-town" ? { canapesServed: "18:00 to 19:00" } : {}),
  };
}

export function isValidExperienceTimes(times: CustomerExperienceTimes) {
  if (
    !timePattern.test(times.groundsOpen) ||
    !timePattern.test(times.guestSeating) ||
    !timePattern.test(times.showStarts)
  ) {
    return false;
  }

  return (
    times.groundsOpen < times.guestSeating &&
    times.guestSeating < times.showStarts
  );
}

export function getCustomerExperienceTimes(
  settings: DemoVenueSettings,
  location: ExperienceLocation | null | undefined,
) {
  if (!location) return null;

  const times = settings.operationalSettings.customerExperienceTimes[location];

  if (!times || !isValidExperienceTimes(times)) return null;
  return {
    groundsOpen: times.groundsOpen,
    guestSeating: times.guestSeating,
    showStarts: times.showStarts,
    ...(location === "cape-town" && times.groundsOpen <= "17:30" && times.guestSeating >= "18:30"
      ? { canapesServed: "17:30 to 18:30" }
      : {}),
  };
}

export function getCustomerExperienceScheduleRows(times: CustomerExperienceTimes) {
  return [
    ["Grounds Open", times.groundsOpen],
    ...(times.canapesServed ? [["Canapés served", times.canapesServed]] : []),
    ["Guest Seating", times.guestSeating],
    ["Show Starts", times.showStarts],
  ];
}

export function getExperienceLocation(
  value: string | null | undefined,
): ExperienceLocation | null {
  const normalized = value?.trim().toLowerCase() ?? "";

  if (normalized.includes("johannesburg") || normalized === "jhb") {
    return "johannesburg";
  }

  if (normalized.includes("cape town") || normalized === "cape-town" || normalized === "cpt") {
    return "cape-town";
  }

  return null;
}

export function formatCustomerExperienceSchedule(
  times: CustomerExperienceTimes,
) {
  return [
    "YOUR EVENING",
    ...getCustomerExperienceScheduleRows(times).map(([label, value]) => `${label}${label === "Canapés served" ? ": " : " — "}${value}`),
    "Please arrive after grounds open and allow sufficient time to be seated before the show begins.",
  ].join("\n");
}
