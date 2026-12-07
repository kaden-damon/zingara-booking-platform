import {
  type BookingAddon,
  type BookingStatus,
  type BookingLifecycleEvent,
  type CommunicationChannel,
  type CommunicationRecord,
  type CommunicationTrigger,
  type DemoBooking,
  type PaymentStatus,
  type SeatingZoneId,
  createTicketCode,
  getDisplayZoneTitle,
  isValidSeatingZoneId,
} from "@/lib/zingaraDemo";
import { getSupabaseClient } from "./client";
import { readReductionAllocation, reductionAllocationSummary } from "../guestReductionPolicy";
import { fetchSupabaseApi } from "./apiClient";
import { getOrCreateCustomerIdFromInfo } from "./customers";
import { resolveStaffDisplayName } from "@/lib/staffDisplayName";
import type { CalendarBookingLockContext } from "@/lib/showBookingCreation";
import { resolveBookingCompanyName } from "@/lib/bookingCompanyIdentity";
import {
  adminBookingListSearchParams,
  type AdminBookingListFilters,
} from "@/lib/adminBookingList";
import { getAdvertisingAttributionSnapshot } from "@/lib/advertisingAttribution";
import { lifecycleEventKey } from "@/lib/bookingLifecycleComparison";

type SupabaseBookingStatus =
  | "cancelled"
  | "checked_in"
  | "completed"
  | "confirmed"
  | "new"
  | "no_show"
  | "pending_payment"
  | "refunded"
  | "waitlisted";

type SupabasePaymentStatus =
  | "cancelled"
  | "comp_vip"
  | "deposit_paid"
  | "fully_paid"
  | "pending_payment"
  | "refunded";

type SupabaseBookingRow = {
  attendance_response: "confirmed" | "declined" | null;
  attendance_responded_at: string | null;
  addons_total: number;
  amount_paid: number;
  archive_reason: string | null;
  archived_at: string | null;
  archived_by: string | null;
  balance_outstanding: number;
  booking_reference: string;
  booking_origin: DemoBooking["bookingOrigin"] | null;
  booking_source: string;
  booking_status: SupabaseBookingStatus;
  company_name: string | null;
  company_id: string | null;
  corporate_request_id: string | null;
  corporate_payment_deadline: string | null;
  corporate_payment_expired_at: string | null;
  corporate_payment_reminder_at: string | null;
  corporate_payment_reminder_sent_at: string | null;
  created_at: string;
  created_by_staff_id: string | null;
  created_by_staff?: {
    email: string | null;
    full_name: string;
    id: string;
  } | null;
  customer_id: string;
  dietary_requirements: string | null;
  discount_amount: number;
  guest_count: number;
  guest_allocations?: DemoBooking["guestAllocations"] | null;
  id: string;
  legacy_payment_evidence?:
    | { ticket_gratuity_amount: number | null }
    | Array<{ ticket_gratuity_amount: number | null }>
    | null;
  notes: string | null;
  payment_status: SupabasePaymentStatus;
  section: string | null;
  service_fee: number;
  show_id: string;
  subtotal_amount: number;
  table_id: string | null;
  total_amount: number;
  updated_at?: string;
  zone_entitlements?: Array<{ pax: number; zoneId: SeatingZoneId }> | null;
};

type SupabaseShowRow = {
  date: string;
  id: string;
  notes: string | null;
  time: string;
};

type SupabaseCommunicationChannel =
  | "email"
  | "internal_note"
  | "push"
  | "sms"
  | "whatsapp";

type SupabaseCommunicationType =
  | "booking_confirmation"
  | "complimentary_booking"
  | "corporate_tentative_booking"
  | "custom_message"
  | "operational_broadcast"
  | "payment_confirmation"
  | "post_show_review"
  | "refund_notice"
  | "reservation_confirmed"
  | "reservation_pending"
  | "show_reminder";

type SupabaseCommunicationRow = {
  batch_id: string | null;
  booking_id: string | null;
  channel: SupabaseCommunicationChannel;
  created_at: string;
  customer_id: string | null;
  id: string;
  message: string;
  sent_at: string | null;
  show_id: string | null;
  status: string;
  subject: string | null;
  type: SupabaseCommunicationType;
};

type SupabaseLifecycleEventRow = {
  booking_id: string;
  changed_by: string | null;
  created_at: string;
  from_status: SupabaseBookingStatus | null;
  id: string;
  note: string | null;
  reason: string | null;
  to_status: SupabaseBookingStatus;
};

type SupabaseBookingAggregateRow = SupabaseBookingRow & {
  buyout_review_reason?: string | null;
  communication_rows?: SupabaseCommunicationRow[];
  customer_row?: {
    email: string | null;
    first_name: string | null;
    id: string;
    mobile: string | null;
    surname: string | null;
  } | null;
  company_row?: {
    id: string;
    legal_name: string | null;
    trading_name: string | null;
  } | null;
  lifecycle_event_rows?: SupabaseLifecycleEventRow[];
  promo_redemption_row?: {
    discount_amount: number;
    promo_code: { code: string } | Array<{ code: string }> | null;
    redeemed_at: string;
    subtotal_amount: number;
  } | null;
  show_row?: {
    id: string;
    notes: string | null;
  } | null;
  table_row?: {
    id: string;
    section: string | null;
    table_code: string;
  } | null;
  table_claim_rows?: Array<{
    booking_id: string;
    capacity: number | null;
    id: string;
    section: string | null;
    table_code: string;
  }>;
};

