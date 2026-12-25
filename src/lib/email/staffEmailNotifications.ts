import type { SupabaseClient } from "@supabase/supabase-js";

export const staffEmailNotificationRegistry = [
  {
    description: "A reference-only alert for a suspected scam report. Requires template approval before activation.",
    key: "scam-report",
    label: "Scam Reports",
    mode: "management",
    routed: true,
  },
  {
    description: "A confirmation when an issue you reported has been fixed and verified.",
    key: "staff-issue-resolution",
    label: "Issue Resolutions",
    mode: "personal",
    routed: false,
  },
  {
    description: "Your daily summary of bookings you originally created.",
    key: "daily-booking-review",
    label: "Daily Booking Review",
    mode: "personal",
    routed: false,
  },
  {
    description: "Management copies of Standard bookings in daily staff reports.",
    key: "management-standard-booking-reviews",
    label: "Standard booking review copies",
    mode: "personal",
    managementOnly: true,
    routed: false,
  },
  {
    description: "Management copies of Corporate bookings in daily staff reports.",
    key: "management-corporate-booking-reviews",
    label: "Corporate booking review copies",
    mode: "personal",
    managementOnly: true,
    routed: false,
  },
  {
    description: "The daily guest review summary, when you are a configured recipient.",
    key: "daily-review-summary",
    label: "Daily Review Summary",
    mode: "personal",
    routed: false,
  },
  {
    description: "An alert when a guest asks about room on a sold-out performance.",
    key: "secret-guest-list",
    label: "The Secret Guest List",
    mode: "personal",
    routed: true,
  },
  {
    description: "An immediate alert when a guest joins the standard Waitlist.",
    key: "new-waitlist-enquiry",
    label: "New Waitlist Enquiry",
    mode: "personal",
    routed: true,
  },
  {
    description: "The daily summary of outstanding Waitlist enquiries.",
    key: "daily-waitlist-reminder",
    label: "Daily Waitlist Reminder",
    mode: "personal",
    routed: true,
  },
  {
    description: "A concise alert whenever a new Corporate enquiry is received.",
    key: "corporate-enquiry",
    label: "New Corporate Enquiries",
    mode: "management",
    routed: true,
  },
  {
    description: "An immediate alert whenever a guest submits a review.",
    key: "new-review-alert",
    label: "New Review Alerts",
    mode: "management",
    routed: true,
  },
  {
    description: "One morning summary when accepted quotations are waiting for Accounts.",
    key: "invoice-request-reminders",
    label: "Invoice Request Reminders",
    mode: "management",
    routed: true,
  },
  {
    description: "Email preferences for guest attendance responses. Declines keep their operational alerts.",
    key: "attendance-confirmations",
    label: "Attendance Confirmations",
    mode: "management",
    routed: true,
  },
] as const;

export type StaffEmailNotificationKey =
  (typeof staffEmailNotificationRegistry)[number]["key"];
export type PersonalEmailNotificationKey = Extract<
  (typeof staffEmailNotificationRegistry)[number],
  { mode: "personal" }
>["key"];
export type ManagementEmailNotificationKey = Extract<
  (typeof staffEmailNotificationRegistry)[number],
  { mode: "management" }
>["key"];
export type StaffEmailRouteKey = Extract<
  (typeof staffEmailNotificationRegistry)[number],
  { routed: true }
>["key"];

type StaffRecipient = {
  email: string;
  id: string;
  name: string;
};

export type ManagementEmailRoute = {
  activatedAt: string | null;
  cc: StaffRecipient[];
  emailEvents: {
    confirmed: boolean;
    declined: boolean;
  } | null;
  enabled: boolean;
  key: StaffEmailRouteKey;
  to: StaffRecipient[];
};

