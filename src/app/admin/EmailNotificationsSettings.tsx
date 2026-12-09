"use client";

import { useCallback, useEffect, useState } from "react";
import { getAdminAuthSession } from "@/lib/supabase/auth";
import AdminOnOffSwitch from "./AdminOnOffSwitch";
import CommunicationsSettingsDialog from "./CommunicationsSettingsDialog";

type PersonalSetting = {
  description: string;
  enabled: boolean;
  key:
    | "staff-issue-resolution"
    | "management-standard-booking-reviews"
    | "management-corporate-booking-reviews"
    | "daily-review-summary"
    | "daily-booking-review"
    | "daily-waitlist-reminder"
    | "new-waitlist-enquiry"
    | "secret-guest-list";
  label: string;
  mode: "personal";
};

type Recipient = { email: string; id: string; name: string };
type StaffOption = Recipient & { venueScope: string[] };
type ManagementSetting = {
  cc: Recipient[];
  emailEvents: {
    confirmed: boolean;
    declined: boolean;
  } | null;
  enabled: boolean;
  key:
    | "attendance-confirmations"
    | "corporate-enquiry"
    | "daily-waitlist-reminder"
    | "invoice-request-reminders"
    | "new-review-alert"
    | "new-waitlist-enquiry"
    | "secret-guest-list";
  to: Recipient[];
};
type Payload = {
  bookingExperienceFeedback: { enabled: boolean; status: string } | null;
  canManageOrganisation: boolean;
  management: ManagementSetting[];
  personal: PersonalSetting[];
  staffOptions: StaffOption[];
};

const workflowCopy: Record<
  ManagementSetting["key"],
  { description: string; label: string }
> = {
  "attendance-confirmations": {
    description: "Emails selected Box Office staff when a guest responds.",
    label: "Attendance Confirmations",
  },
  "corporate-enquiry": {
    description: "Alerts the responsible team when a new Corporate enquiry arrives.",
    label: "New Corporate Enquiries",
  },
  "daily-waitlist-reminder": {
    description: "Sends the morning summary of outstanding Waitlist enquiries.",
    label: "Daily Waitlist Reminder",
  },
  "invoice-request-reminders": {
    description: "Sends the morning summary of accepted quotations awaiting Accounts.",
    label: "Invoice Request Reminders",
  },
  "new-review-alert": {
    description: "Alerts the review team when a guest submits a review.",
    label: "New Review Alerts",
  },
  "new-waitlist-enquiry": {
    description: "Alerts Box Office when a guest joins the standard Waitlist.",
    label: "New Waitlist Enquiry",
  },
  "secret-guest-list": {
    description: "Alerts Box Office when a guest asks about a sold-out performance.",
    label: "Secret Guest List",
  },
};

const workflowGroups: Array<{
  keys: ManagementSetting["key"][];
  label: string;
}> = [
  {
    keys: ["secret-guest-list", "new-waitlist-enquiry", "daily-waitlist-reminder"],
    label: "Waitlist",
  },
  {
    keys: ["attendance-confirmations", "corporate-enquiry", "invoice-request-reminders"],
    label: "Bookings & Accounts",
  },
  { keys: ["new-review-alert"], label: "Guest Feedback" },
];

async function authorisedRequest(init?: RequestInit, includeDetails = false) {
  const auth = await getAdminAuthSession();
  if (!auth) throw new Error("Your Admin session has expired. Sign in again.");
  return fetch(`/api/admin/email-notifications${includeDetails ? "?details=true" : ""}`, {
    ...init,
    headers: {
      ...init?.headers,
      Authorization: `Bearer ${auth.session.access_token}`,
      "Content-Type": "application/json",
    },
  });
}