function getReservationTableClaims(row: SupabaseBookingAggregateRow) {
  return (row.table_claim_rows ?? [])
    .map((table) => ({
      capacity: Number(table.capacity) || 0,
      primary: table.id === row.table_id,
      section: table.section ?? row.section ?? "",
      tableCode: table.table_code,
      tableId: table.id,
    }))
    .sort(
      (left, right) =>
        Number(right.primary) - Number(left.primary) ||
        left.tableCode.localeCompare(right.tableCode, undefined, {
          numeric: true,
        }),
    );
}

function getPersistedPromoRedemption(row: SupabaseBookingAggregateRow) {
  const redemption = row.promo_redemption_row;

  if (!redemption) {
    return undefined;
  }

  const promoRelation = Array.isArray(redemption.promo_code)
    ? redemption.promo_code[0]
    : redemption.promo_code;
  const code = promoRelation?.code?.trim().toUpperCase();

  if (!code) {
    return undefined;
  }

  return {
    code,
    discountAmount: Number(redemption.discount_amount) || 0,
    redeemedAt: redemption.redeemed_at,
    subtotalAmount: Number(redemption.subtotal_amount) || 0,
  };
}

const bookingMetadataPrefix = "__zingara_booking_meta__:";
const showMetadataPrefix = "__zingara_show_meta__:";

function toSupabaseBookingStatus(status: BookingStatus): SupabaseBookingStatus {
  if (status === "pending-payment" || status === "pending") {
    return "pending_payment";
  }

  if (status === "checked-in") {
    return "checked_in";
  }

  if (status === "no-show") {
    return "no_show";
  }

  return status;
}

function toDemoBookingStatus(status: SupabaseBookingStatus): BookingStatus {
  if (status === "pending_payment") {
    return "pending-payment";
  }

  if (status === "checked_in") {
    return "checked-in";
  }

  if (status === "no_show") {
    return "no-show";
  }

  return status;
}

function toSupabasePaymentStatus(status?: PaymentStatus): SupabasePaymentStatus {
  if (status === "deposit-paid") {
    return "deposit_paid";
  }

  if (status === "fully-paid") {
    return "fully_paid";
  }

  if (status === "comp-vip") {
    return "comp_vip";
  }

  if (status === "refunded") {
    return "refunded";
  }

  return "pending_payment";
}

function toDemoPaymentStatus(status: SupabasePaymentStatus): PaymentStatus {
  if (status === "deposit_paid") {
    return "deposit-paid";
  }

  if (status === "fully_paid") {
    return "fully-paid";
  }

  if (status === "comp_vip") {
    return "comp-vip";
  }

  if (status === "refunded") {
    return "refunded";
  }

  return "pending-payment";
}

function normalizeBookingSection(section?: string | null): SeatingZoneId {
  const normalized = section?.trim().toLowerCase() ?? "";

  if (isValidSeatingZoneId(normalized)) {
    return normalized;
  }

  if (
    normalized === "private booth" ||
    normalized === "private booths" ||
    normalized === "royal booth" ||
    normalized === "royal booths" ||
    normalized === "booth" ||
    normalized === "booths"
  ) {
    return "royal-booths";
  }

  if (normalized === "middle ring") {
    return "middle-ring";
  }

  if (normalized === "golden circle") {
    return "golden-circle";
  }

  if (normalized === "royal balcony") {
    return "royal-balcony";
  }

  if (normalized === "elevated stage") {
    return "elevated-stage";
  }

  return "middle-ring";
}

function getCustomerName(
  customer?: SupabaseBookingAggregateRow["customer_row"],
) {
  const fullName = [
    customer?.first_name?.trim(),
    customer?.surname?.trim(),
  ]
    .filter(Boolean)
    .join(" ")
    .trim();

  return fullName || "Imported Guest";
}

function getDemoCustomerFromCustomerRow(
  customer?: SupabaseBookingAggregateRow["customer_row"],
) {
  if (!customer) {
    return null;
  }

  return {
    email: customer.email ?? "",
    name: getCustomerName(customer),
    phone: customer.mobile ?? "",
  };
}

function toCommunicationTrigger(
  type: SupabaseCommunicationType,
): CommunicationTrigger {
  if (type === "booking_confirmation") {
    return "booking-confirmation";
  }

  if (type === "payment_confirmation") {
    return "payment-confirmation";
  }

  if (type === "reservation_confirmed") {
    return "reservation-confirmed";
  }

  if (type === "reservation_pending") {
    return "reservation-pending";
  }

  if (type === "complimentary_booking") {
    return "complimentary-booking";
  }

  if (type === "corporate_tentative_booking") {
    return "corporate-tentative-booking";
  }

  if (type === "show_reminder") {
    return "show-reminder";
  }

  if (type === "post_show_review") {
    return "post-show-review";
  }

  if (type === "refund_notice") {
    return "cancellation-refund";
  }

  if (type === "operational_broadcast") {
    return "operational-broadcast";
  }

  return "custom-message";
}

