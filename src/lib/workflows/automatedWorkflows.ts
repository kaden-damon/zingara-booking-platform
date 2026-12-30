import type { SupabaseClient } from "@supabase/supabase-js";
import {
  containsHtmlMarkup,
  htmlToPlainText,
  sanitizeEmailHtml,
} from "@/lib/email/html";
import {
  createBrandedCustomerEmail,
  createZingaraEmailCta,
} from "@/lib/email/customerEmail";
import {
  getZingaraEmailSender,
  sendOperationalCustomerEmail,
  type EmailAttachment,
} from "@/lib/email/smtp";
import {
  claimOneTimeEmailCommunication,
  completeClaimedEmailCommunication,
  findDuplicateSentCommunication,
  insertCommunicationPayload,
  type EmailCommunicationPayload,
} from "@/lib/email/communicationIdempotency";
import {
  getOrCreateVerifiedReviewLink,
  getReviewApplicationOrigin,
} from "@/lib/reviews/reviewServer";
import { getReviewPreviewUrl } from "@/lib/reviews/reviews";
import { normalizeGuestCountGrammar } from "@/lib/guestCountPresentation";
import {
  getCustomerExperienceTimes,
  getCustomerExperienceScheduleRows,
  getExperienceLocation,
  getNyeExperienceTimes,
  type CustomerExperienceTimes,
} from "@/lib/experienceTimes";
import { loadServerVenueSettings } from "@/lib/supabase/serverVenueSettings";
import type { DemoBooking, DemoVenueSettings } from "@/lib/zingaraDemo";
import { parseBookingMetadata } from "@/lib/payment-links/customerPaymentLinks";
import { getOrCreateAttendanceLinks } from "@/lib/attendance/attendanceServer";
import {
  getGuestPaymentDisclosures,
  getGuestVenueInclusions,
  isStandardPaymentDisclosure,
  standardPaymentAndGratuity,
} from "@/lib/guestDisclosures";

export type AutomatedWorkflowKey = "pre_show_reminder" | "post_show_review";

export type AutomatedWorkflowConfiguration = {
  activatedAt: string | null;
  body: string;
  capeTownReviewUrl: string;
  enabled: boolean;
  id: string | null;
  johannesburgReviewUrl: string;
  subject: string;
  timingOffsetDays: number;
  updatedAt: string | null;
  updatedBy: string | null;
  workflowKey: AutomatedWorkflowKey;
};

export type WorkflowSummary = {
  alreadySent: number;
  attempted: number;
  deduplicated: number;
  eligible: number;
  excluded: number;
  failed: number;
  performanceBreakdown: Array<{
    date: string;
    eligible: number;
    showId: string;
    time: string;
    venue: string;
  }>;
  reasons: Record<string, number>;
  recipientCount: number;
  recipients: string[];
  scanned: number;
  sent: number;
  skipped: number;
  suppressed: number;
  workflowKey: AutomatedWorkflowKey;
};

export type WorkflowRunResult = {
  emailDispatch: "disabled" | "dry-run" | "sent";
  generatedAt: string;
  mode: "dry-run" | "send";
  results: Record<AutomatedWorkflowKey, WorkflowSummary>;
  timezone: "Africa/Johannesburg";
};

type WorkflowConfigRow = {
  activated_at: string | null;
  body: string;
  cape_town_review_url: string | null;
  enabled: boolean;
  id: string;
  johannesburg_review_url: string | null;
  subject: string;
  timing_offset_days: number;
  updated_at: string | null;
  updated_by: string | null;
  workflow_key: AutomatedWorkflowKey;
};

export type WorkflowBookingTemplateContext = {
  booking_source?: string;
  booking_origin?: string | null;
  corporate_request_id?: string | null;
  notes?: string | null;
  amount_paid: number;
  archived_at: string | null;
  balance_outstanding: number;
  booking_reference: string;
  booking_status: string;
  customer_id: string | null;
  guest_count: number;
  id: string;
  payment_status: string;
  section: string | null;
  service_fee?: number;
  show_id: string;
  table_id: string | null;
  total_amount: number;
};

type CommunicationRow = {
  booking_id: string | null;
  show_id: string | null;
  status: string;
  type: string;
};

type CustomerRow = {
  email: string | null;
  first_name: string | null;
  id: string;
  surname: string | null;
};

export type WorkflowShowTemplateContext = {
  date: string;
  id: string;
  name: string;
  status: string;
  time: string;
  venue: string;
};

type BookingRow = WorkflowBookingTemplateContext;
type ShowRow = WorkflowShowTemplateContext;

type EligibleWorkflowBooking = {
  attachments?: EmailAttachment[];
  booking: BookingRow;
  configuration: AutomatedWorkflowConfiguration;
  customer: CustomerRow;
  html?: string;
  message: string;
  recipient: string;
  redactedRecipient: string;
  show: ShowRow;
  subject: string;
  workflowKey: AutomatedWorkflowKey;
};

export const workflowTimezone = "Africa/Johannesburg" as const;
export const controlledWorkflowRecipient = "kaden@kaden.co.za";
export const workflowDatasetPageSize = 1000;
export const workflowDeliveryConcurrency = 3;
export const preShowReminderLeadMs = 24 * 60 * 60 * 1000;
export const preShowReminderDeliveryWindowMs = 20 * 60 * 1000;

async function runWithConcurrency<T>(
  values: T[],
  concurrency: number,
  worker: (value: T) => Promise<void>,
) {
  let nextIndex = 0;

  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, values.length) },
      async () => {
        while (nextIndex < values.length) {
          const value = values[nextIndex];
          nextIndex += 1;
          await worker(value);
        }
      },
    ),
  );
}