export default function EmailNotificationsSettings({
  showManagement = true,
  showPersonal = true,
}: {
  showManagement?: boolean;
  showPersonal?: boolean;
}) {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [managementDrafts, setManagementDrafts] = useState<ManagementSetting[]>([]);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [managementExpanded, setManagementExpanded] = useState<string | null>(null);
  const [managementDetailsLoaded, setManagementDetailsLoaded] = useState(false);

  const load = useCallback(async (includeDetails = false) => {
    setLoading(true);
    setError("");
    try {
      const response = await authorisedRequest(undefined, includeDetails);
      const next = (await response.json()) as Payload & { error?: string };
      if (!response.ok) {
        throw new Error(next.error ?? "Email notification settings couldn't be loaded.");
      }
      setPayload(next);
      setManagementDrafts(next.management);
      if (includeDetails) setManagementDetailsLoaded(true);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Email notification settings couldn't be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(false), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function savePersonal(setting: PersonalSetting, enabled: boolean) {
    setError("");
    setStatus("");
    setLoading(true);
    try {
      const response = await authorisedRequest({
        body: JSON.stringify({
          action: "personal",
          enabled,
          notificationKey: setting.key,
        }),
        method: "PATCH",
      });
      const next = (await response.json()) as Payload & { error?: string };
      if (!response.ok) throw new Error(next.error ?? "Your preference couldn't be saved.");
      setPayload(next);
      setManagementDrafts(next.management);
      setStatus(`${setting.label} ${enabled ? "enabled" : "disabled"} for you.`);
      window.dispatchEvent(new Event("zingara-email-settings-updated"));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Your preference couldn't be saved.");
    } finally {
      setLoading(false);
    }
  }

  function updateManagement(key: ManagementSetting["key"], update: (setting: ManagementSetting) => ManagementSetting) {
    setManagementDrafts((current) => current.map((setting) => setting.key === key ? update(setting) : setting));
  }

  function setRecipient(key: ManagementSetting["key"], staff: StaffOption, placement: "cc" | "to") {
    updateManagement(key, (current) => {
      const isSelected = (placement === "to" ? current.to : current.cc).some((member) => member.id === staff.id);
      const recipient = { email: staff.email, id: staff.id, name: staff.name };
      return {
        ...current,
        cc:
          placement === "cc"
            ? isSelected
              ? current.cc.filter((member) => member.id !== staff.id)
              : [...current.cc.filter((member) => member.id !== staff.id), recipient]
            : current.cc.filter((member) => member.id !== staff.id),
        to:
          placement === "to"
            ? isSelected
              ? current.to.filter((member) => member.id !== staff.id)
              : [...current.to.filter((member) => member.id !== staff.id), recipient]
            : current.to.filter((member) => member.id !== staff.id),
      };
    });
  }

  async function saveManagement(managementDraft: ManagementSetting) {
    setError("");
    setStatus("");
    setLoading(true);
    try {
      const response = await authorisedRequest({
        body: JSON.stringify({
          action: "management",
          attendanceEmailEvents: managementDraft.emailEvents,
          ccStaffProfileIds: managementDraft.cc.map((member) => member.id),
          enabled: managementDraft.enabled,
          notificationKey: managementDraft.key,
          toStaffProfileIds: managementDraft.to.map((member) => member.id),
        }),
        method: "PATCH",
      });
      const next = (await response.json()) as Payload & { error?: string };
      if (!response.ok) throw new Error(next.error ?? "Email routing couldn't be saved.");
      setPayload(next);
      setManagementDrafts(next.management);
      setStatus("Email routing saved.");
      window.dispatchEvent(new Event("zingara-email-settings-updated"));
      setManagementExpanded(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Email routing couldn't be saved.");
    } finally {
      setLoading(false);
    }
  }

  async function saveBookingExperienceFeedback(enabled: boolean) {
    setError("");
    setStatus("");
    setLoading(true);
    try {
      const response = await authorisedRequest({
        body: JSON.stringify({ action: "booking-feedback-automation", enabled }),
        method: "PATCH",
      });
      const next = (await response.json()) as Payload & { error?: string };
      if (!response.ok) throw new Error(next.error ?? "The email setting couldn't be saved.");
      setPayload(next);
      setManagementDrafts(next.management);
      setStatus(`Booking Experience Feedback ${enabled ? "enabled" : "disabled"}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The email setting couldn't be saved.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="border-b border-white/10 pb-4">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-white/10 pb-4">
        <div>
          <p className="text-xs font-semibold uppercase text-[#D8C36A]">Staff Emails</p>
          <h2 className="mt-1 text-base font-bold text-white">Notification settings</h2>
        </div>
        <p className="max-w-xl text-xs leading-5 text-zinc-500">
          Your switches affect only you. Organisation switches and recipients require management access.
        </p>
      </div>

      {showPersonal && (
        <div className="py-4">
          <h3 className="text-sm font-semibold text-white">Your notifications</h3>
          <div className="mt-2 grid gap-x-5 sm:grid-cols-2">
            {payload?.personal.map((setting) => (
              <div key={setting.key} className="flex min-h-14 items-center justify-between gap-3 border-b border-white/10 py-2" title={setting.description}>
                <span className="min-w-0">
                  <strong className="block text-sm text-white">{setting.label}</strong>
                  <span className="block text-xs leading-4 text-zinc-500">{setting.description}</span>
                </span>
                <AdminOnOffSwitch
                  checked={setting.enabled}
                  disabled={loading}
                  label={`${setting.label} for me`}
                  onChange={(enabled) => void savePersonal(setting, enabled)}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {showManagement && (
        <div className={showPersonal ? "border-t border-white/10 pt-4" : "pt-4"}>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-white">Organisation workflows</h3>
            {!payload?.canManageOrganisation && (
              <span className="text-xs text-zinc-500">View only</span>
            )}
          </div>

          <div className="mt-2 space-y-4">
            {workflowGroups.map((group) => (
              <div key={group.label}>
                <p className="mb-1.5 text-[0.68rem] font-semibold uppercase text-zinc-500">{group.label}</p>
                <div className="divide-y divide-white/10 rounded-lg border border-white/10 bg-black/25">
                  {group.keys.map((key) => {
                    const saved = payload?.management.find((item) => item.key === key);
                    const draft = managementDrafts.find((item) => item.key === key);
                    if (!draft || !saved) return null;
                    const copy = workflowCopy[key];
                    const expanded = managementExpanded === key;
                    const attendanceEmailEvents =
                      key === "attendance-confirmations" ? draft.emailEvents : null;
                    return (
                      <div key={key} className="px-3 py-2.5 sm:px-4">
                        <div className="flex min-h-10 items-center justify-between gap-3">
                          <div className="min-w-0">
                            <strong className="block text-sm text-white">{copy.label}</strong>
                            <p className="sr-only">{copy.description}</p>
                            {payload?.canManageOrganisation && (
                              <p className="break-words text-xs text-zinc-400">
                                To: {saved.to.map((member) => member.name).join(", ") || "None"} · CC: {saved.cc.map((member) => member.name).join(", ") || "None"}
                                {key === "daily-waitlist-reminder" || key === "invoice-request-reminders" ? " · 08:00 SAST" : ""}
                                {saved.emailEvents ? ` · YES ${saved.emailEvents.confirmed ? "ON" : "OFF"} / NO ${saved.emailEvents.declined ? "ON" : "OFF"}` : ""}
                              </p>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {payload?.canManageOrganisation && (
                              <button
                                type="button"
                                aria-expanded={expanded}
                                onClick={async () => {
                                  setManagementDrafts(payload?.management ?? []);
                                  setManagementExpanded(expanded ? null : key);
                                  if (!managementDetailsLoaded) await load(true);
                                }}
                                className="min-h-9 rounded-full border border-white/15 px-3 text-xs font-semibold text-zinc-300"
                              >
                                {expanded ? "Close" : "Edit"}
                              </button>
                            )}
                            <AdminOnOffSwitch
                              checked={saved.enabled}
                              disabled={loading || !payload?.canManageOrganisation}
                              label={`${copy.label} organisation workflow`}
                              onChange={(enabled) => void saveManagement({ ...saved, enabled })}
                            />
                          </div>
                        </div>

                        {expanded && payload?.canManageOrganisation && (
                        <CommunicationsSettingsDialog title={copy.label} onClose={() => setManagementExpanded(null)}>
                        <p className="mb-3 text-sm text-zinc-400">{copy.description}</p>
                        {attendanceEmailEvents && (
                          <div className="mt-3 grid gap-2 border-t border-white/10 pt-3 sm:grid-cols-2">
                            {([
                              ["confirmed", "ATTENDING (YES)"],
                              ["declined", "NOT ATTENDING (NO)"],
                            ] as const).map(([event, label]) => (
                              <div
                                key={event}
                                className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/20 px-3 py-2"
                              >
                                <span>
                                  <strong className="block text-xs font-semibold text-white">{label}</strong>
                                  <span className="block text-[0.68rem] leading-4 text-zinc-500">Email selected recipients</span>
                                </span>
                                <AdminOnOffSwitch
                                  checked={attendanceEmailEvents[event]}
                                  disabled={loading || !payload?.canManageOrganisation}
                                  label={`${label} email`}
                                  onChange={(enabled) => setManagementDrafts((current) => current.map((item) => item.key === key
                                    ? { ...item, emailEvents: { ...attendanceEmailEvents, [event]: enabled } } : item))}
                                />
                              </div>
                            ))}
                          </div>
                        )}

                          <div className="mt-3 border-t border-white/10 pt-3">
                            <div className="grid gap-3 sm:grid-cols-2">
                              {(["to", "cc"] as const).map((placement) => (
                                <fieldset key={placement} className="rounded-lg border border-white/10 p-3">
                                  <legend className="px-1 text-xs font-semibold uppercase text-[#D8C36A]">{placement}</legend>
                                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                                    {payload.staffOptions.map((staff) => (
                                      <label key={`${placement}-${staff.id}`} className="flex min-w-0 items-start gap-2 text-sm text-zinc-300">
                                        <input
                                          type="checkbox"
                                          checked={(placement === "to" ? draft.to : draft.cc).some((member) => member.id === staff.id)}
                                          disabled={loading}
                                          onChange={() => setRecipient(key, staff, placement)}
                                          className="mt-1 h-5 min-h-0! w-5 shrink-0 cursor-pointer appearance-none rounded-full border border-white/30 bg-black/35 accent-[#D8C36A] checked:border-[#D8C36A] checked:bg-[#D8C36A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D8C36A] forced-colors:appearance-auto"
                                        />
                                        <span className="min-w-0 truncate">{staff.name}</span>
                                      </label>
                                    ))}
                                  </div>
                                </fieldset>
                              ))}
                            </div>
                            <button
                              type="button"
                              onClick={() => void saveManagement(draft)}
                              disabled={loading || (draft.enabled && draft.to.length === 0)}
                              className="mt-3 min-h-10 rounded-full bg-[#D8C36A] px-4 text-xs font-bold text-black disabled:opacity-40"
                            >
                              {loading ? "Saving..." : "Save Settings"}
                            </button>
                          </div>
                          {error && <p role="alert" className="mt-3 text-sm text-red-200">{error}</p>}
                        </CommunicationsSettingsDialog>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {payload?.canManageOrganisation && payload.bookingExperienceFeedback && (
              <div>
                <p className="mb-1.5 text-[0.68rem] font-semibold uppercase text-zinc-500">Campaigns</p>
                <div className="flex min-h-14 items-center justify-between gap-4 rounded-lg border border-white/10 bg-black/25 px-3 py-2.5 sm:px-4">
                  <span>
                    <strong className="block text-sm text-white">Booking Experience Feedback</strong>
                    <span className="block text-xs leading-5 text-zinc-500">
                      Approval-gated invitations · {payload.bookingExperienceFeedback.status.replaceAll("_", " ")}
                    </span>
                  </span>
                  <AdminOnOffSwitch
                    checked={payload.bookingExperienceFeedback.enabled}
                    disabled={loading || payload.bookingExperienceFeedback.status === "awaiting_approval"}
                    label="Booking Experience Feedback automation"
                    onChange={(enabled) => void saveBookingExperienceFeedback(enabled)}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {status && <p role="status" className="mt-4 rounded-lg border border-emerald-300/25 bg-emerald-950/20 p-3 text-sm text-emerald-200">{status}</p>}
      {error && <p role="alert" className="mt-4 rounded-lg border border-red-300/25 bg-red-950/20 p-3 text-sm text-red-200">{error}</p>}
      {loading && !payload && <p className="mt-4 text-sm text-zinc-500">Loading email settings...</p>}
    </section>
  );
}
