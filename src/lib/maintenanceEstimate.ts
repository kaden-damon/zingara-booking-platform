export const maintenanceEstimateMs = 30 * 60 * 1000;
export function maintenanceSecondsRemaining(enabledAt: string | null, now: number) {
  const started = enabledAt ? Date.parse(enabledAt) : NaN;
  return Number.isFinite(started) ? Math.max(0, Math.ceil((started + maintenanceEstimateMs - now) / 1000)) : null;
}