export async function collectWorkflowRows<T>(
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>,
  pageSize = workflowDatasetPageSize,
) {
  const rows: T[] = [];

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);

    if (error) {
      throw new Error(error.message ?? "Workflow dataset could not be loaded.");
    }

    const page = data ?? [];
    rows.push(...page);

    if (page.length < pageSize) return rows;
  }
}

export const defaultWorkflowConfigurations: AutomatedWorkflowConfiguration[] = [
  {
    activatedAt: null,
    body: `Dear {{customerName}},

The curtain is almost ready to rise — your Zingara experience is just around the corner.

We look forward to welcoming you to {{showName}}. Please confirm your attendance below.`,
    capeTownReviewUrl: "",
    enabled: false,
    id: null,
    johannesburgReviewUrl: "",
    subject: "Your Zingara experience is almost here ✨",
    timingOffsetDays: 1,
    updatedAt: null,
    updatedBy: null,
    workflowKey: "pre_show_reminder",
  },
  {
    activatedAt: null,
    body: `Dear {{customerName}},

Thank you for joining us for {{showName}}.

We hope your evening with Zingara was filled with a little magic, a little mischief, and plenty to remember.

We'd love to hear about your experience. Your feedback means a great deal to our team and helps us continue creating unforgettable evenings for our guests.

Rate your Zingara experience:

{{reviewUrl}}

Thank you for being part of the Zingara experience. We hope to welcome you back again soon.

The Zingara Team`,
    capeTownReviewUrl: "",
    enabled: false,
    id: null,
    johannesburgReviewUrl: "",
    subject: "Rate your Zingara experience",
    timingOffsetDays: 1,
    updatedAt: null,
    updatedBy: null,
    workflowKey: "post_show_review",
  },
];

function toConfiguration(row: WorkflowConfigRow): AutomatedWorkflowConfiguration {
  return {
    activatedAt: row.activated_at,
    body: row.body,
    capeTownReviewUrl: row.cape_town_review_url ?? "",
    enabled: row.enabled,
    id: row.id,
    johannesburgReviewUrl: row.johannesburg_review_url ?? "",
    subject: row.subject,
    timingOffsetDays: row.timing_offset_days,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
    workflowKey: row.workflow_key,
  };
}

function toPayload(
  config: AutomatedWorkflowConfiguration,
  updatedBy?: string | null,
) {
  return {
    activated_at: config.activatedAt,
    body: config.body.trim(),
    cape_town_review_url: config.capeTownReviewUrl.trim() || null,
    enabled: config.enabled,
    johannesburg_review_url: config.johannesburgReviewUrl.trim() || null,
    subject: config.subject.trim(),
    timing_offset_days: config.timingOffsetDays,
    updated_at: new Date().toISOString(),
    updated_by: updatedBy ?? null,
    workflow_key: config.workflowKey,
  };
}

export function getWorkflowCommunicationType(key: AutomatedWorkflowKey) {
  return key === "pre_show_reminder" ? "show_reminder" : "post_show_review";
}

export function mergeWorkflowConfigurations(
  rows: WorkflowConfigRow[] | null | undefined,
) {
  const byKey = new Map((rows ?? []).map((row) => [row.workflow_key, row]));

  return defaultWorkflowConfigurations.map((defaultConfig) => {
    const row = byKey.get(defaultConfig.workflowKey);

    return row ? toConfiguration(row) : defaultConfig;
  });
}

export async function loadWorkflowConfigurations(
  supabase: SupabaseClient,
) {
  const { data, error } = await supabase
    .from("workflow_configurations")
    .select(
      "id,workflow_key,enabled,timing_offset_days,activated_at,subject,body,cape_town_review_url,johannesburg_review_url,updated_at,updated_by",
    )
    .order("workflow_key", { ascending: true });

  if (error) {
    throw error;
  }

  return mergeWorkflowConfigurations((data ?? []) as WorkflowConfigRow[]);
}

export async function saveWorkflowConfigurations(
  supabase: SupabaseClient,
  configurations: AutomatedWorkflowConfiguration[],
  updatedBy?: string | null,
) {
  const payload = configurations.map((config) => toPayload(config, updatedBy));
  const { data, error } = await supabase
    .from("workflow_configurations")
    .upsert(payload, { onConflict: "workflow_key" })
    .select(
      "id,workflow_key,enabled,timing_offset_days,activated_at,subject,body,cape_town_review_url,johannesburg_review_url,updated_at,updated_by",
    );

  if (error) {
    throw error;
  }

  return mergeWorkflowConfigurations((data ?? []) as WorkflowConfigRow[]);
}

function increment(reasons: Record<string, number>, reason: string) {
  reasons[reason] = (reasons[reason] ?? 0) + 1;
}

function redactEmail(email: string) {
  const [localPart, domain = ""] = email.split("@");
  const visible = localPart.slice(0, 2);

  return `${visible}${"*".repeat(Math.max(localPart.length - 2, 3))}@${domain}`;
}

function getShowDateTime(show: ShowRow) {
  const date = show.date;
  const time = show.time.length >= 5 ? show.time.slice(0, 5) : "00:00";
  return new Date(`${date}T${time}:00+02:00`);
}

function getReminderExperienceTimes(
  show: ShowRow,
  venueSettings: DemoVenueSettings,
): CustomerExperienceTimes | null {
  return getCustomerExperienceTimes(
    venueSettings,
    getExperienceLocation(show.venue),
  );
}