function toSupabaseType(
  trigger?: CommunicationTrigger,
): SupabaseCommunicationType {
  if (trigger === "booking-confirmation") {
    return "booking_confirmation";
  }

  if (trigger === "payment-confirmation") {
    return "payment_confirmation";
  }

  if (trigger === "reservation-confirmed") {
    return "reservation_confirmed";
  }

  if (trigger === "reservation-pending") {
    return "reservation_pending";
  }

  if (trigger === "complimentary-booking") {
    return "complimentary_booking";
  }

  if (trigger === "corporate-tentative-booking") {
    return "corporate_tentative_booking";
  }

  if (trigger === "show-reminder") {
    return "show_reminder";
  }

  if (trigger === "post-show-review") {
    return "post_show_review";
  }

  if (trigger === "cancellation-refund") {
    return "refund_notice";
  }

  if (trigger === "operational-broadcast") {
    return "operational_broadcast";
  }

  return "custom_message";
}

function toCommunicationChannel(
  channel: SupabaseCommunicationChannel,
): CommunicationChannel {
  if (channel === "whatsapp" || channel === "internal_note") {
    return "email";
  }

  return channel;
}

function toSupabaseChannel(channel: CommunicationChannel) {
  return channel;
}

function toCommunicationRecord(
  row: SupabaseCommunicationRow,
): CommunicationRecord {
  return {
    channel: toCommunicationChannel(row.channel),
    id: row.id,
    message: row.message,
    sentAt: row.sent_at ?? row.created_at,
    status:
      row.status === "failed" || row.status === "suppressed"
        ? row.status
        : "sent",
    subject: row.subject ?? undefined,
    trigger: toCommunicationTrigger(row.type),
  };
}

function toLifecycleEvent(row: SupabaseLifecycleEventRow): BookingLifecycleEvent {
  return {
    createdAt: row.created_at,
    fromStatus: row.from_status
      ? toDemoBookingStatus(row.from_status)
      : undefined,
    id: row.id,
    note: row.note ?? row.reason ?? undefined,
    toStatus: toDemoBookingStatus(row.to_status),
  };
}

function parseShowNotes(notes: string | null) {
  if (!notes?.startsWith(showMetadataPrefix)) {
    return "";
  }

  try {
    return (
      (JSON.parse(notes.slice(showMetadataPrefix.length)) as { legacyId?: string })
        .legacyId ?? ""
    );
  } catch {
    return "";
  }
}

function parseBookingNotes(notes: string | null) {
  if (!notes?.startsWith(bookingMetadataPrefix)) {
    return undefined;
  }

  try {
    return JSON.parse(notes.slice(bookingMetadataPrefix.length)) as DemoBooking;
  } catch {
    return undefined;
  }
}

function serializeBookingNotes(booking: DemoBooking) {
  return `${bookingMetadataPrefix}${JSON.stringify(booking)}`;
}

async function getShowRows() {
  const supabase = getSupabaseClient();

  if (!supabase) {
    return null;
  }

  const { data, error } = await supabase.from("shows").select("id,date,time,notes");

  if (error) {
    console.error("[Zingara Supabase] Failed to load booking shows", error);
    return null;
  }

  return (data ?? []) as SupabaseShowRow[];
}

function getShowIdFromDateTime(date: string, time: string) {
  return `show-${date}-${time.slice(0, 5).replace(":", "")}`;
}