function uniqueIds(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

export async function isPersonalEmailSubscriptionEnabled(
  client: SupabaseClient,
  staffProfileId: string,
  notificationKey: PersonalEmailNotificationKey,
) {
  const { data, error } = await client
    .from("staff_email_subscriptions")
    .select("enabled")
    .eq("staff_profile_id", staffProfileId)
    .eq("notification_key", notificationKey)
    .maybeSingle();
  if (error) throw error;
  return notificationKey.startsWith("management-") ? data?.enabled === true : data?.enabled !== false;
}

export async function loadPersonalEmailSubscriptions(
  client: SupabaseClient,
  staffProfileId: string,
) {
  const { data, error } = await client
    .from("staff_email_subscriptions")
    .select("notification_key,enabled")
    .eq("staff_profile_id", staffProfileId);
  if (error) throw error;
  const configured = new Map(
    (data ?? []).map((row) => [row.notification_key, row.enabled]),
  );
  return staffEmailNotificationRegistry
    .filter((item) => item.mode === "personal")
    .map((item) => ({ ...item, enabled: item.key.startsWith("management-")
      ? configured.get(item.key) === true : configured.get(item.key) !== false }));
}

export function isManagementCopyKey(key: string) {
  return key === "management-standard-booking-reviews" || key === "management-corporate-booking-reviews";
}

// Re-resolve settings after rendering/claiming, immediately before SMTP.
export function staffEmailDispatch(client: SupabaseClient, key: StaffEmailRouteKey, options: {
  deliveryId?: string;
  event?: "confirmed" | "declined";
} = {}) {
  return async () => {
    const route = await loadManagementEmailRoute(client, key);
    if (!route.enabled || (options.event && route.emailEvents?.[options.event] === false)) return false as const;
    const personal = staffEmailNotificationRegistry.some((item) => item.key === key && item.mode === "personal");
    const enabled = async (members: typeof route.to) => personal
      ? (await Promise.all(members.map(async (member) => ({ member,
        enabled: await isPersonalEmailSubscriptionEnabled(client, member.id, key as PersonalEmailNotificationKey) }))))
        .filter((item) => item.enabled).map((item) => item.member)
      : members;
    const [to, cc] = await Promise.all([enabled(route.to), enabled(route.cc)]);
    if (options.deliveryId) {
      const { error } = await client.from("staff_email_notification_deliveries").update({
        to_staff_profile_ids: to.map((member) => member.id), cc_staff_profile_ids: cc.map((member) => member.id),
      }).eq("id", options.deliveryId).eq("status", "processing");
      if (error) throw error;
    }
    return { to: to.map((member) => member.email), cc: cc.map((member) => member.email) };
  };
}

export async function loadManagementEmailRoute(
  client: SupabaseClient,
  notificationKey: StaffEmailRouteKey,
): Promise<ManagementEmailRoute> {
  const { data: route, error } = await client
    .from("management_email_notification_routes")
    .select("notification_key,enabled,to_staff_profile_ids,cc_staff_profile_ids,email_event_settings,updated_at")
    .eq("notification_key", notificationKey)
    .maybeSingle();
  if (error) throw error;
  if (!route) {
    throw new Error(`Management email route ${notificationKey} is not configured.`);
  }

  const toIds = uniqueIds(route.to_staff_profile_ids ?? []);
  const ccIds = uniqueIds(route.cc_staff_profile_ids ?? []).filter(
    (id) => !toIds.includes(id),
  );
  const staffIds = [...toIds, ...ccIds];
  const { data: staff, error: staffError } = staffIds.length
    ? await client
        .from("staff_profiles")
        .select("id,full_name,email")
        .in("id", staffIds)
        .eq("active", true)
        .not("email", "is", null)
    : { data: [], error: null };
  if (staffError) throw staffError;

  const byId = new Map(
    (staff ?? []).map((member) => [
      member.id,
      { email: member.email.trim(), id: member.id, name: member.full_name },
    ]),
  );
  const resolve = (ids: string[]) =>
    ids.flatMap((id) => {
      const member = byId.get(id);
      return member ? [member] : [];
    });

  return {
    activatedAt: route.enabled ? route.email_event_settings?.activatedAt ?? route.updated_at : null,
    cc: resolve(ccIds),
    emailEvents:
      notificationKey === "attendance-confirmations"
        ? {
            confirmed: route.email_event_settings?.confirmed !== false,
            declined: route.email_event_settings?.declined !== false,
          }
        : null,
    enabled: route.enabled,
    key: notificationKey,
    to: resolve(toIds),
  };
}

export async function claimStaffEmailDelivery(
  client: SupabaseClient,
  input: {
    ccStaffProfileIds: string[];
    eventKey: string;
    notificationKey:
      | StaffEmailRouteKey
      | "dietary-order"
      | "quote-accepted"
    | "staff-issue-report"
    | "staff-issue-resolution"
      | "training-acknowledgement"
      | "daily-booking-review-management";
    // Management report copies reuse this same durable outbox.
    toStaffProfileIds: string[];
  },
) {
  const { data, error } = await client
    .rpc("claim_staff_email_notification_delivery", {
      p_cc_staff_profile_ids: uniqueIds(input.ccStaffProfileIds),
      p_event_key: input.eventKey,
      p_notification_key: input.notificationKey,
      p_to_staff_profile_ids: uniqueIds(input.toStaffProfileIds),
    });
  if (error) throw error;
  return typeof data === "string" ? data : null;
}

export async function completeStaffEmailDelivery(
  client: SupabaseClient,
  deliveryId: string,
  result: { error?: string; status: "failed" | "sent" | "suppressed" },
) {
  const { error } = await client
    .from("staff_email_notification_deliveries")
    .update({
      last_error: result.error?.slice(0, 1000) ?? null,
      sent_at: result.status === "sent" ? new Date().toISOString() : null,
      status: result.status,
      updated_at: new Date().toISOString(),
    })
    .eq("id", deliveryId);
  if (error) throw error;
}