export function getPreShowReminderDueAt(
  show: WorkflowShowTemplateContext,
  venueSettings: DemoVenueSettings,
) {
  const experienceTimes = getReminderExperienceTimes(show, venueSettings);
  if (!experienceTimes) return null;

  const showStartsAt = new Date(
    `${show.date}T${experienceTimes.showStarts}:00+02:00`,
  );
  if (!Number.isFinite(showStartsAt.getTime())) return null;

  return new Date(showStartsAt.getTime() - preShowReminderLeadMs);
}

export function isWithinPreShowReminderWindow(
  dueAt: Date,
  now: Date,
) {
  const elapsed = now.getTime() - dueAt.getTime();
  return elapsed >= 0 && elapsed < preShowReminderDeliveryWindowMs;
}

function differenceInDays(left: Date, right: Date) {
  return Math.floor((left.getTime() - right.getTime()) / 86_400_000);
}

function formatDate(show: ShowRow) {
  return new Intl.DateTimeFormat("en-ZA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: workflowTimezone,
    year: "numeric",
  }).format(getShowDateTime(show));
}

function formatTime(show: ShowRow) {
  return show.time.slice(0, 5);
}

function getLocationLabel(show: ShowRow) {
  return show.venue === "johannesburg"
    ? "Johannesburg — The Spring Court"
    : "Cape Town — The Night Court";
}

function findBlockingCommunication(
  booking: BookingRow,
  communications: CommunicationRow[],
  type: string,
) {
  return communications.find(
    (communication) =>
      communication.booking_id === booking.id &&
      communication.type === type &&
      (type === "show_reminder"
        ? (!communication.show_id || communication.show_id === booking.show_id) &&
          ["sending", "sent", "suppressed"].includes(communication.status)
        : communication.status === "sent"),
  );
}

function getRecipient(
  booking: BookingRow,
  customers: Map<string, CustomerRow>,
) {
  return booking.customer_id
    ? customers.get(booking.customer_id)?.email?.trim().toLowerCase() ?? ""
    : "";
}

function getCustomerName(customer: CustomerRow) {
  return [customer.first_name, customer.surname].filter(Boolean).join(" ").trim();
}

function isBookingOperationallyExcluded(booking: BookingRow) {
  if (/^(qa|test|demo)[-_]/i.test(booking.booking_reference.trim())) {
    return "synthetic_booking";
  }

  if (booking.archived_at) {
    return "archived";
  }

  if (
    ["cancelled", "refunded", "waitlisted", "no_show"].includes(
      booking.booking_status,
    )
  ) {
    return booking.booking_status;
  }

  if (["cancelled", "refunded"].includes(booking.payment_status)) {
    return booking.payment_status;
  }

  return null;
}

export function isReviewPerformanceAfterActivation(
  performance: Date,
  activatedAt: Date,
) {
  return performance >= activatedAt;
}

function renderWorkflowTemplate(
  template: string,
  booking: BookingRow,
  customer: CustomerRow,
  show: ShowRow,
  extras: Record<string, string | number> = {},
) {
  const variables: Record<string, string | number> = {
    bookingRef: booking.booking_reference,
    customerName: getCustomerName(customer),
    date: formatDate(show),
    guest_count: booking.guest_count,
    guest_name: getCustomerName(customer),
    location: getLocationLabel(show),
    partySize: booking.guest_count,
    reviewUrl: extras.reviewUrl ?? "",
    seatingZone: booking.section ?? "Not recorded",
    section: booking.section ?? "Not recorded",
    showDate: formatDate(show),
    showName: show.name,
    showTime: formatTime(show),
    ticketUrl: `/ticket/${encodeURIComponent(booking.booking_reference)}`,
    time: formatTime(show),
    ...extras,
  };

  return normalizeGuestCountGrammar(
    template.replaceAll(
      /\{\{\s*([\w]+)\s*\}\}/g,
      (match, variableName: string) =>
        variables[variableName] === undefined
          ? match
          : String(variables[variableName]),
    ),
    booking.guest_count,
  );
}

function getReminderTemplateVariables(
  show: ShowRow,
  venueSettings: DemoVenueSettings,
): Record<string, string> | null {
  const experienceTimes = getNewYearsEvePreShowContent(show)?.times ??
    getReminderExperienceTimes(show, venueSettings);
  if (!experienceTimes) return null;

  return {
    ...(experienceTimes.canapesServed ? { canapesServed: experienceTimes.canapesServed } : {}),
    groundsOpen: experienceTimes.groundsOpen,
    guestSeating: experienceTimes.guestSeating,
    showStarts: experienceTimes.showStarts,
    showTime: experienceTimes.showStarts,
    time: experienceTimes.showStarts,
  };
}

function renderWorkflowEmailContent(
  template: string,
  booking: BookingRow,
  customer: CustomerRow,
  show: ShowRow,
  extras: Record<string, string | number> = {},
) {
  const rendered = renderWorkflowTemplate(template, booking, customer, show, extras);

  if (!containsHtmlMarkup(rendered)) {
    return { html: undefined, message: rendered };
  }

  const html = sanitizeEmailHtml(rendered);

  return {
    html,
    message: htmlToPlainText(html),
  };
}

function escapeWorkflowEmailHtml(value: string | number) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getPreShowVenueInclusions(show: WorkflowShowTemplateContext) {
  return getGuestVenueInclusions(getExperienceLocation(show.venue));
}