function getBookingDateTimeParts(booking: DemoBooking) {
  const matchedDateTime = booking.bookingDate.match(
    /(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/,
  );

  if (!matchedDateTime) {
    return undefined;
  }

  return {
    date: matchedDateTime[1],
    time: matchedDateTime[2],
  };
}

async function getSupabaseShowId(booking: DemoBooking) {
  if (!booking.showId) {
    return undefined;
  }

  const showRows = await getShowRows();
  const bookingDateTime = getBookingDateTimeParts(booking);
  const matchedShow = showRows?.find(
    (show) =>
      parseShowNotes(show.notes) === booking.showId ||
      show.id === booking.showId ||
      getShowIdFromDateTime(show.date, show.time) === booking.showId ||
      (bookingDateTime &&
        show.date === bookingDateTime.date &&
        show.time.slice(0, 5) === bookingDateTime.time),
  );

  return matchedShow?.id;
}

async function getLegacyShowId(supabaseShowId: string) {
  const showRows = await getShowRows();
  const matchedShow = showRows?.find((show) => show.id === supabaseShowId);

  return parseShowNotes(matchedShow?.notes ?? null) || supabaseShowId;
}

async function toSupabaseBooking(booking: DemoBooking) {
  const customerId = await getOrCreateCustomerIdFromInfo(booking.customer);
  const showId = await getSupabaseShowId(booking);

  console.log("[Zingara Supabase Diagnostics] Booking relation mapping", {
    bookingDate: booking.bookingDate,
    bookingReference: booking.reference,
    customerId,
    showId,
    sourceShowId: booking.showId,
  });

  if (!customerId || !showId) {
    console.log("[Zingara Supabase Diagnostics] toSupabaseBooking returned undefined", {
      bookingReference: booking.reference,
      customerId,
      showId,
    });
    console.error("[Zingara Supabase] Failed to map booking relations", {
      bookingDate: booking.bookingDate,
      bookingReference: booking.reference,
      customerId,
      showId,
      sourceShowId: booking.showId,
    });
    return undefined;
  }

  return {
    addons_total: booking.addonsTotal ?? 0,
    amount_paid: booking.amountPaid ?? 0,
    balance_outstanding: booking.balanceDue ?? 0,
    booking_reference: booking.reference,
    booking_source: booking.source ?? "online",
    booking_status: toSupabaseBookingStatus(booking.status),
    company_name:
      booking.source === "corporate-direct"
        ? booking.operationalNotes?.match(/^Company: (.+)$/m)?.[1] ?? null
        : null,
    company_id: booking.companyId ?? null,
    customer_id: customerId,
    dietary_requirements:
      booking.operationalNotes?.match(/^Dietary: (.+)$/m)?.[1] ?? null,
    discount_amount: booking.discountAmount ?? 0,
    guest_count: booking.partySize,
    notes: serializeBookingNotes(booking),
    payment_status: toSupabasePaymentStatus(booking.paymentStatus),
    section: booking.zoneTitle,
    service_fee: booking.serviceFeeAmount ?? 0,
    show_id: showId,
    subtotal_amount: booking.subtotalPrice ?? booking.totalPrice,
    table_id: null,
    total_amount: booking.totalPrice,
  };
}

function mergeCommunicationHistory(
  booking: DemoBooking,
  rows: SupabaseCommunicationRow[] = [],
) {
  const supabaseCommunications = rows.map(toCommunicationRecord);

  return [
    ...supabaseCommunications,
    ...(booking.communicationHistory ?? []).filter(
      (communication) =>
        !rows.some(
          (row) =>
            row.channel === toSupabaseChannel(communication.channel) &&
            row.message === communication.message &&
            row.sent_at === communication.sentAt &&
            row.subject === (communication.subject ?? null) &&
            row.type === toSupabaseType(communication.trigger),
        ),
    ),
  ].sort(
    (left, right) =>
      new Date(right.sentAt).getTime() - new Date(left.sentAt).getTime(),
  );
}

function mergeLifecycleHistory(
  booking: DemoBooking,
  rows: SupabaseLifecycleEventRow[] = [],
) {
  const supabaseEvents = rows.map(toLifecycleEvent);
  const persistedKeys = new Set(supabaseEvents.map(lifecycleEventKey));

  return [
    ...supabaseEvents,
    ...(booking.lifecycleHistory ?? []).filter(
      (event) => !persistedKeys.has(lifecycleEventKey(event)),
    ),
  ].sort(
    (left, right) =>
      new Date(right.createdAt).getTime() -
      new Date(left.createdAt).getTime(),
  );
}

async function toDemoBooking(row: SupabaseBookingAggregateRow): Promise<DemoBooking> {
  const metadataBooking = parseBookingNotes(row.notes);
  const promoRedemption = getPersistedPromoRedemption(row);
  const reservationTableClaims = getReservationTableClaims(row);
  const capacityZoneExcluded =
    row.section?.trim().toLowerCase() === "full show buyout" &&
    !row.zone_entitlements?.length;

  if (metadataBooking) {
    const authoritativeCustomer = getDemoCustomerFromCustomerRow(
      row.customer_row,
    );
    const authoritativeShowId =
      parseShowNotes(row.show_row?.notes ?? null) || row.show_id;
    const authoritativeZoneId = normalizeBookingSection(
      row.table_row?.section ?? row.section ?? metadataBooking.zoneId,
    );
    const hasReleasedCancelledTable =
      row.booking_status === "cancelled" && !row.table_id;
    const authoritativeTableNumber = row.table_id
      ? reservationTableClaims.map((table) => table.tableCode).join(" + ") ||
        (row.table_row?.table_code ?? metadataBooking.tableNumber)
      : hasReleasedCancelledTable
        ? "Released"
        : "Requires floor assignment";
    const booking = {
      ...metadataBooking,
      addonsTotal: row.addons_total,
      amountPaid: row.amount_paid,
      attendanceResponse: row.attendance_response ?? undefined,
      attendanceRespondedAt: row.attendance_responded_at ?? undefined,
      customer: authoritativeCustomer ?? metadataBooking.customer,
      customerId: row.customer_id,
      companyId: row.company_id ?? undefined,
      companyName:
        resolveBookingCompanyName({
          linkedCompany: row.company_row,
          storedCompanyName: row.company_name,
        }) || undefined,
      archivedAt: row.archived_at ?? metadataBooking.archivedAt,
      archivedBy: row.archived_by ?? metadataBooking.archivedBy,
      archiveReason: row.archive_reason ?? metadataBooking.archiveReason,
      balanceDue: row.balance_outstanding,
      buyoutReviewReason: row.buyout_review_reason ?? undefined,
      capacityZoneExcluded,
      bookingOrigin: row.booking_origin ?? "legacy_unknown",
      createdAt: row.created_at,
      corporateRequestId: row.corporate_request_id ?? undefined,
      createdByStaffId: row.created_by_staff_id ?? undefined,
      createdByStaffName: resolveStaffDisplayName(row.created_by_staff),
      corporatePaymentDeadline: row.corporate_payment_deadline ?? undefined,
      corporatePaymentExpiredAt: row.corporate_payment_expired_at ?? undefined,
      corporatePaymentReminderAt: row.corporate_payment_reminder_at ?? undefined,
      corporatePaymentReminderSentAt:
        row.corporate_payment_reminder_sent_at ?? undefined,
      discountAmount: row.discount_amount,
      guestReductionSummary: reductionAllocationSummary(row.notes),
      gratuityCollectedAmount: readReductionAllocation(row.notes)?.ticketGratuityAmount ?? Number(
        (Array.isArray(row.legacy_payment_evidence)
          ? row.legacy_payment_evidence[0]?.ticket_gratuity_amount
          : row.legacy_payment_evidence?.ticket_gratuity_amount) ?? 0,
      ),
      partySize: row.guest_count,
      guestAllocations:
        row.guest_allocations ?? metadataBooking.guestAllocations,
      paymentStatus: toDemoPaymentStatus(row.payment_status),
      promoCode: promoRedemption?.code,
      promoRedemption,
      reference: row.booking_reference,
      reservationTableClaims,
      serviceFeeAmount: row.service_fee,
      source: row.booking_source as DemoBooking["source"],
      status: toDemoBookingStatus(row.booking_status),
      supabaseBookingId: row.id,
      subtotalPrice: row.subtotal_amount,
      tableId: hasReleasedCancelledTable
        ? ""
        : row.table_id ?? "requires-floor-assignment",
      tableNumber: authoritativeTableNumber,
      totalPrice: row.total_amount,
      updatedAt: row.updated_at,
      showId: authoritativeShowId,
      zoneId: authoritativeZoneId,
      zoneEntitlements: row.zone_entitlements ?? undefined,
      zoneTitle: getDisplayZoneTitle(
        authoritativeZoneId,
        row.table_id ? row.section ?? metadataBooking.zoneTitle : metadataBooking.zoneTitle,
      ),
    };

    return {
      ...booking,
      communicationHistory: mergeCommunicationHistory(
        booking,
        row.communication_rows,
      ),
      lifecycleHistory: mergeLifecycleHistory(booking, row.lifecycle_event_rows),
      zoneTitle: getDisplayZoneTitle(booking.zoneId, booking.zoneTitle),
    };
  }

  const showReference = parseShowNotes(row.show_row?.notes ?? null) || row.show_id;
  const zoneId = normalizeBookingSection(row.table_row?.section ?? row.section);
  const zoneTitle = getDisplayZoneTitle(zoneId, row.section ?? undefined);
  const floorAssignmentRequired = !row.table_id;
  const tableNumber = floorAssignmentRequired
    ? "Requires floor assignment"
    : reservationTableClaims.map((table) => table.tableCode).join(" + ") ||
      (row.table_row?.table_code ?? "Assigned table");
  const booking: DemoBooking = {
    addons: [],
    addonsTotal: row.addons_total,
    customerId: row.customer_id,
    companyId: row.company_id ?? undefined,
    companyName:
      resolveBookingCompanyName({
        linkedCompany: row.company_row,
        storedCompanyName: row.company_name,
      }) || undefined,
    amountPaid: row.amount_paid,
    attendanceResponse: row.attendance_response ?? undefined,
    attendanceRespondedAt: row.attendance_responded_at ?? undefined,
    archivedAt: row.archived_at ?? undefined,
    archivedBy: row.archived_by ?? undefined,
    archiveReason: row.archive_reason ?? undefined,
    balanceDue: row.balance_outstanding,
    buyoutReviewReason: row.buyout_review_reason ?? undefined,
    capacityZoneExcluded,
    bookingOrigin: row.booking_origin ?? "legacy_unknown",
    bookingDate: "",
    communicationHistory: [],
    createdAt: row.created_at,
    corporateRequestId: row.corporate_request_id ?? undefined,
    createdByStaffId: row.created_by_staff_id ?? undefined,
    createdByStaffName: resolveStaffDisplayName(row.created_by_staff),
    corporatePaymentDeadline: row.corporate_payment_deadline ?? undefined,
    corporatePaymentExpiredAt: row.corporate_payment_expired_at ?? undefined,
    corporatePaymentReminderAt: row.corporate_payment_reminder_at ?? undefined,
    corporatePaymentReminderSentAt:
      row.corporate_payment_reminder_sent_at ?? undefined,
    customer: getDemoCustomerFromCustomerRow(row.customer_row) ?? {
      email: "",
      name: "Imported Guest",
      phone: "",
    },
    discountAmount: row.discount_amount,
    lifecycleHistory: [],
    operationalNotes: row.notes ?? "",
    partySize: row.guest_count,
    guestAllocations: row.guest_allocations ?? undefined,
    paymentStatus: toDemoPaymentStatus(row.payment_status),
    promoCode: promoRedemption?.code,
    promoRedemption,
    reservationTableClaims,
    pricePerPerson:
      row.guest_count > 0 ? Math.round(row.total_amount / row.guest_count) : 0,
    reference: row.booking_reference,
    serviceFeeAmount: row.service_fee,
    showId: showReference,
    source: row.booking_source as DemoBooking["source"],
    status: toDemoBookingStatus(row.booking_status),
    supabaseBookingId: row.id,
    subtotalPrice: row.subtotal_amount,
    tableId: row.table_id ?? "requires-floor-assignment",
    tableNumber,
    ticketCode: createTicketCode(row.booking_reference),
    totalPrice: row.total_amount,
    updatedAt: row.updated_at,
    zoneId,
    zoneEntitlements: row.zone_entitlements ?? undefined,
    zoneTitle,
  };

  return {
    ...booking,
    communicationHistory: mergeCommunicationHistory(
      booking,
      row.communication_rows,
    ),
    lifecycleHistory: mergeLifecycleHistory(booking, row.lifecycle_event_rows),
  };
}

type GetBookingsOptions = {
  includeHistory?: boolean;
  reference?: string;
  showId?: string;
  throwOnError?: boolean;
};

async function getSupabaseBookings(options: GetBookingsOptions = {}) {
  try {
    const searchParams = new URLSearchParams();

    if (options.includeHistory === false) {
      searchParams.set("includeHistory", "0");
    }

    if (options.reference) {
      searchParams.set("reference", options.reference);
    }

    if (options.showId) {
      searchParams.set("showId", options.showId);
    }

    const query = searchParams.toString();
    const payload = await fetchSupabaseApi<{
      rows: SupabaseBookingAggregateRow[];
    }>(
      `/api/admin/bookings${query ? `?${query}` : ""}`,
    );

    return payload.rows ?? [];
  } catch (error) {
    console.error("[Zingara Supabase] Failed to load bookings", error);

    if (options.throwOnError) {
      throw error;
    }

    return null;
  }
}

export async function getBookings(options: GetBookingsOptions = {}) {
  const rows = await getSupabaseBookings(options);

  if (!rows) {
    return [];
  }

  return Promise.all(rows.map(toDemoBooking));
}

export async function getBookingsPage(
  filters: AdminBookingListFilters,
  options: { signal?: AbortSignal } = {},
) {
  const searchParams = adminBookingListSearchParams(filters);
  searchParams.set("includeHistory", "0");
  const payload = await fetchSupabaseApi<{
    addonOptions: Array<{ value: string; label: string }>;
    archivedTotal: number;
    page: number;
    pageSize: number;
    promoOptions: string[];
    rows: SupabaseBookingAggregateRow[];
    total: number;
  }>(`/api/admin/bookings?${searchParams.toString()}`, {
    signal: options.signal,
  });

  return {
    addonOptions: payload.addonOptions ?? [],
    archivedTotal: payload.archivedTotal ?? 0,
    page: payload.page ?? filters.page,
    pageSize: payload.pageSize ?? filters.pageSize,
    promoOptions: payload.promoOptions ?? [],
    rows: await Promise.all((payload.rows ?? []).map(toDemoBooking)),
    total: payload.total ?? 0,
  };
}

export async function getBooking(
  id: string,
  options: Pick<GetBookingsOptions, "includeHistory"> = {},
) {
  const bookings = await getBookings({
    includeHistory: options.includeHistory,
    reference: id,
    throwOnError: true,
  });

  return bookings.find(
    (booking) => booking.reference === id || booking.ticketCode === id,
  );
}

export async function getBookingHistories(reference?: string) {
  const searchParams = new URLSearchParams({ historyOnly: "1" });
  if (reference) {
    searchParams.set("reference", reference);
  }
  const payload = await fetchSupabaseApi<{
    rows: Array<{
      booking_reference: string;
      communication_rows?: SupabaseCommunicationRow[];
      lifecycle_event_rows?: SupabaseLifecycleEventRow[];
    }>;
  }>(`/api/admin/bookings?${searchParams.toString()}`);

  return new Map(
    (payload.rows ?? []).map((row) => [
      row.booking_reference,
      {
        communicationHistory: (row.communication_rows ?? []).map(
          toCommunicationRecord,
        ),
        lifecycleHistory: (row.lifecycle_event_rows ?? []).map(
          toLifecycleEvent,
        ),
      },
    ]),
  );
}

export async function getSupabaseBookingId(reference: string) {
  try {
    const payload = await fetchSupabaseApi<{ rows: SupabaseBookingRow[] }>(
      `/api/admin/bookings?reference=${encodeURIComponent(reference)}`,
    );

    return payload.rows[0]?.id;
  } catch (error) {
    console.error("[Zingara Supabase] Failed to resolve booking id", error);
    return undefined;
  }
}

export type CreateBookingResult = {
  bookingId?: string;
  customerId?: string;
  paymentId?: string;
  tableId?: string;
  tableNumber?: string;
  ticketId?: string | null;
};

export async function createBooking(booking: DemoBooking, journeyId?: string | null) {
  const result = await fetchSupabaseApi<CreateBookingResult>("/api/bookings", {
    body: {
      attribution: getAdvertisingAttributionSnapshot(),
      booking,
      journeyId,
    },
    method: "POST",
  });

  return {
    ...booking,
    tableId: result.tableId ?? booking.tableId,
    tableNumber: result.tableNumber ?? booking.tableNumber,
  };
}

export async function createAdminBooking(
  booking: DemoBooking,
  journeyId?: string | null,
  calendarBookingContext?: CalendarBookingLockContext | null,
  allowPotentialDuplicate = false,
  twoSeaterOverrideReason?: string,
  restrictedShowApprovalReason?: string,
) {
  const result = await fetchSupabaseApi<CreateBookingResult>(
    "/api/admin/bookings",
    {
      body: {
        allowPotentialDuplicate,
        booking,
        calendarBookingContext,
        journeyId,
        restrictedShowApprovalReason,
        twoSeaterOverrideReason,
      },
      method: "POST",
    },
  );

  return {
    ...booking,
    tableId: result.tableId ?? booking.tableId,
    tableNumber: result.tableNumber ?? booking.tableNumber,
  };
}

export async function updateBooking(
  booking: DemoBooking,
  previousBooking: DemoBooking = booking,
  twoSeaterOverrideReason?: string,
) {
  await fetchSupabaseApi("/api/admin/bookings", {
    body: {
      action: "update-state",
      booking,
      expectedUpdatedAt: previousBooking.updatedAt,
      previousBooking,
      twoSeaterOverrideReason,
    },
    method: "PATCH",
  });

  return booking;
}

export type BookingTableAssignmentResult = {
  bookingId: string;
  bookingReference: string;
  showId: string;
  tableCode: string;
  tableId: string;
};

export async function assignBookingTable(booking: DemoBooking) {
  return fetchSupabaseApi<BookingTableAssignmentResult>(
    "/api/admin/bookings",
    {
      body: {
        action: "assign-table",
        booking,
      },
      method: "PATCH",
    },
  );
}

export async function mapBookingPhysicalTable(input: {
  bookingReference: string;
  targetTableId: string;
}) {
  return fetchSupabaseApi<BookingTableAssignmentResult>(
    "/api/admin/bookings",
    {
      body: {
        action: "map-physical-table",
        ...input,
      },
      method: "PATCH",
    },
  );
}

export type BookingZoneTableSetResult = {
  booking_id: string;
  booking_reference: string;
  combined_capacity: number;
  previous_section: string;
  previous_table_ids: string[];
  section: string;
  table_codes: string[];
  table_ids: string[];
};

export async function reallocateBookingZoneTables(input: {
  bookingReference: string;
  expectedTableIds: string[];
  expectedUpdatedAt: string;
  targetTableIds: string[];
  targetZone: string;
}) {
  const response = await fetchSupabaseApi<{
    ok: true;
    result: BookingZoneTableSetResult;
  }>("/api/admin/bookings", {
    body: { action: "reallocate-zone-tables", ...input },
    method: "PATCH",
  });

  return response.result;
}

export type CorporateZoneTransferResult = {
  booking_id: string;
  booking_reference: string;
  idempotent: boolean;
  released_table_claims?: number;
  section: string;
  show_id: string;
  table_id: null;
};

export async function transferCorporateBookingZone(input: {
  bookingReference: string;
  expectedShowId: string;
  expectedTableId: string | null;
  expectedUpdatedAt: string;
  expectedZone: string;
  targetZone: string;
}) {
  const response = await fetchSupabaseApi<{
    ok: true;
    result: CorporateZoneTransferResult;
  }>("/api/admin/bookings", {
    body: { action: "transfer-corporate-zone", ...input },
    method: "PATCH",
  });

  return response.result;
}

export type CorporateZoneEntitlementUpdateResult = {
  booking_reference: string;
  idempotent: boolean;
  ready: boolean;
  zone_entitlements: Array<{ pax: number; zoneId: string }>;
};

export async function updateCorporateBookingZoneEntitlements(input: {
  bookingReference: string;
  expectedUpdatedAt: string;
  validateOnly?: boolean;
  zoneEntitlements: Array<{ pax: number; zoneId: string }>;
}) {
  const response = await fetchSupabaseApi<{
    ok: true;
    result: CorporateZoneEntitlementUpdateResult;
  }>("/api/admin/bookings", {
    body: { action: "update-corporate-zone-entitlements", ...input },
    method: "PATCH",
  });

  return response.result;
}

export type BookingShowTransferResult = {
  bookingId: string;
  bookingReference: string;
  destinationShowId: string;
  idempotent: boolean;
  tableAssigned: boolean;
  tableCode: string | null;
  tableId: string | null;
};

export async function transferBookingShow(input: {
  bookingReference: string;
  destinationShowId: string;
  expectedShowId: string;
  restrictedShowApprovalReason?: string;
  twoSeaterOverrideReason?: string;
}) {
  return fetchSupabaseApi<BookingShowTransferResult>("/api/admin/bookings", {
    body: {
      action: "transfer-show",
      ...input,
    },
    method: "PATCH",
  });
}

export async function persistBookingCancellation(booking: DemoBooking) {
  let result: { idempotent?: boolean };

  try {
    result = await fetchSupabaseApi<{ idempotent?: boolean }>(
      "/api/admin/bookings",
      {
      body: {
        action: "cancel",
        booking,
      },
      method: "PATCH",
      },
    );
  } catch (error) {
    console.error("[Zingara Supabase] Failed to cancel booking", error);
    throw error;
  }

  return {
    bookings: await getBookings(),
    idempotent: Boolean(result.idempotent),
  };
}

export type BookingCancellationPreview = {
  bookingReference: string;
  bookingStatus: string;
  cutoffAt: string;
  cutoffDays: number;
  depositAmount: number | null;
  forfeitedAmount: number;
  fullRefundWindow: boolean;
  manualRefundRequired: boolean;
  paidAmount: number;
  performance: {
    date: string;
    name: string;
    time: string;
    venue: string;
  };
  policySummary: string;
  refundableAmount: number;
  refundState: string;
  stateFingerprint: string;
  updatedAt: string;
};

export async function previewManagedBookingCancellation(
  bookingReference: string,
) {
  return fetchSupabaseApi<{
    bookingKind: "corporate" | "standard";
    preview: BookingCancellationPreview;
  }>("/api/admin/bookings/manage", {
    body: { action: "cancellation-preview", bookingReference },
    method: "POST",
  });
}

export async function persistManagedBookingCancellation(input: {
  bookingReference: string;
  expectedUpdatedAt: string;
  reason: string;
  stateFingerprint: string;
}) {
  const result = await fetchSupabaseApi<{ idempotent?: boolean }>(
    "/api/admin/bookings/manage",
    {
      body: { action: "cancel", ...input },
      method: "POST",
    },
  );

  return {
    bookings: await getBookings(),
    idempotent: Boolean(result.idempotent),
  };
}

export async function archiveBookings(
  references: string[],
  reason = "Archived by Super Admin.",
) {
  await fetchSupabaseApi("/api/admin/bookings", {
    body: {
      action: "archive",
      reason,
      references,
    },
    method: "PATCH",
  });

  return getBookings();
}

export async function restoreBookings(references: string[]) {
  await fetchSupabaseApi("/api/admin/bookings", {
    body: {
      action: "restore",
      references,
    },
    method: "PATCH",
  });

  return getBookings();
}

export async function deleteBooking(id: string) {
  try {
    await fetchSupabaseApi("/api/admin/bookings", {
      body: { reference: id },
      method: "DELETE",
    });
  } catch (error) {
    console.error("[Zingara Supabase] Failed to delete booking", error);
  }

  return getBookings();
}

export async function saveBookings(
  bookings: DemoBooking[],
  options: {
    createReferences?: string[];
    previousBookings?: DemoBooking[];
  } = {},
) {
  const createReferences = new Set(options.createReferences ?? []);
  const previousByReference = new Map(
    (options.previousBookings ?? []).map((booking) => [booking.reference, booking]),
  );
  const results = await Promise.allSettled(
    bookings.map(async (booking) => {
      const previousBooking = previousByReference.get(booking.reference);

      await fetchSupabaseApi("/api/admin/bookings", {
        body: createReferences.has(booking.reference)
          ? { booking }
          : {
              action: "update-state",
              booking,
              expectedUpdatedAt: previousBooking?.updatedAt ?? booking.updatedAt,
              previousBooking: previousBooking ?? booking,
            },
        method: createReferences.has(booking.reference) ? "POST" : "PATCH",
      });
    }),
  );
  const failedResult = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );

  if (failedResult) {
    console.error("[Zingara Supabase] Failed to save booking", failedResult.reason);
    throw failedResult.reason;
  }

  return getBookings();
}

export async function saveBookingMetadata(input: {
  attendingGuestName?: string | null;
  addons: BookingAddon[];
  bookingId?: string;
  bookingReference: string;
  expectedUpdatedAt?: string;
  operationalNotes: string;
}) {
  return fetchSupabaseApi<{
    attendingGuestName?: string | null;
    addons: BookingAddon[];
    addonsTotal: number;
    balanceDue: number;
    financialChanged: boolean;
    operationalNotes: string;
    paymentLinksInvalidated: number;
    serviceFeeAmount: number;
    subtotalPrice: number;
    totalPrice: number;
    updatedAt: string;
  }>("/api/admin/bookings", {
    body: {
      action: "update-metadata",
      ...input,
    },
    method: "PATCH",
  });
}