// 21 December copy with the owner's approved grammar corrections, NYE only.
function getNewYearsEvePreShowContent(show: WorkflowShowTemplateContext) {
  const location = getExperienceLocation(show.venue);
  const times = getNyeExperienceTimes(show.date, location);
  if (!times) return null;
  return {
    times,
    schedule: [
      "Grounds open at 6pm", "Guests seated at 7pm", "Show starts at 8pm",
      "Countdown to midnight", "Party ends at 2 am",
    ],
    inclusions: location === "cape-town" ? [
      "A welcome drink with fresh oysters and canapés on arrival. (canapés served between 6 and 7pm)",
      "Sit-down three-course dinner and 2½-hour show",
      "Countdown to midnight with bubbly served to see the New Year in.",
      "DJs until 2am",
    ] : [
      "A welcome drink with fresh oysters on arrival.",
      "Sit-down four-course dinner and 2½-hour show",
      "Countdown to midnight with bubbly served to see the New Year in",
      "DJs until 2am",
    ],
  };
}

function getPreShowPaymentNotices(booking: WorkflowBookingTemplateContext, showDate?: string) {
  const metadata = parseBookingMetadata(booking.notes ?? null);
  return getGuestPaymentDisclosures({
    showDate,
    booking: { ...metadata, amountPaid: Number(booking.amount_paid), paymentStatus: booking.payment_status.replaceAll("_", "-") as DemoBooking["paymentStatus"] },
    standardBooking: isStandardPaymentDisclosure({
      ...metadata,
      source: (booking.booking_source as DemoBooking["source"]) ?? metadata?.source,
      bookingOrigin: (booking.booking_origin as DemoBooking["bookingOrigin"]) ?? metadata?.bookingOrigin,
      corporateRequestId: booking.corporate_request_id ?? metadata?.corporateRequestId,
      paymentStatus: booking.payment_status.replaceAll("_", "-") as DemoBooking["paymentStatus"],
    }),
    gratuityPolicy: metadata?.gratuityPolicy,
    balanceOutstanding: booking.balance_outstanding,
    serviceFeeAmount: Math.max(booking.service_fee ?? 0, metadata?.gratuityCollectedAmount ?? 0, metadata?.serviceFeeAmount ?? 0),
  });
}

function renderPreShowDetails(input: {
  booking: WorkflowBookingTemplateContext;
  show: WorkflowShowTemplateContext;
  venueSettings?: DemoVenueSettings;
}) {
  const nye = getNewYearsEvePreShowContent(input.show);
  const reminderTimes = nye?.times ?? (input.venueSettings
    ? getReminderExperienceTimes(input.show, input.venueSettings)
    : null);
  const details = [
    ["Booking reference", input.booking.booking_reference],
    ["Performance", `${formatDate(input.show)} at ${reminderTimes?.showStarts ?? formatTime(input.show)}`],
    ["Venue", getLocationLabel(input.show)],
    ["Guests", input.booking.guest_count],
    ["Seating zone", input.booking.section ?? "Not recorded"],
    ...(reminderTimes && !nye
      ? [
          ...getCustomerExperienceScheduleRows(reminderTimes),
        ]
      : []),
  ];
  const inclusions = nye?.inclusions ?? getPreShowVenueInclusions(input.show);
  const paymentNotices = getPreShowPaymentNotices(input.booking, input.show.date);
  const paymentHeading = nye ? "PAYMENT AND GRATUITY" : standardPaymentAndGratuity.heading;
  const location = getExperienceLocation(input.show.venue);
  const christmasHospital = input.show.date >= "2026-12-04" && input.show.date <= "2026-12-23"
    ? location === "cape-town"
      ? "The Red Cross Children's Hospital"
      : location === "johannesburg"
        ? "The Nelson Mandela Children's Hospital"
        : null
    : null;
  const christmasParagraphs = christmasHospital ? [
    `Help us spread a little magic this festive season. We invite you to bring a Christmas gift for a child at ${christmasHospital} and place it under our Christmas tree. Please label your gift with the intended age group and whether it’s for a boy or girl.`,
    "We'll be delivering the gifts on the 24th December. Together, let’s make Christmas a little brighter.",
  ] : [];
  const ticketUrl = `/ticket/${encodeURIComponent(input.booking.booking_reference)}`;
  const detailRows = details
    .map(
      ([label, value]) => `<tr><td style="padding:5px 10px 5px 0;color:#a8a29e;font-size:13px;line-height:1.4;">${escapeWorkflowEmailHtml(label)}</td><td align="right" style="padding:5px 0;color:#fffaf0;font-size:13px;font-weight:700;line-height:1.4;">${escapeWorkflowEmailHtml(value)}</td></tr>`,
    )
    .join("");
  const list = (items: string[]) => items
    .map((item) => `<li style="margin:0 0 8px;">${escapeWorkflowEmailHtml(item)}</li>`)
    .join("");
  const html = `<div style="margin:0 0 20px;padding:16px;border:1px solid #4f4525;border-radius:12px;background:#0e0c0a;">
    <div style="margin:0 0 8px;color:#f2d66c;font-size:12px;font-weight:700;letter-spacing:1.5px;line-height:1.4;">YOUR BOOKING</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${detailRows}</table>${nye ? `
    <div style="margin-top:14px;color:#f2d66c;font-size:13px;font-weight:700;">NYE OPENING TIMES</div><ul style="margin:8px 0 0;padding-left:20px;color:#fffaf0;font-size:14px;line-height:1.6;">${list(nye.schedule)}</ul>` : ""}
    <div style="margin-top:14px;">${createZingaraEmailCta("OPEN DIGITAL TICKET", ticketUrl)}</div>
  </div>
  ${inclusions.length ? `<div style="margin:0 0 20px;"><div style="margin:0 0 10px;color:#f2d66c;font-size:12px;font-weight:700;letter-spacing:1.5px;line-height:1.4;">YOUR EXPERIENCE INCLUDES</div><ul style="margin:0;padding-left:20px;color:#fffaf0;font-size:14px;line-height:1.6;">${list(inclusions)}</ul></div>` : ""}
  <div style="margin:0 0 10px;"><div style="margin:0 0 10px;color:#f2d66c;font-size:12px;font-weight:700;letter-spacing:1.5px;line-height:1.4;">${paymentHeading}</div><ul style="margin:0;padding-left:20px;color:#fffaf0;font-size:14px;line-height:1.6;">${list(paymentNotices)}</ul></div>
  ${christmasHospital ? `<div style="margin:20px 0 0;padding:16px;border:1px solid #4f4525;border-radius:12px;background:#0e0c0a;"><h2 style="margin:0 0 10px;color:#f2d66c;font-size:18px;line-height:1.4;">A Little Christmas Magic</h2>${christmasParagraphs.map((paragraph) => `<p style="margin:0 0 10px;color:#fffaf0;font-size:14px;line-height:1.6;">${escapeWorkflowEmailHtml(paragraph)}</p>`).join("")}</div>` : ""}`;
  const message = [
    "YOUR BOOKING",
    ...details.map(([label, value]) => `${label}: ${value}`),
    ...(nye ? ["NYE OPENING TIMES", ...nye.schedule] : []),
    `Digital ticket: ${ticketUrl}`,
    ...(inclusions.length ? ["YOUR EXPERIENCE INCLUDES", ...inclusions] : []),
    paymentHeading,
    ...paymentNotices,
    ...(christmasHospital ? ["", "A Little Christmas Magic", ...christmasParagraphs] : []),
  ].join("\n");

  return { html, message };
}

export async function renderConfiguredWorkflowEmail(input: {
  attendanceLinks?: { confirmedUrl: string; declinedUrl: string };
  booking: WorkflowBookingTemplateContext;
  configuration: AutomatedWorkflowConfiguration;
  recipientName: string;
  reviewUrl?: string;
  show: WorkflowShowTemplateContext;
  venueSettings?: DemoVenueSettings;
}) {
  const customer: CustomerRow = {
    email: null,
    first_name: null,
    id: input.booking.customer_id ?? "workflow-preview",
    surname: null,
  };
  const extras: Record<string, string> = {
    customerName: input.recipientName,
  };

  if (input.configuration.workflowKey === "post_show_review") {
    extras.reviewUrl = input.reviewUrl ?? "";
  } else if (input.venueSettings) {
    Object.assign(
      extras,
      getReminderTemplateVariables(input.show, input.venueSettings) ?? {},
    );
  }

  const content = renderWorkflowEmailContent(
    input.configuration.body,
    input.booking,
    customer,
    input.show,
    extras,
  );
  const subject = renderWorkflowTemplate(
    input.configuration.subject,
    input.booking,
    customer,
    input.show,
    extras,
  );
  const isReview = input.configuration.workflowKey === "post_show_review";
  const preShowDetails = !isReview
    ? renderPreShowDetails({
        booking: input.booking,
        show: input.show,
        venueSettings: input.venueSettings,
      })
    : null;
  const attendanceMessage = !isReview && input.attendanceLinks
    ? `CONFIRM YOUR ATTENDANCE\nYES - ATTENDING: ${input.attendanceLinks.confirmedUrl}\nNO - NOT ATTENDING: ${input.attendanceLinks.declinedUrl}`
    : "";
  const branded = await createBrandedCustomerEmail({
    actions:
      !isReview && input.attendanceLinks
        ? [
            { label: "YES - ATTENDING", url: input.attendanceLinks.confirmedUrl },
            { label: "NO - NOT ATTENDING", url: input.attendanceLinks.declinedUrl, variant: "secondary" as const },
          ]
        : undefined,
    actionsAfterIntro: !isReview,
    ctaLabel: isReview ? "RATE YOUR EXPERIENCE" : undefined,
    ctaUrl: isReview ? input.reviewUrl : undefined,
    heading: subject,
    hidePrimaryUrlInHtml: isReview,
    html: preShowDetails?.html ?? content.html,
    includeAgePolicy: !isReview,
    includePrimaryCta: isReview,
    introHtml: !isReview ? content.html : undefined,
    introMessage: !isReview ? content.message : undefined,
    message: !isReview && preShowDetails
      ? [content.message, attendanceMessage, preShowDetails.message].filter(Boolean).join("\n\n")
      : content.message,
    stackActions: !isReview,
    subject,
  });

  return {
    attachments: branded.attachments,
    from: getZingaraEmailSender(isReview ? "review" : "application"),
    html: branded.html,
    message: branded.message,
    subject,
  };
}

function createSummary(workflowKey: AutomatedWorkflowKey): WorkflowSummary {
  return {
    alreadySent: 0,
    attempted: 0,
    deduplicated: 0,
    eligible: 0,
    excluded: 0,
    failed: 0,
    performanceBreakdown: [],
    reasons: {},
    recipientCount: 0,
    recipients: [],
    scanned: 0,
    sent: 0,
    skipped: 0,
    suppressed: 0,
    workflowKey,
  };
}

function evaluateWorkflow(
  workflowKey: AutomatedWorkflowKey,
  bookings: BookingRow[],
  configs: Map<AutomatedWorkflowKey, AutomatedWorkflowConfiguration>,
  shows: Map<string, ShowRow>,
  customers: Map<string, CustomerRow>,
  communications: CommunicationRow[],
  reviewedBookingIds: Set<string>,
  venueSettings: DemoVenueSettings,
  now: Date,
  reviewWindow?: { end: Date; start: Date },
) {
  const config = configs.get(workflowKey);
  const summary = createSummary(workflowKey);
  const eligible: EligibleWorkflowBooking[] = [];

  for (const booking of bookings) {
    summary.scanned += 1;
    const show = shows.get(booking.show_id);
    const blocked = findBlockingCommunication(
      booking,
      communications,
      getWorkflowCommunicationType(workflowKey),
    );

    if (blocked) {
      if (blocked.status !== "sent") {
        summary.excluded += 1;
        increment(summary.reasons, `reminder_${blocked.status}`);
        continue;
      }
      summary.alreadySent += 1;
      increment(summary.reasons, "already_sent");
      continue;
    }

    if (!config?.enabled) {
      summary.excluded += 1;
      increment(summary.reasons, "workflow_disabled");
      continue;
    }

    if (!config.activatedAt && !(workflowKey === "post_show_review" && reviewWindow)) {
      summary.excluded += 1;
      increment(summary.reasons, "missing_activation_boundary");
      continue;
    }

    const operationalExclusion = isBookingOperationallyExcluded(booking);

    if (operationalExclusion) {
      summary.excluded += 1;
      increment(summary.reasons, operationalExclusion);
      continue;
    }

    if (!show) {
      summary.excluded += 1;
      increment(summary.reasons, "missing_show");
      continue;
    }

    const customer = booking.customer_id
      ? customers.get(booking.customer_id)
      : undefined;
    const recipient = customer ? getRecipient(booking, customers) : "";

    if (!customer || !recipient) {
      summary.excluded += 1;
      increment(summary.reasons, "missing_recipient_email");
      continue;
    }

    const activationDate = new Date(config.activatedAt ?? 0);

    if (workflowKey === "pre_show_reminder") {
      if (booking.booking_status !== "confirmed") {
        summary.excluded += 1;
        increment(summary.reasons, "not_confirmed_attendance");
        continue;
      }

      if (
        !["deposit_paid", "fully_paid", "comp_vip"].includes(
          booking.payment_status,
        )
      ) {
        summary.excluded += 1;
        increment(summary.reasons, "payment_not_confirmed");
        continue;
      }

      const reminderDueAt = getPreShowReminderDueAt(show, venueSettings);
      if (!reminderDueAt) {
        summary.excluded += 1;
        increment(summary.reasons, "missing_experience_times");
        continue;
      }

      if (reminderDueAt < activationDate) {
        summary.excluded += 1;
        increment(summary.reasons, "before_activation_boundary");
        continue;
      }

      if (!isWithinPreShowReminderWindow(reminderDueAt, now)) {
        summary.excluded += 1;
        increment(summary.reasons, "outside_reminder_window");
        continue;
      }
    } else {
      const showDateTime = getShowDateTime(show);
      if (reviewedBookingIds.has(booking.id)) {
        summary.excluded += 1;
        increment(summary.reasons, "already_reviewed");
        continue;
      }

      if (reviewWindow) {
        if (showDateTime < reviewWindow.start || showDateTime >= reviewWindow.end) {
          summary.excluded += 1;
          increment(summary.reasons, "outside_historical_window");
          continue;
        }
      } else {
        if (differenceInDays(now, showDateTime) !== config.timingOffsetDays) {
          summary.excluded += 1;
          increment(summary.reasons, "outside_review_window");
          continue;
        }

        if (!isReviewPerformanceAfterActivation(showDateTime, activationDate)) {
          summary.excluded += 1;
          increment(summary.reasons, "before_activation_boundary");
          continue;
        }
      }
    }

    const extras: Record<string, string | number> =
      workflowKey === "post_show_review"
        ? { reviewUrl: getReviewPreviewUrl(getReviewApplicationOrigin()) }
        : getReminderTemplateVariables(show, venueSettings) ?? {};

    const emailContent = renderWorkflowEmailContent(
      config.body,
      booking,
      customer,
      show,
      extras,
    );

    eligible.push({
      booking,
      configuration: config,
      customer,
      html: emailContent.html,
      message: emailContent.message,
      recipient,
      redactedRecipient: redactEmail(recipient),
      show,
      subject: renderWorkflowTemplate(
        config.subject,
        booking,
        customer,
        show,
        extras,
      ),
      workflowKey,
    });
    summary.eligible += 1;
    summary.recipientCount += 1;
    summary.recipients.push(redactEmail(recipient));
    const breakdown = summary.performanceBreakdown.find((item) => item.showId === show.id);
    if (breakdown) breakdown.eligible += 1;
    else summary.performanceBreakdown.push({
      date: show.date,
      eligible: 1,
      showId: show.id,
      time: show.time.slice(0, 5),
      venue: show.venue,
    });
    increment(summary.reasons, "eligible");
  }

  summary.deduplicated = summary.alreadySent;
  summary.skipped = summary.excluded + summary.alreadySent;
  return { eligible, summary };
}

async function loadWorkflowDataset(supabase: SupabaseClient) {
  const [
    configurations,
    bookingRows,
    showRows,
    customerRows,
    communicationRows,
    reviewRows,
    venueSettings,
  ] = await Promise.all([
    loadWorkflowConfigurations(supabase),
    collectWorkflowRows<BookingRow>((from, to) =>
      supabase
        .from("bookings")
        .select(
          "id,customer_id,show_id,booking_reference,booking_status,payment_status,guest_count,section,service_fee,total_amount,amount_paid,balance_outstanding,archived_at,table_id,booking_source,booking_origin,corporate_request_id,notes",
        )
        .range(from, to),
    ),
    collectWorkflowRows<ShowRow>((from, to) =>
      supabase
        .from("shows")
        .select("id,name,date,time,venue,status")
        .range(from, to),
    ),
    collectWorkflowRows<CustomerRow>((from, to) =>
      supabase
        .from("customers")
        .select("id,email,first_name,surname")
        .range(from, to),
    ),
    collectWorkflowRows<CommunicationRow>((from, to) =>
      supabase
        .from("communications")
        .select("booking_id,show_id,type,status")
        .in("type", ["show_reminder", "post_show_review"])
        .range(from, to),
    ),
    collectWorkflowRows<{ booking_id: string }>((from, to) =>
      supabase.from("guest_reviews").select("booking_id").range(from, to),
    ),
    loadServerVenueSettings(supabase),
  ]);

  return {
    bookings: bookingRows,
    communications: communicationRows,
    configurations,
    customers: new Map(
      customerRows.map((customer) => [
        customer.id,
        customer,
      ]),
    ),
    reviewedBookingIds: new Set(
      (reviewRows ?? []).map((review) => review.booking_id as string),
    ),
    shows: new Map(showRows.map((show) => [show.id, show])),
    venueSettings,
  };
}

async function insertWorkflowCommunication(
  supabase: SupabaseClient,
  item: EligibleWorkflowBooking,
  status: "failed" | "sent" | "suppressed",
) {
  const payload: EmailCommunicationPayload = {
    booking_id: item.booking.id,
    channel: "email",
    customer_id: item.booking.customer_id,
    message: item.message,
    sent_at: new Date().toISOString(),
    show_id: item.booking.show_id,
    status,
    subject: item.subject,
    type: getWorkflowCommunicationType(item.workflowKey),
  };
  const duplicate = await findDuplicateSentCommunication(supabase, payload);

  if (duplicate) {
    return { deduped: true, row: duplicate };
  }

  return {
    deduped: false,
    row: await insertCommunicationPayload(supabase, payload),
  };
}

export async function runAutomatedWorkflows(
  supabase: SupabaseClient,
  options: {
    allowedRecipient?: string;
    mode?: "dry-run" | "send";
    now?: Date;
    reviewOrigin?: string;
    reviewWindow?: { end: Date; start: Date };
    maxDeliveries?: number;
    workflowKey?: AutomatedWorkflowKey;
  } = {},
): Promise<WorkflowRunResult> {
  const now = options.now ?? new Date();
  const mode = options.mode ?? "dry-run";
  const dataset = await loadWorkflowDataset(supabase);
  const configMap = new Map(
    dataset.configurations.map((configuration) => [
      configuration.workflowKey,
      configuration,
    ]),
  );
  const workflowKeys: AutomatedWorkflowKey[] = options.workflowKey
    ? [options.workflowKey]
    : ["post_show_review", "pre_show_reminder"];
  const results: Record<AutomatedWorkflowKey, WorkflowSummary> = {
    post_show_review: createSummary("post_show_review"),
    pre_show_reminder: createSummary("pre_show_reminder"),
  };
  const eligibleItems: EligibleWorkflowBooking[] = [];

  for (const workflowKey of workflowKeys) {
    const result = evaluateWorkflow(
      workflowKey,
      dataset.bookings,
      configMap,
      dataset.shows,
      dataset.customers,
      dataset.communications,
      dataset.reviewedBookingIds,
      dataset.venueSettings,
      now,
      workflowKey === "post_show_review" ? options.reviewWindow : undefined,
    );

    results[workflowKey] = result.summary;
    eligibleItems.push(...result.eligible);
  }

  if (mode === "send" && eligibleItems.length > 0) {
    const allowedRecipient = options.allowedRecipient?.trim().toLowerCase();
    const unexpectedRecipients = allowedRecipient
      ? eligibleItems.filter((item) => item.recipient !== allowedRecipient)
      : [];

    if (unexpectedRecipients.length > 0) {
      throw new Error(
        `Workflow send blocked because ${unexpectedRecipients.length} eligible recipient does not match the controlled recipient.`,
      );
    }

    const deliveryItems = options.maxDeliveries
      ? eligibleItems.slice(0, Math.max(0, options.maxDeliveries))
      : eligibleItems;
    await runWithConcurrency(
      deliveryItems,
      workflowDeliveryConcurrency,
      async (item) => {
        let deliveryItem = item;

      const duplicate = await findDuplicateSentCommunication(supabase, {
        booking_id: item.booking.id,
        channel: "email",
        customer_id: item.booking.customer_id,
        message: item.message,
        sent_at: null,
        show_id: item.booking.show_id,
        status: "sent",
        subject: item.subject,
        type: getWorkflowCommunicationType(item.workflowKey),
      });

      if (duplicate) {
        results[item.workflowKey].alreadySent += 1;
        results[item.workflowKey].deduplicated += 1;
        results[item.workflowKey].skipped += 1;
        return;
      }

      const customerId = item.booking.customer_id;
      if (!customerId) {
        await insertWorkflowCommunication(supabase, item, "failed");
        results[item.workflowKey].failed += 1;
        return;
      }

      const deliveryClaim = await claimOneTimeEmailCommunication(supabase, {
        booking_id: item.booking.id,
        channel: "email",
        customer_id: customerId,
        message: item.message,
        show_id: item.booking.show_id,
        subject: item.subject,
        type: getWorkflowCommunicationType(item.workflowKey),
      });

      if (!deliveryClaim) {
        results[item.workflowKey].deduplicated += 1;
        results[item.workflowKey].skipped += 1;
        return;
      }

      results[item.workflowKey].attempted += 1;

      if (item.workflowKey === "post_show_review") {
        try {
          const invitation = await getOrCreateVerifiedReviewLink(
            supabase,
            item.booking.id,
            { now, origin: options.reviewOrigin },
          );
          const rendered = await renderConfiguredWorkflowEmail({
            booking: item.booking,
            configuration: item.configuration,
            recipientName: getCustomerName(item.customer),
            reviewUrl: invitation.url,
            show: item.show,
            venueSettings: dataset.venueSettings,
          });
          deliveryItem = {
            ...item,
            attachments: rendered.attachments,
            html: rendered.html,
            message: rendered.message,
            subject: rendered.subject,
          };
        } catch (error) {
          console.error("[Zingara Workflows] Verified review link could not be created", {
            bookingId: item.booking.id,
            message: error instanceof Error ? error.message : "Unknown error",
          });
          await completeClaimedEmailCommunication(supabase, deliveryClaim.id, {
            message: "Review request was not sent because its verified link could not be created.",
            status: "failed",
            subject: item.subject,
          });
          results[item.workflowKey].failed += 1;
          return;
        }
      }

      if (item.workflowKey === "pre_show_reminder") {
        try {
          const attendanceLinks = await getOrCreateAttendanceLinks(
            supabase,
            item.booking.id,
            item.show,
          );
          const rendered = await renderConfiguredWorkflowEmail({
            attendanceLinks,
            booking: item.booking,
            configuration: item.configuration,
            recipientName: getCustomerName(item.customer),
            show: item.show,
            venueSettings: dataset.venueSettings,
          });
          deliveryItem = {
            ...item,
            attachments: rendered.attachments,
            html: rendered.html,
            message: rendered.message,
            subject: rendered.subject,
          };
        } catch (error) {
          console.error("[Zingara Workflows] Attendance links could not be created", {
            bookingId: item.booking.id,
            message: error instanceof Error ? error.message : "Unknown error",
          });
          await completeClaimedEmailCommunication(supabase, deliveryClaim.id, {
            message: "Pre-show reminder was not sent because its secure attendance links could not be created.",
            status: "failed",
            subject: item.subject,
          });
          results[item.workflowKey].failed += 1;
          return;
        }
      }

      const sendResult = await sendOperationalCustomerEmail({
        dispatch: async () => {
          // A transfer can complete while this batch is rendering.
          if (item.workflowKey === "pre_show_reminder") {
            const { data: current, error } = await supabase.from("bookings")
              .select("id").eq("id", item.booking.id).eq("show_id", item.show.id)
              .eq("customer_id", customerId).eq("booking_status", "confirmed")
              .in("payment_status", ["deposit_paid", "fully_paid", "comp_vip"])
              .is("archived_at", null).maybeSingle();
            if (error) throw error;
            if (!current) return false;
          }
          const { data, error } = await supabase.from("workflow_configurations")
            .select("enabled,activated_at").eq("workflow_key", item.workflowKey).maybeSingle();
          if (error) throw error;
          return data?.enabled && data.activated_at === item.configuration.activatedAt
            ? { to: [deliveryItem.recipient] } : false;
        },
        attachments: deliveryItem.attachments,
        ctaLabel:
          deliveryItem.workflowKey === "post_show_review"
            ? "RATE YOUR EXPERIENCE"
            : undefined,
        customerId,
        hidePrimaryUrlInHtml: deliveryItem.workflowKey === "post_show_review",
        kind:
          deliveryItem.workflowKey === "pre_show_reminder"
            ? "show_reminder"
            : "post_show_review",
        html: deliveryItem.html,
        message: deliveryItem.message,
        subject: deliveryItem.subject,
        to: deliveryItem.recipient,
      });

      const deliveryStatus = sendResult.ok
        ? "sent"
        : sendResult.suppressed
          ? "suppressed"
          : "failed";

      await completeClaimedEmailCommunication(supabase, deliveryClaim.id, {
        message: deliveryItem.message,
        status: deliveryStatus,
        subject: deliveryItem.subject,
      });

      if (sendResult.ok) {
        results[item.workflowKey].sent += 1;
      } else if (sendResult.suppressed) {
        results[item.workflowKey].suppressed += 1;
      } else {
        results[item.workflowKey].failed += 1;
      }
      },
    );
  }

  return {
    emailDispatch:
      mode === "send" && eligibleItems.length > 0 ? "sent" : "dry-run",
    generatedAt: now.toISOString(),
    mode,
    results,
    timezone: workflowTimezone,
  };
}

export async function runAutomatedWorkflowDryRun(
  supabase: SupabaseClient,
  now = new Date(),
): Promise<WorkflowRunResult> {
  return runAutomatedWorkflows(supabase, { mode: "dry-run", now });
}

export function isHttpsUrl(value: string) {
  if (!value.trim()) {
    return true;
  }

  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}
