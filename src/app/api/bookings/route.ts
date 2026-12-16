import { findBookingCustomer } from "@/lib/bookingCustomerIdentity";
import { normalizeAttendingGuestName } from "@/lib/bookingGuestName";
import { resolveBookingOutstandingBalance } from "@/lib/paymentControls";
import {
  type BookingLifecycleEvent,
  type BookingStatus,
  type CommunicationChannel,
  type CommunicationRecord,
  type CommunicationTrigger,
  type CustomerInfo,
  type DemoBooking,
  type DemoVenueSettings,
  type PaymentStatus,
  defaultVenueSettings,
  getDisplayZoneTitle,
  getVenueZoneSeatCapacity,
  getConfiguredZoneMaxSeats,
  calculateConfiguredDeposit,
  normalizeVenueSettings,
  getZoneSectionLookupTitles,
  normalizeShowLocation,
  seatingZones,
  isSeatingZoneEnabled,
  createTicketCode,
  getBookingTicketState,
  getTicketUrl,
} from "@/lib/zingaraDemo";
import { after } from "next/server";
import {
  calculatePublicBookingPricing,
  serviceFeeGuestThreshold,
  serviceFeeRate,
} from "@/lib/pricing";
import {
  getBookingAddonTotal,
  getPublicDietaryAddonCatalogue,
  hasPricedBookingAddons,
  normalizeInternalBookingAddons,
} from "@/lib/bookingAddons";
import { enforceDietaryAddonOrdering } from "@/lib/dietaryAddonOrdering";
import {
  enforceCorporateBookingSource,
  isCorporatePartySize,
} from "@/lib/bookingClassification";
import {
  resolveBookingCreationProvenance,
  resolveTrustedBookingSource,
  verifyInternalBookingHandoff,
} from "@/lib/bookingProvenance";
import {
  getFirstBookingCreateError,
  normalizeBookingCustomer,
  validateBookingCreate,
} from "@/lib/bookingCreateValidation";
import {
  getPhoneLookupVariants,
  normalizePhoneForComparison,
} from "@/lib/phone";
import { isStandardBookingZoneGuestCountAllowed } from "@/lib/bookingSeatingAvailability";
import { getSeatingBookingLimit } from "@/lib/seatingBookingLimits";
import { hasBookingOperationalAuthority } from "@/lib/bookingOperationalAuthority";
import {
  findDuplicateSentCommunication,
  insertCommunicationPayload,
} from "@/lib/email/communicationIdempotency";
import { validatePromoCode } from "@/lib/supabase/promoCodes";
import { normalizeTemporaryTableCustomPrice } from "@/lib/temporaryTablePricing";
import { sendOperationalCustomerEmail } from "@/lib/email/smtp";
import { notifyConfirmedDietaryOrderByBookingId } from "@/lib/email/dietaryOrderNotification";
import {
  recordPlatformEventBestEffort,
  recordPlatformFailureEventBestEffort,
  recoverPlatformIncidentBestEffort,
} from "@/lib/platformTelemetry";
import {
  checkRateLimit,
  rateLimitResponse,
} from "@/lib/rateLimit";
import {
  getAdminRoleFromName,
  getServiceClient,
  requireActiveStaff,
} from "@/lib/supabase/serverAdmin";
import { requirePublicMaintenanceAvailable } from "@/lib/platformMaintenance";
import { sendStaffPushNotification } from "@/lib/supabase/staffPush";
import { isPublicBookingOpen } from "@/lib/publicBookingSales";
import { getPublicBookingCutoff } from "@/lib/bookingDeadlines";
import {
  applyAuthoritativeComplimentaryBooking,
  isComplimentaryBooking,
  isSettledComplimentaryBooking,
  normalizeComplimentaryBookingCategory,
} from "@/lib/internalComplimentaryBooking";
import {
  applyCorporateInvoiceFinancials,
  isCorporateInvoicePaymentBasis,
  validateCorporateInvoiceFinancials,
} from "@/lib/corporateInvoicePayments";
import {
  getBookingCapacityConflictResponse,
  isBookingCapacityError,
  validateBookingCapacityIncrease,
} from "@/lib/supabase/bookingCapacity";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rolePermissions } from "@/lib/zingaraAccess";
import {
  createAgePolicyAcknowledgement,
  hasValidAgePolicyAcknowledgement,
} from "@/lib/ageRestrictionPolicy";
import { runPublicPaymentHoldCleanup } from "@/lib/workflows/publicPaymentHolds";
import {
  getBookingZoneEntitlements,
  validateCorporateZoneEntitlements,
} from "@/lib/corporateZoneEntitlements";
import {
  calculateGuestAllocationFinancials,
  deriveZoneEntitlements,
  getGuestAllocationTotals,
  validateBookingGuestAllocations,
  type BookingGuestAllocation,
  type BookingGuestAllocationDraft,
} from "@/lib/bookingGuestAllocations";
import { findPotentialInternalBookingDuplicates } from "@/lib/supabase/duplicateIntegrityServer";
import {
  type AdvertisingAttributionInput,
  recordAdvertisingAttributionBestEffort,
} from "@/lib/advertisingAttribution";
import {
  getShowSpecificZonePrice,
  isFullPaymentOnlyPolicy,
} from "@/lib/showSpecificPricing";
import { loadShowCustomPricing } from "@/lib/supabase/showSpecificPricingServer";
import { tryRecordAuditEvent } from "@/lib/supabase/serverAudit";
import { isPublicZoneSalesOpen } from "@/lib/supabase/publicShowAvailability";
import {
  isShowPubliclyBookable,
  publicShowUnavailableMessage,
  type ShowLifecycleStatus,
} from "@/lib/publicShowSales";
import {
  TWO_SEATER_BOOKING_LIMIT,
  TWO_SEATER_LIMIT_ERROR_CODE,
  isTwoSeaterLimitError,
} from "@/lib/twoSeaterBookingLimit";
import { loadTwoSeaterAlternativeShows } from "@/lib/twoSeaterBookingLimitServer";
import {
  authorizeTwoSeaterLimitOverride,
  canOverrideTwoSeaterLimit,
  normalizeTwoSeaterOverrideReason,
} from "@/lib/twoSeaterOverrideServer";
import {
  getInternalShowBookingDecision,
  isInternalShowApprovalReasonValid,
  normalizeInternalShowApprovalReason,
} from "@/lib/internalShowBookingPolicy";
import {
  recordPublicBookingFailureAfterResponse,
  type PublicBookingFailureReason,
} from "@/lib/bookingFailureTracking";

export const dynamic = "force-dynamic";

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

type SupabasePaymentStatus =
  | "cancelled"
  | "comp_vip"
  | "deposit_paid"
  | "fully_paid"
  | "pending_payment"
  | "refunded";

type SupabasePaymentType =
  | "adjustment"
  | "balance"
  | "comp"
  | "deposit"
  | "full_payment"
  | "refund";

type SupabaseTicketStatus =
  | "cancelled"
  | "checked_in"
  | "expired"
  | "issued"
  | "refunded"
  | "valid"
  | "void";

type CustomerPreferences = {
  customerKey?: string;
  vipTags?: string[];
};

type SupabaseCustomerRow = {
  email: string | null;
  first_name: string;
  id: string;
  mobile: string | null;
  preferences: CustomerPreferences | null;
  surname: string | null;
};

type SupabaseShowRow = {
  date: string;
  id: string;
  notes: string | null;
  status: ShowLifecycleStatus;
  time: string;
  venue: string | null;
};

type CustomPricedTemporaryTableRow = {
  availability_scope: string;
  booking_id: string | null;
  capacity: number | null;
  custom_price_per_person: number | null;
  id: string;
  is_override: boolean;
  is_physical: boolean;
  merged_from: string[] | null;
  merged_parent_id: string | null;
  section: string;
  show_id: string;
  status: string;
  table_code: string;
};

type BookingTableReservationClaim = {
  capacity: number;
  primary?: boolean;
  section: string;
  tableCode: string;
};

type BookingWithReservationClaims = DemoBooking & {
  reservationTableClaims?: BookingTableReservationClaim[];
};

type ReservePublicBookingResult = {
  booking_id?: string;
  claimed_table_ids?: string[];
  customer_id?: string;
  payment_id?: string;
  status?: "already_exists" | "conflict" | "success";
  table_code?: string;
  table_id?: string;
};

function normalizeReservationClaimSection(
  section: string | null | undefined,
  fallbackZoneTitle: string,
) {
  const rawSection = section?.trim() || fallbackZoneTitle;
  const matchedZone = seatingZones.find(
    (zone) =>
      zone.id === rawSection ||
      getZoneSectionLookupTitles(zone.id, zone.title)
        .map((title) => title.toLowerCase())
        .includes(rawSection.toLowerCase()),
  );

  return matchedZone?.id ?? rawSection;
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

function toSupabaseCommunicationType(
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

function toSupabaseCommunicationChannel(
  channel: CommunicationChannel,
): SupabaseCommunicationChannel {
  return channel;
}

function toSupabaseTicketStatus(booking: DemoBooking): SupabaseTicketStatus {
  const state = getBookingTicketState(booking);

  if (state === "Cancelled") {
    return "cancelled";
  }

  if (state === "Checked In") {
    return "checked_in";
  }

  if (state === "Refunded") {
    return "refunded";
  }

  if (state === "Active" || state === "Completed") {
    return "valid";
  }

  return "issued";
}

function getPaymentType(booking: DemoBooking): SupabasePaymentType {
  if (booking.paymentStatus === "refunded" || booking.status === "refunded") {
    return "refund";
  }

  if (booking.paymentStatus === "comp-vip") {
    return "comp";
  }

  if (booking.paymentStatus === "deposit-paid") {
    return "deposit";
  }

  if (booking.paymentStatus === "fully-paid") {
    return "full_payment";
  }

  return booking.paymentOption === "deposit" ? "deposit" : "full_payment";
}

function getPaymentAmount(booking: DemoBooking) {
  if (
    booking.paymentStatus === "refunded" ||
    booking.status === "refunded" ||
    booking.paymentStatus === "comp-vip"
  ) {
    return 0;
  }

  return booking.amountPaid ?? 0;
}

function isAwaitingExternalPayment(booking: DemoBooking) {
  return (
    booking.status === "pending-payment" &&
    booking.paymentStatus === "pending-payment" &&
    (booking.amountPaid ?? 0) === 0
  );
}

function getCustomerKey(customer: CustomerInfo) {
  const email = customer.email?.trim().toLowerCase();
  const phone = normalizePhoneForComparison(customer.phone);
  const name = customer.name?.trim().toLowerCase();

  return email || phone || name || "unknown-customer";
}

function splitCustomerName(name: string | undefined, fallbackKey: string) {
  const trimmedName = name?.trim() || fallbackKey;
  const [firstName = trimmedName, ...surnameParts] = trimmedName.split(/\s+/);

  return {
    firstName,
    surname: surnameParts.join(" ") || null,
  };
}

function getCustomerPayload(customer: CustomerInfo) {
  const customerKey = getCustomerKey(customer);
  const nameParts = splitCustomerName(customer.name, customerKey);

  return {
    dietary_requirements: null,
    email: customer.email?.trim().toLowerCase() || null,
    first_name: nameParts.firstName,
    mobile: customer.phone?.trim() || null,
    preferences: {
      customerKey,
      vipTags: [],
    },
    relationship_notes: "",
    surname: nameParts.surname,
    vip_status: null,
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

function serializeBookingNotes(booking: DemoBooking) {
  return `${bookingMetadataPrefix}${JSON.stringify(booking)}`;
}

function isSameCommunication(
  row: {
    booking_id: string | null;
    channel: SupabaseCommunicationChannel;
    customer_id: string | null;
    message: string;
    sent_at: string | null;
    subject: string | null;
    type: SupabaseCommunicationType;
  },
  payload: ReturnType<typeof getCommunicationPayload>,
) {
  return (
    row.booking_id === payload.booking_id &&
    row.channel === payload.channel &&
    row.customer_id === payload.customer_id &&
    row.message === payload.message &&
    row.sent_at === payload.sent_at &&
    row.subject === payload.subject &&
    row.type === payload.type
  );
}

async function ensureLifecycleEventOnce(
  supabase: SupabaseClient,
  payload: ReturnType<typeof getLifecyclePayload>,
) {
  const { error } = await supabase.rpc("ensure_booking_lifecycle_event_once", {
    p_booking_id: payload.booking_id,
    p_created_at: payload.created_at,
    p_from_status: payload.from_status,
    p_note: payload.note,
    p_to_status: payload.to_status,
  });

  if (error) {
    throw error;
  }
}

async function upsertCustomer(
  supabase: SupabaseClient,
  customer: CustomerInfo,
) {
  const payload = getCustomerPayload(customer);
  const mobile = normalizePhoneForComparison(customer.phone);

  async function loadMatchingCustomer() {
    // Email owns a unique database constraint, so resolve it independently and
    // first. A combined email/mobile OR lookup can select the wrong identity or
    // miss the row that will reject a subsequent insert.
    if (payload.email) {
      const { data: emailMatch, error: emailLoadError } = await supabase
        .from("customers")
        .select("id,email,mobile,first_name,surname,preferences")
        .is("merged_into_customer_id", null)
        .eq("email", payload.email)
        .maybeSingle();

      if (emailLoadError) {
        throw emailLoadError;
      }

      if (emailMatch) {
        return emailMatch as SupabaseCustomerRow;
      }
    }

    if (!mobile) {
      return undefined;
    }

    const mobileVariants = getPhoneLookupVariants(customer.phone);
    const { data: rows, error: loadError } = await supabase
      .from("customers")
      .select("id,email,mobile,first_name,surname,preferences")
      .is("merged_into_customer_id", null)
      .in("mobile", mobileVariants);

    if (loadError) {
      throw loadError;
    }

    return findBookingCustomer((rows ?? []) as SupabaseCustomerRow[], customer);
  }

  const existingCustomer = await loadMatchingCustomer();

  if (existingCustomer) {
    return existingCustomer.id;
  }

  const { data, error } = await supabase
    .from("customers")
    .insert(payload)
    .select("id")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") {
      const concurrentlyInsertedCustomer = await loadMatchingCustomer();

      if (concurrentlyInsertedCustomer) {
        return concurrentlyInsertedCustomer.id;
      }
    }

    throw error;
  }

  return (data as { id?: string } | null)?.id;
}

async function getSupabaseShowId(
  supabase: SupabaseClient,
  booking: DemoBooking,
) {
  return (await getSupabaseShowRow(supabase, booking))?.id;
}

async function getSupabaseShowRow(
  supabase: SupabaseClient,
  booking: DemoBooking,
) {
  if (!booking.showId) {
    return undefined;
  }

  const { data, error } = await supabase
    .from("shows")
    .select("id,date,time,notes,status,venue");

  if (error) {
    throw error;
  }

  const showRows = (data ?? []) as SupabaseShowRow[];
  const bookingDateTime = getBookingDateTimeParts(booking);
  const matchedShow = showRows.find(
    (show) =>
      parseShowNotes(show.notes) === booking.showId ||
      show.id === booking.showId ||
      getShowIdFromDateTime(show.date, show.time) === booking.showId ||
      (bookingDateTime &&
        show.date === bookingDateTime.date &&
        show.time.slice(0, 5) === bookingDateTime.time),
  );

  return matchedShow;
}

function getBookingPayload(
  booking: DemoBooking,
  customerId: string,
  showId: string,
  tableId: string | null = null,
) {
  const bookingSource = enforceCorporateBookingSource(
    booking.partySize,
    booking.source,
  );
  const classifiedBooking = { ...booking, source: bookingSource };
  const payload: Record<string, unknown> = {
    addons_total: booking.addonsTotal ?? 0,
    amount_paid: booking.amountPaid ?? 0,
    balance_outstanding: booking.balanceDue ?? 0,
    booking_reference: booking.reference,
    booking_origin: booking.bookingOrigin ?? null,
    booking_source: bookingSource,
    booking_status: toSupabaseBookingStatus(booking.status),
    company_name:
      bookingSource === "corporate-direct"
        ? booking.operationalNotes?.match(/^Company: (.+)$/m)?.[1] ?? null
        : null,
    company_id: booking.companyId ?? null,
    corporate_request_id: booking.corporateRequestId ?? null,
    customer_id: customerId,
    created_by_staff_id: booking.createdByStaffId ?? null,
    dietary_requirements:
      booking.operationalNotes?.match(/^Dietary: (.+)$/m)?.[1] ?? null,
    discount_amount: booking.discountAmount ?? 0,
    guest_count: booking.partySize,
    guest_allocations: booking.guestAllocations ?? null,
    notes: serializeBookingNotes(classifiedBooking),
    payment_status: toSupabasePaymentStatus(booking.paymentStatus),
    section: getDisplayZoneTitle(booking.zoneId, booking.zoneTitle),
    service_fee: booking.serviceFeeAmount ?? 0,
    show_id: showId,
    subtotal_amount: booking.subtotalPrice ?? booking.totalPrice,
    table_id: tableId,
    total_amount: booking.totalPrice,
    zone_entitlements: booking.zoneEntitlements ?? null,
    provenance_recorded_at: booking.bookingOrigin
      ? new Date().toISOString()
      : null,
  };

  if (booking.promoCodeId) {
    payload.promo_code_id = booking.promoCodeId;
    payload.promo_location = booking.promoLocation ?? null;
  }

  return payload;
}

function getPaymentPayload(booking: DemoBooking, bookingId: string) {
  const isPaidInvoice = booking.corporatePaymentBasis === "invoice-paid";
  const isOutstandingInvoice =
    booking.corporatePaymentBasis === "invoice-outstanding";
  const historicalMethod = booking.historicalPaymentMethod;

  return {
    amount: getPaymentAmount(booking),
    booking_id: bookingId,
    method:
      historicalMethod ??
      (isPaidInvoice ? "eft" : isOutstandingInvoice ? "invoice" : "platform"),
    notes: isPaidInvoice
      ? "Corporate invoice paid in full by manual EFT"
      : isOutstandingInvoice
        ? "Corporate invoice awaiting EFT payment"
        : booking.refundNotes || booking.paymentOption || null,
    payment_status: toSupabasePaymentStatus(booking.paymentStatus),
    payment_type: getPaymentType(booking),
    processed_at: new Date().toISOString(),
    reference: booking.reference,
  };
}

function getTicketPayload(booking: DemoBooking, bookingId: string) {
  const ticketCode = booking.ticketCode ?? createTicketCode(booking.reference);

  return {
    booking_id: bookingId,
    issued_at: booking.ticketIssuedAt ?? booking.createdAt,
    qr_payload: ticketCode,
    ticket_code: ticketCode,
    ticket_status: toSupabaseTicketStatus(booking),
    ticket_url: getTicketUrl(booking.reference),
  };
}

function getLifecyclePayload(
  event: BookingLifecycleEvent,
  bookingId: string,
) {
  return {
    booking_id: bookingId,
    created_at: event.createdAt,
    from_status: event.fromStatus
      ? toSupabaseBookingStatus(event.fromStatus)
      : null,
    note: event.note ?? null,
    reason: null,
    to_status: toSupabaseBookingStatus(event.toStatus),
  };
}

function getCommunicationPayload(
  record: CommunicationRecord,
  bookingId: string,
  customerId: string,
  showId: string,
  status: "failed" | "sent" | "suppressed" = "sent",
) {
  return {
    booking_id: bookingId,
    channel: toSupabaseCommunicationChannel(record.channel),
    customer_id: customerId,
    message: record.message,
    sent_at: record.sentAt,
    show_id: showId,
    status,
    subject: record.subject ?? null,
    type: toSupabaseCommunicationType(record.trigger),
  };
}

async function getEmailDeliveryStatus(
  record: CommunicationRecord,
  booking: DemoBooking,
  customerId: string,
) {
  if (record.channel !== "email") {
    return "sent" as const;
  }

  const result = await sendOperationalCustomerEmail({
    customerId,
    kind: "booking_confirmation",
    message: record.message,
    subject: record.subject,
    to: booking.customer.email,
  });

  if (result.ok) {
    return "sent" as const;
  }

  console.error("[Zingara API] Email communication failed", {
    bookingReference: booking.reference,
    error: result.error,
    trigger: record.trigger,
  });

  return result.suppressed ? ("suppressed" as const) : ("failed" as const);
}

async function upsertBooking(
  supabase: SupabaseClient,
  booking: DemoBooking,
  customerId: string,
  showId: string,
) {
  const payload = getBookingPayload(booking, customerId, showId);
  const tablePayload = { ...payload };

  // Promo identity is consumed by the reservation RPC and persisted in
  // promo_redemptions. It is not a column on bookings.
  delete tablePayload.promo_code_id;
  delete tablePayload.promo_location;
  const { data: existingRows, error: loadError } = await supabase
    .from("bookings")
    .select("id")
    .eq("booking_reference", booking.reference)
    .limit(1);

  if (loadError) {
    throw loadError;
  }

  const existingId = (existingRows?.[0] as { id?: string } | undefined)?.id;

  if (existingId) {
    const updatePayload = { ...tablePayload };

    // Table assignment is managed by the authoritative reservation/floor paths.
    // A general booking edit must not silently clear an existing assignment.
    delete updatePayload.table_id;
    delete updatePayload.booking_origin;
    delete updatePayload.created_by_staff_id;
    delete updatePayload.provenance_recorded_at;

    const { data, error } = await supabase
      .from("bookings")
      .update(updatePayload)
      .eq("id", existingId)
      .select("id")
      .maybeSingle();

    if (error) {
      throw error;
    }

    return (data as { id: string } | null)?.id ?? existingId;
  }

  const { data, error } = await supabase
    .from("bookings")
    .insert(tablePayload)
    .select("id")
    .maybeSingle();

  if (error) {
    throw error;
  }

  return (data as { id?: string } | null)?.id;
}

function normalizeReservationClaims(
  booking: BookingWithReservationClaims,
): BookingTableReservationClaim[] {
  const rawClaims = Array.isArray(booking.reservationTableClaims)
    ? booking.reservationTableClaims
    : [];
  const claims = rawClaims
    .map((claim) => ({
      capacity: Math.max(Math.trunc(Number(claim.capacity) || 0), 1),
      primary: Boolean(claim.primary),
      section: normalizeReservationClaimSection(
        claim.section,
        booking.zoneTitle,
      ),
      tableCode: claim.tableCode?.trim(),
    }))
    .filter((claim) => Boolean(claim.tableCode));
  const dedupedClaims = Array.from(
    new Map(claims.map((claim) => [claim.tableCode, claim])).values(),
  );

  if (dedupedClaims.length > 0) {
    return dedupedClaims.some((claim) => claim.primary)
      ? dedupedClaims
      : [{ ...dedupedClaims[0], primary: true }, ...dedupedClaims.slice(1)];
  }

  const tableCode = booking.tableNumber?.trim();

  return tableCode
    ? [
        {
          capacity: booking.partySize,
          primary: true,
          section: normalizeReservationClaimSection(
            booking.zoneId,
            booking.zoneTitle,
          ),
          tableCode,
        },
      ]
    : [];
}

function usesAtomicTableReservation(booking: DemoBooking) {
  if (booking.guestAllocations?.length) {
    return true;
  }

  if (isCorporateInvoicePaymentBasis(booking.corporatePaymentBasis)) {
    return true;
  }

  if (booking.source === "corporate-direct" && booking.corporateRequestId) {
    return true;
  }

  return (
    (booking.source === "online" ||
      booking.source === "admin" ||
      booking.source === "corporate-direct") &&
    isAwaitingExternalPayment(booking)
  );
}

function isPromoReservationError(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error && "message" in error
        ? String((error as { message?: unknown }).message ?? "")
        : String(error ?? "");

  return /promo code/i.test(message);
}

async function reservePublicBookingAtomically(
  supabase: SupabaseClient,
  booking: BookingWithReservationClaims,
  customerId: string | undefined,
  showId: string,
) {
  const claims = normalizeReservationClaims(booking);

  const primaryClaim = claims.find((claim) => claim.primary) ?? claims[0];
  let bookingForReservation =
    !primaryClaim || primaryClaim.tableCode === booking.tableNumber
      ? booking
      : {
          ...booking,
          tableId: primaryClaim.tableCode,
          tableNumber: primaryClaim.tableCode,
        };
  bookingForReservation = { ...bookingForReservation, balanceDue: resolveBookingOutstandingBalance({
    bookingOrigin: bookingForReservation.bookingOrigin, bookingSource: bookingForReservation.source,
    bookingStatus: bookingForReservation.status, paymentStatus: bookingForReservation.paymentStatus,
    totalAmount: bookingForReservation.totalPrice, confirmedPaidAmount: bookingForReservation.amountPaid ?? 0,
    recordedOutstanding: bookingForReservation.balanceDue,
  }) };
  const bookingPayload = getBookingPayload(
    bookingForReservation,
    customerId ?? "00000000-0000-0000-0000-000000000000",
    showId,
  );
  const paymentPayload = getPaymentPayload(
    bookingForReservation,
    "00000000-0000-0000-0000-000000000000",
  );
  const resolvesCorporateCustomer = Boolean(
    booking.source === "corporate-direct" && booking.corporateRequestId,
  );
  const { data, error } = await supabase.rpc(
    resolvesCorporateCustomer && booking.guestAllocations?.length
      ? "reserve_staff_guest_allocations_with_customer"
      : resolvesCorporateCustomer
      ? "reserve_corporate_conversion_with_customer"
      : booking.guestAllocations?.length
      ? "reserve_staff_guest_allocations"
      : booking.zoneEntitlements && booking.zoneEntitlements.length > 1
      ? "reserve_corporate_multi_zone_entitlement"
      : claims.length > 0
      ? "reserve_public_booking_table"
      : "reserve_public_booking_entitlement",
    resolvesCorporateCustomer && booking.guestAllocations?.length
      ? {
          p_booking_payload: bookingPayload,
          p_customer_payload: getCustomerPayload(booking.customer),
          p_guest_allocations: booking.guestAllocations,
          p_mobile_lookup_variants: getPhoneLookupVariants(
            booking.customer.phone,
          ),
          p_payment_payload: paymentPayload,
          p_show_id: showId,
          p_table_claims: [],
          p_zone_entitlements: booking.zoneEntitlements ?? [],
        }
      : resolvesCorporateCustomer
      ? {
          p_booking_payload: bookingPayload,
          p_customer_payload: getCustomerPayload(booking.customer),
          p_mobile_lookup_variants: getPhoneLookupVariants(
            booking.customer.phone,
          ),
          p_payment_payload: paymentPayload,
          p_show_id: showId,
          p_table_claims: claims.map((claim) => ({
            capacity: claim.capacity,
            section: claim.section,
            table_code: claim.tableCode,
          })),
          p_zone_entitlements: booking.zoneEntitlements ?? [],
        }
      : booking.guestAllocations?.length
      ? {
          p_booking_payload: bookingPayload,
          p_guest_allocations: booking.guestAllocations,
          p_payment_payload: paymentPayload,
          p_show_id: showId,
          p_zone_entitlements: booking.zoneEntitlements ?? [],
        }
      : booking.zoneEntitlements && booking.zoneEntitlements.length > 1
      ? {
          p_booking_payload: bookingPayload,
          p_payment_payload: paymentPayload,
          p_show_id: showId,
          p_zone_entitlements: booking.zoneEntitlements,
        }
      : claims.length > 0
      ? {
          p_booking_payload: bookingPayload,
          p_payment_payload: paymentPayload,
          p_show_id: showId,
          p_table_claims: claims.map((claim) => ({
            capacity: claim.capacity,
            section: claim.section,
            table_code: claim.tableCode,
          })),
        }
      : {
          p_booking_payload: bookingPayload,
          p_payment_payload: paymentPayload,
          p_show_id: showId,
        },
  );

  if (error) {
    if (/SHOW_NOT_AVAILABLE/.test(error.message)) {
      return {
        error: Response.json(
          {
            code: "SHOW_NOT_AVAILABLE",
            error: publicShowUnavailableMessage,
          },
          { status: 409 },
        ),
        failureReason: "show-closed" as const,
      };
    }
    if (/PUBLIC_ZONE_SALES_CLOSED/.test(error.message)) {
      return {
        error: Response.json(
          {
            code: "PUBLIC_ZONE_SALES_CLOSED",
            error: "This seating zone is sold out for online bookings.",
          },
          { status: 409 },
        ),
        failureReason: "zone-unavailable" as const,
      };
    }
    throw error;
  }

  const result = data as ReservePublicBookingResult | null;

  if (result?.status === "conflict") {
    return {
      error: Response.json(
        {
          error:
            "That table has just been reserved by another guest. We're refreshing the available seating for you.",
          tableCode: result.table_code,
        },
        { status: 409 },
      ),
      failureReason: "concurrency-conflict" as const,
    };
  }

  if (result?.status !== "success" && result?.status !== "already_exists") {
    return {
      error: Response.json(
        { error: "Booking reservation could not be completed." },
        { status: 409 },
      ),
      failureReason: "concurrency-conflict" as const,
    };
  }

  return {
    bookingId: result.booking_id,
    customerId: result.customer_id ?? customerId,
    paymentId: result.payment_id,
    tableId: result.table_id,
    tableNumber: primaryClaim?.tableCode,
  };
}

async function upsertPayment(
  supabase: SupabaseClient,
  booking: DemoBooking,
  bookingId: string,
) {
  const payload = getPaymentPayload(booking, bookingId);
  const { data: existingRows, error: loadError } = await supabase
    .from("payments")
    .select("id")
    .eq("reference", booking.reference)
    .limit(1);

  if (loadError) {
    throw loadError;
  }

  const existingId = (existingRows?.[0] as { id?: string } | undefined)?.id;

  if (existingId) {
    const { error } = await supabase
      .from("payments")
      .update(payload)
      .eq("id", existingId);

    if (error) {
      throw error;
    }

    return existingId;
  }

  const { data, error } = await supabase
    .from("payments")
    .insert(payload)
    .select("id")
    .maybeSingle();

  if (error) {
    throw error;
  }

  return (data as { id?: string } | null)?.id;
}

async function upsertTicket(
  supabase: SupabaseClient,
  booking: DemoBooking,
  bookingId: string,
) {
  const payload = getTicketPayload(booking, bookingId);
  const { data: existingRows, error: loadError } = await supabase
    .from("tickets")
    .select("id")
    .eq("ticket_code", payload.ticket_code)
    .limit(1);

  if (loadError) {
    throw loadError;
  }

  const existingId = (existingRows?.[0] as { id?: string } | undefined)?.id;

  if (existingId) {
    const { error } = await supabase
      .from("tickets")
      .update(payload)
      .eq("id", existingId);

    if (error) {
      throw error;
    }

    return existingId;
  }

  const { data, error } = await supabase
    .from("tickets")
    .insert(payload)
    .select("id")
    .maybeSingle();

  if (error) {
    throw error;
  }

  return (data as { id?: string } | null)?.id;
}

async function syncLifecycleEvents(
  supabase: SupabaseClient,
  booking: DemoBooking,
  bookingId: string,
) {
  if ((booking.lifecycleHistory ?? []).length === 0) {
    return;
  }

  for (const event of booking.lifecycleHistory ?? []) {
    await ensureLifecycleEventOnce(
      supabase,
      getLifecyclePayload(event, bookingId),
    );
  }
}

async function syncCommunications(
  supabase: SupabaseClient,
  booking: DemoBooking,
  bookingId: string,
  customerId: string,
  showId: string,
) {
  if ((booking.communicationHistory ?? []).length === 0) {
    return;
  }

  for (const record of booking.communicationHistory ?? []) {
    const basePayload = getCommunicationPayload(
      record,
      bookingId,
      customerId,
      showId,
    );
    const duplicateRow = await findDuplicateSentCommunication(supabase, {
      ...basePayload,
      status: "sent",
    });

    if (duplicateRow) {
      continue;
    }

    await insertCommunicationPayload(supabase, {
      ...basePayload,
      status: await getEmailDeliveryStatus(record, booking, customerId),
    });
  }
}

async function loadVenueSettings(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from("venue_settings")
    .select("settings")
    .eq("venue_key", defaultVenueSettings.venueId)
    .maybeSingle();

  if (error) {
    console.error("[Zingara API] Failed to load venue settings", error);
    return normalizeVenueSettings(defaultVenueSettings);
  }

  return normalizeVenueSettings(
    (data as { settings?: DemoVenueSettings | null } | null)?.settings,
  );
}

async function getRemainingSeatsForServerPricing(
  supabase: SupabaseClient,
  showId: string,
  booking: DemoBooking,
  settings: DemoVenueSettings,
) {
  const zone = seatingZones.find((candidate) => candidate.id === booking.zoneId);

  if (!zone) {
    throw new Error("Unknown seating zone.");
  }

  const { data, error } = await supabase
    .from("bookings")
    .select("guest_count")
    .eq("show_id", showId)
    .in("section", getZoneSectionLookupTitles(zone.id, booking.zoneTitle))
    .is("archived_at", null)
    .in("booking_status", [
      "new",
      "confirmed",
      "pending_payment",
      "checked_in",
    ]);

  if (error) {
    throw error;
  }

  const occupiedSeats = (data ?? []).reduce(
    (total, row) => total + Math.max(Number(row.guest_count) || 0, 0),
    0,
  );

  return Math.max(
    getConfiguredZoneMaxSeats(settings, zone) - occupiedSeats,
    0,
  );
}

async function resolveCustomPricedTemporaryTable(
  supabase: SupabaseClient,
  booking: DemoBooking,
  showId: string,
) {
  const tableId = booking.tableId?.trim();

  if (!tableId) {
    return null;
  }

  const { data, error } = await supabase
    .from("show_tables")
    .select("id,show_id,table_code,section,capacity,status,booking_id,is_physical,is_override,availability_scope,merged_from,merged_parent_id,custom_price_per_person")
    .eq("id", tableId)
    .eq("show_id", showId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  const table = data as CustomPricedTemporaryTableRow | null;

  if (!table || table.custom_price_per_person === null) {
    return null;
  }

  const bookingZone = normalizeReservationClaimSection(
    booking.zoneId,
    booking.zoneTitle,
  );
  const tableZone = normalizeReservationClaimSection(
    table?.section,
    booking.zoneTitle,
  );

  if (
    table.is_physical ||
    !table.is_override ||
    table.availability_scope !== "operational" ||
    table.merged_parent_id ||
    (table.merged_from ?? []).length > 0 ||
    table.status !== "available" ||
    table.booking_id ||
    Number(table.capacity) < booking.partySize ||
    tableZone !== bookingZone
  ) {
    throw new Error("CUSTOM_PRICED_TEMPORARY_TABLE_UNAVAILABLE");
  }

  return {
    capacity: Number(table.capacity),
    customPricePerPerson: normalizeTemporaryTableCustomPrice(
      table.custom_price_per_person,
    ) as number,
    id: table.id,
    section: tableZone,
    tableCode: table.table_code,
  };
}

async function withAuthoritativePublicPricing(
  supabase: SupabaseClient,
  booking: DemoBooking,
  show: SupabaseShowRow,
  authoritativePricePerPerson?: number,
  agreedPriceSource: NonNullable<DemoBooking["agreedPriceSource"]> = "standard-zone",
  authorizedByStaffId?: string,
): Promise<DemoBooking> {
  const zone = seatingZones.find((candidate) => candidate.id === booking.zoneId);

  if (!zone) {
    throw new Error("Unknown seating zone.");
  }

  const settings = await loadVenueSettings(supabase);
  const isNewPublicBooking = booking.bookingOrigin === "customer_public";
  let resolvedPricePerPerson = authoritativePricePerPerson;
  let resolvedPriceSource = agreedPriceSource;

  if (resolvedPricePerPerson === undefined) {
    const customPricing = await loadShowCustomPricing(supabase, show.id);
    const showSpecificPrice = getShowSpecificZonePrice(
      { customPricing },
      booking.zoneId,
    );

    if (showSpecificPrice !== null) {
      resolvedPricePerPerson = showSpecificPrice;
      resolvedPriceSource = "show-specific";
    }
  }
  const remainingSeats = await getRemainingSeatsForServerPricing(
    supabase,
    show.id,
    booking,
    settings,
  );
  const preliminaryPricing = calculatePublicBookingPricing({
    addons: booking.addons,
    authoritativePricePerPerson: resolvedPricePerPerson,
    partySize: booking.partySize,
    paymentOption: booking.paymentOption,
    remainingSeats,
    settings,
    includeBookingFee: !isCorporateInvoicePaymentBasis(booking.corporatePaymentBasis),
    includeGratuity: booking.source === "corporate-direct",
    zoneId: booking.zoneId,
  });
  const location = normalizeShowLocation(show.venue);
  const promo = await validatePromoCode(supabase, {
    code: booking.promoCode,
    location,
    showId: show.id,
    subtotal: preliminaryPricing.subtotal,
  });
  const pricing = calculatePublicBookingPricing({
    addons: booking.addons,
    authoritativePricePerPerson: resolvedPricePerPerson,
    partySize: booking.partySize,
    paymentOption: booking.paymentOption,
    promo: promo.status === "valid" ? promo : null,
    remainingSeats,
    settings,
    includeBookingFee: !isCorporateInvoicePaymentBasis(booking.corporatePaymentBasis),
    includeGratuity: booking.source === "corporate-direct",
    zoneId: booking.zoneId,
  });
  const lifecycleHistory = (booking.lifecycleHistory ?? []).map((event) => ({
    ...event,
    note:
      event.note === "Online booking created"
        ? "Online booking created with server-authoritative pricing"
        : event.note,
  }));

  return {
    ...booking,
    agreedPriceSource: resolvedPriceSource,
    addons: pricing.addons,
    addonsTotal: pricing.addonsTotal,
    balanceDue: pricing.total,
    depositPercentage: pricing.depositPercentage,
    discountAmount: pricing.discountAmount,
    lifecycleHistory,
    paymentOption: booking.paymentOption === "deposit" ? "deposit" : "full",
    pricePerPerson: pricing.pricePerPerson,
    pricingProvenance: {
      agreedPricePerPerson: pricing.pricePerPerson,
      authorizedByStaffId,
      bookingFeeAmount: pricing.bookingFeeAmount,
      depositPerPerson:
        booking.partySize > 0 ? pricing.depositAmount / booking.partySize : 0,
      feePolicyVersion: "payment-method-v2",
      paymentModel: booking.paymentOption === "deposit" ? "deposit" : "full",
      paymentMethod: isCorporateInvoicePaymentBasis(booking.corporatePaymentBasis)
        ? "eft"
        : "payfast",
      source: resolvedPriceSource,
    },
    promoCode: promo.status === "valid" ? promo.code : undefined,
    promoCodeId: promo.status === "valid" ? promo.promoCodeId : undefined,
    promoLabel: promo.status === "valid" ? promo.description : undefined,
    promoLocation: location ?? undefined,
    serviceFeeAmount: pricing.serviceFeeAmount,
    gratuityPolicy: isNewPublicBooking
      ? "pay-at-venue"
      : booking.gratuityPolicy,
    subtotalPrice: pricing.subtotal,
    totalPrice: pricing.total,
  };
}

async function withAuthoritativeGuestAllocationPricing(
  supabase: SupabaseClient,
  booking: DemoBooking,
  show: SupabaseShowRow,
  allocations: BookingGuestAllocation[],
  authorizedByStaffId: string,
): Promise<DemoBooking> {
  const settings = await loadVenueSettings(supabase);
  const customPricing = await loadShowCustomPricing(supabase, show.id);
  const { data: occupancyRows, error: occupancyError } = await supabase
    .from("bookings")
    .select("guest_count,section,zone_entitlements")
    .eq("show_id", show.id)
    .is("archived_at", null)
    .in("booking_status", ["new", "confirmed", "pending_payment", "checked_in"]);

  if (occupancyError) throw occupancyError;

  const occupiedByZone = new Map<string, number>();
  for (const row of occupancyRows ?? []) {
    const entitlements = Array.isArray(row.zone_entitlements)
      ? row.zone_entitlements
      : null;
    if (entitlements?.length) {
      for (const entitlement of entitlements) {
        const zoneId = String(entitlement?.zoneId ?? "");
        occupiedByZone.set(
          zoneId,
          (occupiedByZone.get(zoneId) ?? 0) +
            Math.max(Number(entitlement?.pax) || 0, 0),
        );
      }
      continue;
    }

    const matchedZone = seatingZones.find((zone) =>
      getZoneSectionLookupTitles(zone.id, zone.title).includes(
        String(row.section ?? ""),
      ),
    );
    if (matchedZone) {
      occupiedByZone.set(
        matchedZone.id,
        (occupiedByZone.get(matchedZone.id) ?? 0) +
          Math.max(Number(row.guest_count) || 0, 0),
      );
    }
  }

  const priceByZone = new Map<string, number>();
  for (const allocation of allocations) {
    const zone = seatingZones.find((candidate) => candidate.id === allocation.zoneId);
    if (!zone) throw new Error("Unknown seating zone.");
    const showSpecificPrice = getShowSpecificZonePrice(
      { customPricing },
      allocation.zoneId,
    );
    const remainingSeats = Math.max(
      getConfiguredZoneMaxSeats(settings, zone) -
        (occupiedByZone.get(zone.id) ?? 0),
      0,
    );
    const zonePricing = calculatePublicBookingPricing({
      addons: [],
      authoritativePricePerPerson: showSpecificPrice ?? undefined,
      includeGratuity: false,
      partySize: allocation.paidPax + allocation.complimentaryPax,
      paymentOption: "full",
      remainingSeats,
      settings,
      zoneId: allocation.zoneId,
    });
    priceByZone.set(allocation.zoneId, zonePricing.pricePerPerson);
  }

  const calculate = (discountAmount = 0) =>
    calculateGuestAllocationFinancials({
      addonsTotal: getBookingAddonTotal(booking.addons ?? []),
      allocations,
      depositForZone: (zoneId, allocatedTotal, paidPax) => {
        const zone = seatingZones.find((candidate) => candidate.id === zoneId);
        return zone
          ? calculateConfiguredDeposit(settings, zone, allocatedTotal, paidPax)
          : 0;
      },
      discountAmount,
      includeBookingFee: !isCorporateInvoicePaymentBasis(booking.corporatePaymentBasis),
      includeGratuity: booking.source === "corporate-direct",
      serviceFeeGuestThreshold,
      serviceFeeRate,
      totalPax: booking.partySize,
      zonePrice: (zoneId) => priceByZone.get(zoneId) ?? 0,
    });

  const preliminary = calculate();
  const promo = await validatePromoCode(supabase, {
    code: booking.promoCode,
    location: normalizeShowLocation(show.venue),
    showId: show.id,
    subtotal: preliminary.subtotal,
  });
  const pricing = calculate(
    promo.status === "valid" ? promo.discountAmount : 0,
  );

  return {
    ...booking,
    addonsTotal: pricing.addonsTotal,
    balanceDue: pricing.total,
    depositPercentage: pricing.depositPercentage,
    discountAmount: pricing.discountAmount,
    guestAllocations: allocations,
    pricePerPerson: pricing.effectivePaidPricePerPerson,
    pricingProvenance: {
      agreedPricePerPerson: pricing.effectivePaidPricePerPerson,
      authorizedByStaffId,
      bookingFeeAmount: pricing.bookingFeeAmount,
      depositPerPerson:
        booking.partySize > 0 ? pricing.depositAmount / booking.partySize : 0,
      feePolicyVersion: "payment-method-v2",
      paymentModel: booking.paymentOption === "deposit" ? "deposit" : "full",
      paymentMethod: isCorporateInvoicePaymentBasis(booking.corporatePaymentBasis)
        ? "eft"
        : "payfast",
      source: "standard-zone",
    },
    promoCode: promo.status === "valid" ? promo.code : undefined,
    promoCodeId: promo.status === "valid" ? promo.promoCodeId : undefined,
    promoLabel: promo.status === "valid" ? promo.description : undefined,
    promoLocation: normalizeShowLocation(show.venue) ?? undefined,
    serviceFeeAmount: pricing.serviceFeeAmount,
    subtotalPrice: pricing.subtotal,
    totalPrice: pricing.total,
    zoneEntitlements: deriveZoneEntitlements(allocations),
  };
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const supabase = getServiceClient();
  const requestHostname = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim()
    ?? request.headers.get("host")?.trim()
    ?? "";
  const telemetryEnvironment = requestHostname === "book.zingara.co.za"
    ? "production" as const
    : requestHostname.includes("vercel.app")
      ? "preview" as const
      : "development" as const;
  let telemetryBookingReference: string | null = null;
  let telemetryJourneyId: string | null = null;
  let twoSeaterContext: {
    currentShow: { date: string; id: string; venue: string };
    zoneId: DemoBooking["zoneId"];
  } | null = null;
  let twoSeaterOverrideAllowed = false;
  let telemetryPublicBooking: DemoBooking | null = null;
  let telemetryShow: SupabaseShowRow | null = null;

  function trackPublicRejection(
    reason: PublicBookingFailureReason,
    statusCode: number,
    currentBooking = telemetryPublicBooking,
    currentShow = telemetryShow,
  ) {
    if (!supabase || !currentBooking || currentBooking.source !== "online") return;

    recordPublicBookingFailureAfterResponse(supabase, {
      bookingReference: currentBooking.reference,
      environment: telemetryEnvironment,
      journeyId: telemetryJourneyId,
      performanceDate: currentShow?.date ?? null,
      performanceId: currentShow?.id ?? currentBooking.showId ?? null,
      quotedValue: currentBooking.totalPrice,
      reason,
      requestedGuests: currentBooking.partySize,
      seatingZone: currentBooking.zoneTitle,
      statusCode,
      venue: currentShow?.venue ?? null,
    });
  }

  function rejectPublicBooking(
    payload: Record<string, unknown>,
    statusCode: number,
    reason: PublicBookingFailureReason,
    currentBooking = telemetryPublicBooking,
    currentShow = telemetryShow,
  ) {
    trackPublicRejection(reason, statusCode, currentBooking, currentShow);
    return Response.json(payload, { status: statusCode });
  }

  if (!supabase) {
    return Response.json(
      { error: "Booking is temporarily unavailable. Please try again shortly." },
      { status: 503 },
    );
  }

  try {
    const rawBody = await request.text();
    const body = JSON.parse(rawBody) as {
      allowPotentialDuplicate?: boolean;
      attribution?: AdvertisingAttributionInput | null;
      booking?: DemoBooking;
      journeyId?: string | null;
      restrictedShowApprovalReason?: string;
      twoSeaterOverrideReason?: string;
    };
    let booking = body.booking;
    const journeyId =
      typeof body.journeyId === "string" ? body.journeyId : null;

    telemetryBookingReference = booking?.reference ?? null;
    telemetryJourneyId = journeyId;

    if (!booking?.reference || !booking.customer || !booking.showId) {
      return Response.json(
        { error: "A valid booking payload is required." },
        { status: 400 },
      );
    }
    booking = booking as DemoBooking;

    const handoffSignature = request.headers.get(
      "x-zingara-booking-handoff-signature",
    );
    const handoffStaffProfileId = request.headers.get(
      "x-zingara-booking-handoff-staff",
    );
    const handoffTimestamp = request.headers.get(
      "x-zingara-booking-handoff-timestamp",
    );
    const handoffSecret = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
    const hasInternalHandoff = Boolean(
      handoffSignature || handoffStaffProfileId || handoffTimestamp,
    );
    const isTrustedInternalHandoff = Boolean(
      handoffSecret &&
        handoffSignature &&
        handoffStaffProfileId &&
        handoffTimestamp &&
        verifyInternalBookingHandoff({
          body: rawBody,
          secret: handoffSecret,
          signature: handoffSignature,
          staffProfileId: handoffStaffProfileId,
          timestamp: handoffTimestamp,
        }),
    );

    if (hasInternalHandoff && !isTrustedInternalHandoff) {
      return Response.json(
        { error: "Invalid internal booking creation context." },
        { status: 401 },
      );
    }

    if (
      !isTrustedInternalHandoff &&
      !hasValidAgePolicyAcknowledgement(booking.agePolicyAcknowledgement)
    ) {
      return Response.json(
        { error: "Age restriction acknowledgement is required." },
        { status: 400 },
      );
    }

    if (!isTrustedInternalHandoff) {
      booking = {
        ...booking,
        agePolicyAcknowledgement: createAgePolicyAcknowledgement(),
      };
    }

    let staffProfileId: string | null = null;
    let staffRole: ReturnType<typeof getAdminRoleFromName> | null = null;
    let staffAuthContext: Awaited<ReturnType<typeof requireActiveStaff>> | null = null;

    if (isTrustedInternalHandoff) {
      const staffAuth = await requireActiveStaff(request);
      staffAuthContext = staffAuth;

      if (
        staffAuth.error ||
        !staffAuth.staffProfile ||
        staffAuth.staffProfile.id !== handoffStaffProfileId
      ) {
        return staffAuth.error ?? Response.json(
          { error: "Invalid internal booking staff context." },
          { status: 403 },
        );
      }

      staffProfileId = staffAuth.staffProfile.id;
      const roleRow = Array.isArray(staffAuth.staffProfile.roles)
        ? staffAuth.staffProfile.roles[0]
        : staffAuth.staffProfile.roles;
      staffRole = getAdminRoleFromName(roleRow?.name);
      twoSeaterOverrideAllowed = canOverrideTwoSeaterLimit(staffRole);
    }
    const twoSeaterOverrideReason = normalizeTwoSeaterOverrideReason(
      body.twoSeaterOverrideReason,
    ) || (booking.partySize === 2 && hasBookingOperationalAuthority(staffAuthContext?.staffProfile) ? "Authorised Box Office guest selection." : "");
    const restrictedShowApprovalReason = normalizeInternalShowApprovalReason(
      body.restrictedShowApprovalReason,
    );
    if (
      twoSeaterOverrideReason &&
      (!isTrustedInternalHandoff || !twoSeaterOverrideAllowed)
    ) {
      return Response.json(
        { error: "You are not authorised to override the two-guest booking limit." },
        { status: 403 },
      );
    }
    const trustedBookingSource = resolveTrustedBookingSource({
      requestedSource: booking.source,
      staffProfileId,
    });
    const provenance = resolveBookingCreationProvenance({
      bookingSource: trustedBookingSource,
      staffProfileId,
    });
    try {
      booking.attendingGuestName = normalizeAttendingGuestName(booking.attendingGuestName);
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : "Invalid attending guest name." }, { status: 400 });
    }
    booking = {
      ...booking,
      bookingOrigin: provenance.bookingOrigin,
      createdByStaffId: provenance.createdByStaffId,
      customer: normalizeBookingCustomer(booking.customer),
      source: trustedBookingSource,
    };
    telemetryPublicBooking = trustedBookingSource === "online" ? booking : null;

    const isTrustedStaff = Boolean(staffProfileId);
    // Policy/acceptance evidence is server-owned, never accepted from public input.
    if (!isTrustedStaff) {
      delete booking.publicPaymentPolicy;
      delete booking.gratuityAcceptance;
    }
    let show: SupabaseShowRow | undefined;

    show = await getSupabaseShowRow(supabase, booking);

    if (!show) {
      return Response.json(
        { error: "Booking show could not be resolved." },
        { status: 400 },
      );
    }

    try {
      const location = normalizeShowLocation(show.venue);
      const publicAddonIds = new Set(
        getPublicDietaryAddonCatalogue(location).map((addon) => addon.id),
      );
      if (
        !isTrustedStaff &&
        (booking.addons ?? []).some((addon) => !publicAddonIds.has(addon.id))
      ) {
        return Response.json(
          { error: "Only the available dietary meal add-ons may be selected online." },
          { status: 403 },
        );
      }
      const normalizedAddons = normalizeInternalBookingAddons(booking.addons, {
        allowCorporateBarTab:
          isTrustedStaff && booking.source === "corporate-direct",
        allowCorporateBarTabPricing:
          isTrustedStaff && booking.source === "corporate-direct",
        allowCustomPricing: Boolean(
          isTrustedStaff &&
            staffRole &&
            rolePermissions[staffRole].includes("bookings:reconcile"),
        ),
        location,
      });
      const { addons } = enforceDietaryAddonOrdering({
        date: show.date,
        requestedAddons: normalizedAddons,
        time: show.time,
      });
      booking = {
        ...booking,
        addons,
        addonsTotal: getBookingAddonTotal(addons),
      };
    } catch (error) {
      return Response.json(
        {
          code:
            error && typeof error === "object" && "code" in error
              ? String(error.code)
              : undefined,
          error:
            error instanceof Error
              ? error.message
              : "Booking add-ons are invalid.",
        },
        { status: 400 },
      );
    }

    if (
      isCorporateInvoicePaymentBasis(booking.corporatePaymentBasis) &&
      (!isTrustedStaff || booking.source !== "corporate-direct")
    ) {
      return Response.json(
        {
          error:
            "Invoice / EFT settlement requires authorised internal Corporate booking access.",
        },
        { status: 403 },
      );
    }

    if (
      booking.historicalPaymentMethod &&
      (!isTrustedStaff ||
        booking.source !== "corporate-direct" ||
        !booking.corporateRequestId ||
        !staffRole ||
        !rolePermissions[staffRole].includes("bookings:reconcile"))
    ) {
      return Response.json(
        {
          error:
            "Historical payment evidence requires Corporate financial reconciliation access.",
        },
        { status: 403 },
      );
    }

    if (isComplimentaryBooking(booking) && !isTrustedStaff) {
      return Response.json(
        { error: "Complimentary pricing requires authorised staff booking access." },
        { status: 403 },
      );
    }

    if (
      isComplimentaryBooking(booking) &&
      hasPricedBookingAddons(booking.addons ?? [])
    ) {
      return Response.json(
        { error: "Priced add-ons cannot be included in a complimentary booking." },
        { status: 409 },
      );
    }

    if (!isTrustedStaff) {
      booking = {
        ...booking,
        corporateRequestId: undefined,
        guestAllocations: undefined,
        reservationTableClaims: [],
        zoneEntitlements: undefined,
        tableId: "",
        tableNumber: "",
      };
    }

    let authoritativeGuestAllocations: BookingGuestAllocation[] | null = null;
    if (booking.guestAllocations?.length) {
      if (
        !isTrustedStaff ||
        !staffRole ||
        !rolePermissions[staffRole].includes("bookings:manage")
      ) {
        return Response.json(
          { error: "Guest allocation requires authorised Box Office access." },
          { status: 403 },
        );
      }
      if (booking.reservationTableClaims?.length || booking.tableId?.trim()) {
        return Response.json(
          { error: "Allocate tables separately after creating this booking." },
          { status: 409 },
        );
      }

      const drafts: BookingGuestAllocationDraft[] = booking.guestAllocations.map((allocation) => ({
        complimentaryCategory:
          normalizeComplimentaryBookingCategory(
            allocation.complimentaryCategory,
          ) ?? "standard",
        complimentaryPax: String(allocation.complimentaryPax),
        paidPax: String(allocation.paidPax),
        zoneId: String(allocation.zoneId),
      }));
      const allocationError = validateBookingGuestAllocations(
        drafts,
        booking.partySize,
      );
      if (allocationError) {
        return Response.json({ error: allocationError }, { status: 400 });
      }

      const parsedAllocations: BookingGuestAllocation[] = drafts.map((allocation) => ({
        ...(Number(allocation.complimentaryPax) > 0
          ? { complimentaryCategory: allocation.complimentaryCategory }
          : {}),
        complimentaryPax: Number(allocation.complimentaryPax),
        paidPax: Number(allocation.paidPax),
        zoneId: allocation.zoneId as BookingGuestAllocation["zoneId"],
      }));
      authoritativeGuestAllocations = parsedAllocations;
      const firstAllocation = parsedAllocations[0];
      booking = {
        ...booking,
        guestAllocations: parsedAllocations,
        tableId: "",
        tableNumber: "",
        zoneEntitlements: deriveZoneEntitlements(parsedAllocations),
        zoneId: firstAllocation.zoneId,
        zoneTitle: getDisplayZoneTitle(firstAllocation.zoneId),
      };
      const allocationTotals = getGuestAllocationTotals(
        parsedAllocations,
      );
      if (isComplimentaryBooking(booking) && allocationTotals.paidPax > 0) {
        return Response.json(
          {
            error:
              "Mixed Paid / COMP allocation must use Standard pricing, not a whole-booking complimentary rate.",
          },
          { status: 409 },
        );
      }
      if (allocationTotals.paidPax > 0) {
        booking = { ...booking, complimentaryCategory: undefined };
      }
    }

    if (!isTrustedStaff) {
      const maintenanceResponse = await requirePublicMaintenanceAvailable(
        supabase,
        "booking",
      );

      if (maintenanceResponse) return maintenanceResponse;
    }

    let isCreate = true;

    if (isTrustedStaff) {
      const { data: existingBooking, error: existingBookingError } =
        await supabase
          .from("bookings")
          .select("id")
          .eq("booking_reference", booking.reference)
          .maybeSingle();

      if (existingBookingError) {
        throw existingBookingError;
      }

      isCreate = !existingBooking;
    }

    const createValidationErrors = validateBookingCreate({
      bookingSource: trustedBookingSource,
      customer: booking.customer,
      isCreate,
      isTrustedStaff,
      partySize: booking.partySize,
    });
    const createValidationError = getFirstBookingCreateError(
      createValidationErrors,
    );

    if (createValidationError) {
      return rejectPublicBooking(
        {
          error: createValidationError,
          fieldErrors: createValidationErrors,
        },
        400,
        "booking-validation",
      );
    }

    if (booking.source === "online" && isCorporatePartySize(booking.partySize)) {
      return rejectPublicBooking(
        {
          corporateUrl: `/corporate?guests=${Math.trunc(booking.partySize)}`,
          error:
            "Parties of 20 or more are handled through Corporate Bookings.",
        },
        409,
        "booking-validation",
      );
    }

    show ??= await getSupabaseShowRow(supabase, booking);
    const lifecycleSettings = await loadVenueSettings(supabase);
    const requestedZoneIds = new Set([
      booking.zoneId,
      ...(booking.zoneEntitlements ?? []).map((entitlement) => entitlement.zoneId),
    ]);
    const disabledZone = seatingZones.find(
      (zone) => requestedZoneIds.has(zone.id) && !isSeatingZoneEnabled(lifecycleSettings, zone),
    );
    if (disabledZone && isCreate) {
      return rejectPublicBooking(
        {
          code: "SEATING_ZONE_DISABLED",
          error: `${disabledZone.title} is not available for new bookings. Choose another seating zone.`,
        },
        409,
        "zone-unavailable",
      );
    }

    const requiresBookingSizeException = isCreate && booking.source !== "corporate-direct" &&
      !authoritativeGuestAllocations && !isStandardBookingZoneGuestCountAllowed(booking.zoneId, booking.partySize,
        getSeatingBookingLimit(lifecycleSettings, show?.venue, booking.zoneId));
    const bookingSizeExceptionApproved = requiresBookingSizeException &&
      hasBookingOperationalAuthority(staffAuthContext?.staffProfile);
    if (
      isCreate &&
      booking.source !== "corporate-direct" &&
      !authoritativeGuestAllocations &&
      !bookingSizeExceptionApproved &&
      !isStandardBookingZoneGuestCountAllowed(booking.zoneId, booking.partySize,
        getSeatingBookingLimit(lifecycleSettings, show?.venue, booking.zoneId))
    ) {
      return rejectPublicBooking(
        {
          error:
            booking.zoneId === "royal-booths"
              ? "Choose a guest count within the Private Booth booking limits."
              : "This seating option is not available for the selected group size.",
        },
        400,
        "booking-validation",
      );
    }

    if (!show) {
      return Response.json(
        { error: "Booking show could not be resolved." },
        { status: 400 },
      );
    }
    telemetryShow = show;

    if (isTrustedStaff) {
      const { data: activeBuyout, error: activeBuyoutError } = await supabase
        .from("corporate_buyouts")
        .select("id")
        .eq("show_id", show.id)
        .in("state", ["provisional", "awaiting_payment", "fully_paid", "confirmed"])
        .maybeSingle();

      if (activeBuyoutError) throw activeBuyoutError;

      const internalDecision = getInternalShowBookingDecision({
        hasActiveBuyout: Boolean(activeBuyout),
        status: show.status,
      });

      if (!internalDecision.allowed) {
        return Response.json(
          { code: "INTERNAL_SHOW_BLOCKED", error: internalDecision.reason },
          { status: 409 },
        );
      }

      if (internalDecision.requiresManagementApproval && !hasBookingOperationalAuthority(staffAuthContext?.staffProfile)) {
        if (
          !staffRole ||
          !rolePermissions[staffRole].includes("bookings:reconcile")
        ) {
          return Response.json(
            { error: "Authorised management approval is required for this performance." },
            { status: 403 },
          );
        }
        if (!isInternalShowApprovalReasonValid(restrictedShowApprovalReason)) {
          return Response.json(
            { error: "Enter the management approval reason before continuing." },
            { status: 400 },
          );
        }
      }
    }

    const showCommercialConfiguration = await loadShowCustomPricing(
      supabase,
      show.id,
    );
    if (isFullPaymentOnlyPolicy(showCommercialConfiguration)) {
      if (isComplimentaryBooking(booking)) {
        return Response.json(
          {
            code: "FULL_PAYMENT_ONLY",
            error: "This performance requires full payment. Complimentary bookings are not available.",
          },
          { status: 409 },
        );
      }
      if (booking.paymentOption === "deposit") {
        return Response.json(
          {
            code: "FULL_PAYMENT_ONLY",
            error: "This performance requires full payment. Deposit payments are not available.",
          },
          { status: 409 },
        );
      }

      booking = {
        ...booking,
        depositPercentage: 100,
        paymentOption: "full",
        paymentPolicy: "full-payment-only",
      };
    } else if (isCreate && !isTrustedStaff && booking.source === "online") {
      if (booking.paymentOption !== "deposit") {
        return Response.json({ code: "STANDARD_DEPOSIT_ONLY", error: "Online Standard bookings require a R550 deposit per guest. To pay in full upfront, contact Box Office at boxoffice@zingara.co.za or 021 891 0448." }, { status: 400 });
      }
      booking = { ...booking, publicPaymentPolicy: "deposit-only-v1" };
    }

    if (booking.partySize === 2) {
      twoSeaterContext = {
        currentShow: {
          date: show.date,
          id: show.id,
          venue: show.venue ?? "",
        },
        zoneId: booking.zoneId,
      };
    }

    if (
      isTrustedStaff &&
      isCreate &&
      !booking.corporateRequestId
    ) {
      const potentialDuplicates = await findPotentialInternalBookingDuplicates(
        supabase,
        {
          amount: booking.totalPrice,
          customerEmail: booking.customer.email,
          customerMobile: booking.customer.phone,
          pax: booking.partySize,
          showId: show.id,
          zone: booking.zoneTitle,
        },
      );

      if (potentialDuplicates.length > 0) {
        const references = potentialDuplicates
          .map((candidate) => String(candidate.booking_reference))
          .join(", ");
        const override = body.allowPotentialDuplicate === true;

        await tryRecordAuditEvent(
          supabase,
          staffAuthContext?.staffProfile,
          staffAuthContext?.user,
          {
            action: override
              ? "booking.duplicate-warning-overridden"
              : "booking.potential-duplicate-prevented",
            afterValues: {
              attemptedBookingReference: booking.reference,
              matchingBookingReferences: references,
              partySize: booking.partySize,
              showId: show.id,
              zone: booking.zoneTitle,
            },
            changedFields: [],
            entityReference: booking.reference,
            entityType: "booking",
            outcome: override ? "success" : "blocked",
            reason: override
              ? "Authorised staff confirmed a legitimate separate booking."
              : "Potential duplicate booking requires staff review.",
            request,
            sourceArea: "Bookings",
          },
        );

        if (!override) {
          return Response.json(
            {
              code: "POTENTIAL_DUPLICATE_BOOKING",
              error: `POTENTIAL_DUPLICATE_BOOKING: A ${booking.partySize}-guest booking already exists for this customer and performance (${references}).`,
              existingBookingReferences: references,
            },
            { status: 409 },
          );
        }
      }
    }

    let customPricedTemporaryTable: Awaited<
      ReturnType<typeof resolveCustomPricedTemporaryTable>
    > = null;

    if (isTrustedStaff && booking.tableId) {
      try {
        customPricedTemporaryTable = await resolveCustomPricedTemporaryTable(
          supabase,
          booking,
          show.id,
        );
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "CUSTOM_PRICED_TEMPORARY_TABLE_UNAVAILABLE"
        ) {
          return Response.json(
            {
              error:
                "The selected custom-priced temporary table is no longer available. Refresh and choose again.",
            },
            { status: 409 },
          );
        }

        throw error;
      }

      if (customPricedTemporaryTable) {
        booking = {
          ...booking,
          reservationTableClaims: [
            {
              capacity: customPricedTemporaryTable.capacity,
              primary: true,
              section: customPricedTemporaryTable.section,
              tableCode: customPricedTemporaryTable.tableCode,
            },
          ],
          tableId: customPricedTemporaryTable.id,
          tableNumber: customPricedTemporaryTable.tableCode,
        };
      }
    }

    if (booking.source === "online" && !isTrustedStaff) {
      if (!isShowPubliclyBookable(show.status)) {
        return rejectPublicBooking(
          {
            code: "SHOW_NOT_AVAILABLE",
            error: publicShowUnavailableMessage,
          },
          409,
          show.status === "sold_out" ? "show-sold-out" : "show-closed",
          booking,
          show,
        );
      }

      const showLocation = normalizeShowLocation(show.venue);
      const holdCleanupPromise = runPublicPaymentHoldCleanup(supabase).catch(
        (error) => {
          console.error(
            "[Zingara API] Public payment hold cleanup failed",
            error,
          );
          return null;
        },
      );
      const [publicBookingSettings, publicZoneSalesOpen] = await Promise.all([
        loadVenueSettings(supabase),
        isPublicZoneSalesOpen(supabase, show.id, booking.zoneId),
      ]);

      if (
        showLocation &&
        !isPublicBookingOpen(publicBookingSettings, showLocation)
      ) {
        return rejectPublicBooking(
          {
            code: "PUBLIC_BOOKINGS_NOT_OPEN",
            error:
              showLocation === "cape-town"
                ? "Cape Town bookings open 9 September."
                : "Public bookings are not currently open for this venue.",
          },
          403,
          "show-closed",
          booking,
          show,
        );
      }

      if (showLocation) {
        const cutoff = getPublicBookingCutoff({
          date: show.date,
          location: showLocation,
          settings: publicBookingSettings,
        });

        if (cutoff.closed) {
          return rejectPublicBooking(
            {
              code: "PUBLIC_BOOKING_CUTOFF_REACHED",
              cutoffAt: cutoff.cutoffAt,
              error:
                "Online bookings for this performance have closed. Please contact the Box Office for assistance.",
            },
            409,
            "booking-cutoff",
            booking,
            show,
          );
        }
      }

      if (!publicZoneSalesOpen) {
        return rejectPublicBooking(
          {
            code: "PUBLIC_ZONE_SALES_CLOSED",
            error: "This seating zone is sold out for online bookings.",
          },
          409,
          "zone-unavailable",
          booking,
          show,
        );
      }

      await holdCleanupPromise;
    }

    const ipLimit = await checkRateLimit(
      request,
      {
        limit: 45,
        scope: "public_booking_create_ip",
        windowSeconds: 60,
      },
      [booking.showId],
      supabase,
    );

    if (!ipLimit.allowed) {
      return rateLimitResponse(
        ipLimit.retryAfterSeconds,
        {
          bookingReference: booking.reference,
          journeyId,
          metadata: {
            section: booking.zoneTitle,
            source: "online",
          },
          operation: "create_booking",
          route: "/api/bookings",
          safeFingerprint: "booking_create_rate_limited_ip",
        },
        supabase,
      );
    }

    const referenceLimit = await checkRateLimit(
      request,
      {
        limit: 3,
        scope: "public_booking_create_reference",
        windowSeconds: 300,
      },
      [booking.reference],
      supabase,
    );

    if (!referenceLimit.allowed) {
      return rateLimitResponse(
        referenceLimit.retryAfterSeconds,
        {
          bookingReference: booking.reference,
          journeyId,
          metadata: {
            section: booking.zoneTitle,
            source: "online",
          },
          operation: "create_booking",
          route: "/api/bookings",
          safeFingerprint: "booking_create_rate_limited_reference",
        },
        supabase,
      );
    }

    booking = {
      ...booking,
      customer: normalizeBookingCustomer(booking.customer),
    };
    const resolvesCorporateCustomerAtomically = Boolean(
      isTrustedStaff &&
        booking.source === "corporate-direct" &&
        booking.corporateRequestId,
    );
    let customerId: string | undefined;
    if (
      isTrustedStaff &&
      !resolvesCorporateCustomerAtomically &&
      booking.customerId
    ) {
      const { data: selectedCustomer, error: selectedCustomerError } =
        await supabase
          .from("customers")
          .select("id,first_name,surname,email,mobile,merged_into_customer_id")
          .eq("id", booking.customerId)
          .is("merged_into_customer_id", null)
          .maybeSingle();

      if (selectedCustomerError) throw selectedCustomerError;
      if (!selectedCustomer) {
        return Response.json(
          { error: "That customer profile is no longer available. Choose another customer." },
          { status: 409 },
        );
      }

      customerId = selectedCustomer.id;
      booking = {
        ...booking,
        customer: normalizeBookingCustomer({
          email: selectedCustomer.email ?? "",
          name: [selectedCustomer.first_name, selectedCustomer.surname]
            .filter(Boolean)
            .join(" "),
          phone: selectedCustomer.mobile ?? "",
        }),
      };
    } else if (!resolvesCorporateCustomerAtomically) {
      customerId = await upsertCustomer(supabase, booking.customer);
    }
    const showId = show.id;

    if (!customerId && !resolvesCorporateCustomerAtomically) {
      console.error("[Zingara API] Failed to map booking relations", {
        bookingDate: booking.bookingDate,
        bookingReference: booking.reference,
        customerId,
        showId,
        sourceShowId: booking.showId,
      });

      return Response.json(
        { error: "Booking customer or show could not be resolved." },
        { status: 400 },
      );
    }

    let staffPricingRate: number | undefined;
    let agreedPriceSource: NonNullable<DemoBooking["agreedPriceSource"]> =
      customPricedTemporaryTable ? "temporary-table" : "standard-zone";

    if (isComplimentaryBooking(booking)) {
      if (!isTrustedStaff || !staffProfileId) {
        return Response.json(
          { error: "Complimentary pricing requires authorised staff booking access." },
          { status: 403 },
        );
      }

      if (booking.promoCode?.trim()) {
        return Response.json(
          { error: "Complimentary pricing cannot be combined with promo pricing." },
          { status: 409 },
        );
      }

      const complimentaryCategory =
        normalizeComplimentaryBookingCategory(booking.complimentaryCategory) ??
        (booking.bookingOrigin === "admin_staff" ? null : "standard");

      if (!complimentaryCategory) {
        return Response.json(
          { error: "Select a complimentary category: Standard, Media or Tradex." },
          { status: 400 },
        );
      }

      if (
        booking.bookingOrigin !== "admin_staff" &&
        complimentaryCategory !== "standard"
      ) {
        return Response.json(
          { error: "Media and Tradex categories are available only in Standard booking creation." },
          { status: 409 },
        );
      }

      booking = applyAuthoritativeComplimentaryBooking({
        booking: { ...booking, complimentaryCategory },
        staffProfileId,
      });
      agreedPriceSource = "complimentary";
    }

    if (booking.agreedPriceSource === "friends-family") {
      if (
        !isTrustedStaff ||
        !staffRole ||
        !["box-office-manager", "super-admin"].includes(staffRole)
      ) {
        return Response.json(
          { error: "Friends & Family pricing requires Box Office Manager access." },
          { status: 403 },
        );
      }
      if (customPricedTemporaryTable || booking.promoCode?.trim()) {
        return Response.json(
          { error: "Friends & Family pricing cannot be combined with temporary-table or promo pricing." },
          { status: 409 },
        );
      }

      const location = normalizeShowLocation(show.venue);
      const settings = await loadVenueSettings(supabase);
      const configuration = location
        ? settings.operationalSettings.friendsAndFamily[location]
        : null;
      if (
        !configuration?.enabled ||
        !Number.isFinite(configuration.ratePerPerson) ||
        configuration.ratePerPerson <= 0
      ) {
        return Response.json(
          { error: "Friends & Family pricing is not configured for this venue." },
          { status: 409 },
        );
      }
      staffPricingRate = configuration.ratePerPerson;
      agreedPriceSource = "friends-family";
    }

    if (
      authoritativeGuestAllocations &&
      !isComplimentaryBooking(booking)
    ) {
      const submittedTotal = Number(booking.totalPrice);
      booking = await withAuthoritativeGuestAllocationPricing(
        supabase,
        booking,
        show,
        authoritativeGuestAllocations,
        staffProfileId!,
      );
      if (
        Number.isFinite(submittedTotal) &&
        Math.abs(submittedTotal - booking.totalPrice) >= 0.01
      ) {
        return Response.json(
          {
            code: "BOOKING_PRICE_CHANGED",
            error:
              "The allocation price changed. Review the latest total and try again.",
          },
          { status: 409 },
        );
      }
    } else if (
      (booking.source === "online" ||
        (isTrustedStaff &&
          (booking.addons?.length ?? 0) > 0 &&
          !booking.corporateRequestId) ||
        customPricedTemporaryTable ||
        staffPricingRate ||
        (isCorporateInvoicePaymentBasis(booking.corporatePaymentBasis) &&
          !booking.corporateRequestId)) &&
      (isAwaitingExternalPayment(booking) ||
        isCorporateInvoicePaymentBasis(booking.corporatePaymentBasis))
    ) {
      const submittedPricePerPerson = Number(booking.pricePerPerson);
      const hasExplicitStaffRate = Boolean(
        staffPricingRate || customPricedTemporaryTable?.customPricePerPerson,
      );
      booking = await withAuthoritativePublicPricing(
        supabase,
        booking,
        show,
        staffPricingRate ?? customPricedTemporaryTable?.customPricePerPerson,
        agreedPriceSource,
        staffProfileId ?? undefined,
      );
      telemetryPublicBooking = booking.source === "online" ? booking : null;

      if (
        !hasExplicitStaffRate &&
        Number.isFinite(submittedPricePerPerson) &&
        submittedPricePerPerson > 0 &&
        Math.abs(submittedPricePerPerson - booking.pricePerPerson) >= 0.01
      ) {
        return rejectPublicBooking(
          {
            code: "BOOKING_PRICE_CHANGED",
            error:
              "The price changed while you were booking. Review the latest total and try again.",
          },
          409,
          "booking-validation",
          booking,
          show,
        );
      }
    }

    if (isCorporateInvoicePaymentBasis(booking.corporatePaymentBasis)) {
      booking = applyCorporateInvoiceFinancials(booking);
      const invoiceValidationError = validateCorporateInvoiceFinancials(booking);

      if (invoiceValidationError) {
        return Response.json({ error: invoiceValidationError }, { status: 400 });
      }
    }

    const zoneEntitlements = getBookingZoneEntitlements(booking);
    if (booking.zoneEntitlements?.length) {
      if (
        !isTrustedStaff ||
        (!authoritativeGuestAllocations && booking.source !== "corporate-direct")
      ) {
        return Response.json(
          { error: "Multi-zone seating requires authorised Box Office access." },
          { status: 403 },
        );
      }
      const entitlementError = validateCorporateZoneEntitlements(
        booking.zoneEntitlements.map((entitlement) => ({
          pax: String(entitlement.pax),
          zoneId: entitlement.zoneId,
        })),
        booking.partySize,
      );
      if (entitlementError) {
        return Response.json({ error: entitlementError }, { status: 400 });
      }
    }

    for (const entitlement of zoneEntitlements) {
      const capacityResult = await validateBookingCapacityIncrease(supabase, {
        bookingReference: booking.reference,
        bookingStatus: toSupabaseBookingStatus(booking.status),
        capacityScope: isTrustedStaff ? "operational" : "base",
        guestCount: entitlement.pax,
        section: getDisplayZoneTitle(entitlement.zoneId),
        showId: show.id,
      });
      if (!capacityResult.allowed) {
        trackPublicRejection("zone-capacity-exhausted", 409, booking, show);
        return getBookingCapacityConflictResponse(capacityResult);
      }
    }

    if (booking.partySize === 2 && twoSeaterOverrideReason) {
      if (
        !staffAuthContext?.staffProfile ||
        !staffAuthContext.user ||
        !staffRole ||
        !twoSeaterOverrideAllowed
      ) {
        return Response.json(
          { error: "You are not authorised to override the two-guest booking limit." },
          { status: 403 },
        );
      }

      await authorizeTwoSeaterLimitOverride(supabase, {
        actorAuthUserId: staffAuthContext.user.id,
        actorLocationScope: staffAuthContext.staffProfile.venue_scope ?? [],
        actorName:
          staffAuthContext.staffProfile.full_name ?? staffAuthContext.user.email,
        actorRole: staffRole,
        actorStaffProfileId: staffAuthContext.staffProfile.id,
        bookingReference: booking.reference,
        reason: twoSeaterOverrideReason,
        request,
        showId: show.id,
      });
    }

    if (usesAtomicTableReservation(booking)) {
      const reservation = await reservePublicBookingAtomically(
        supabase,
        booking as BookingWithReservationClaims,
        customerId,
        show.id,
      );

      if (reservation.error) {
        trackPublicRejection(
          reservation.failureReason ?? "concurrency-conflict",
          409,
          booking,
          show,
        );
        return reservation.error;
      }

      if (reservation.bookingId) {
        await syncLifecycleEvents(supabase, booking, reservation.bookingId);
        if (!isTrustedStaff) {
          await recordAdvertisingAttributionBestEffort(supabase, {
            attribution: body.attribution,
            bookingId: reservation.bookingId,
            journeyId,
          });
        }
      }
      customerId = reservation.customerId;

      if (!customerId) {
        throw new Error("Corporate booking customer could not be resolved.");
      }

      const invoiceTicketId =
        booking.corporatePaymentBasis === "invoice-paid" &&
        reservation.bookingId
          ? await upsertTicket(supabase, booking, reservation.bookingId)
          : null;

      recordPlatformEventBestEffort(
        {
          bookingReference: booking.reference,
          durationMs: Date.now() - startedAt,
          eventType: "booking_reserved",
          journeyId,
          metadata: {
            section: booking.zoneTitle,
            source: "online",
          },
          operation: "reserve_public_booking_table",
          route: "/api/bookings",
          statusCode: 200,
        },
        supabase,
      );
      recoverPlatformIncidentBestEffort(
        {
          fingerprint: "booking_create_unavailable",
          service: "BOOKING API",
          summary: "Public booking creation recovered.",
        },
        supabase,
      );

      if (reservation.bookingId && !isAwaitingExternalPayment(booking)) {
        after(async () => {
          try {
            await notifyConfirmedDietaryOrderByBookingId(supabase, {
              bookingId: reservation.bookingId as string,
              confirmationKey: "booking-confirmed",
            });
          } catch (error) {
            console.error("[Zingara Dietary] Confirmation notification failed", error);
          }
        });
      }

      return Response.json({
        bookingId: reservation.bookingId,
        customerId,
        paymentId: reservation.paymentId,
        tableId: reservation.tableId,
        tableNumber: reservation.tableNumber,
        ticketId: invoiceTicketId,
      });
    }

    if (!customerId) {
      throw new Error("Booking customer could not be resolved.");
    }

    const bookingId = await upsertBooking(supabase, booking, customerId, show.id);

    if (bookingId && bookingSizeExceptionApproved) {
      await tryRecordAuditEvent(supabase, staffAuthContext?.staffProfile, staffAuthContext?.user, {
        action: "booking.commercial-exception", entityId: bookingId, entityReference: booking.reference,
        entityType: "booking", outcome: "success", reason: "Authorised Box Office booking size selection.", request, sourceArea: "Bookings",
        beforeValues: { public_booking_limits: getSeatingBookingLimit(lifecycleSettings, show.venue, booking.zoneId) },
        afterValues: { guest_count: booking.partySize, section: booking.zoneTitle, total_amount: booking.totalPrice,
          amount_paid: booking.amountPaid ?? 0, service_fee: booking.serviceFeeAmount ?? 0, show_id: show.id },
        changedFields: ["guest_count"],
      });
    }

    if (!bookingId) {
      recordPlatformFailureEventBestEffort(
        {
          bookingReference: booking.reference,
          journeyId,
          metadata: {
            section: booking.zoneTitle,
            source: "online",
          },
          operation: "create_booking",
          route: "/api/bookings",
          safeFingerprint: "booking_create_unavailable",
          service: "BOOKING API",
          statusCode: 500,
          summary: "Public booking creation failures are recurring.",
        },
        supabase,
      );
      return Response.json(
        { error: "Booking could not be created." },
        { status: 500 },
      );
    }

    const paymentId = isSettledComplimentaryBooking(booking)
      ? undefined
      : await upsertPayment(supabase, booking, bookingId);
    const ticketId = isAwaitingExternalPayment(booking)
      ? null
      : await upsertTicket(supabase, booking, bookingId);

    await syncLifecycleEvents(supabase, booking, bookingId);
    if (!isTrustedStaff) {
      await recordAdvertisingAttributionBestEffort(supabase, {
        attribution: body.attribution,
        bookingId,
        journeyId,
      });
    }
    if (!isAwaitingExternalPayment(booking)) {
      await syncCommunications(supabase, booking, bookingId, customerId, show.id);
      console.info("[Zingara push diagnostics] New booking trigger queued", {
        bookingReference: booking.reference,
      });
      void sendStaffPushNotification({
        bookingReference: booking.reference,
        trigger: "new-booking",
      }).then((result) => {
        console.info("[Zingara push diagnostics] New booking trigger completed", {
          bookingReference: booking.reference,
          result,
        });
      });
      after(async () => {
        try {
          await notifyConfirmedDietaryOrderByBookingId(supabase, {
            bookingId,
            confirmationKey: "booking-confirmed",
          });
        } catch (error) {
          console.error("[Zingara Dietary] Confirmation notification failed", error);
        }
      });
    }
    recoverPlatformIncidentBestEffort(
      {
        fingerprint: "booking_create_unavailable",
        service: "BOOKING API",
        summary: "Public booking creation recovered.",
      },
      supabase,
    );

    return Response.json({
      bookingId,
      customerId,
      paymentId,
      ticketId,
    });
  } catch (error) {
    if (isTwoSeaterLimitError(error) && twoSeaterContext) {
      let alternatives: Awaited<
        ReturnType<typeof loadTwoSeaterAlternativeShows>
      > = [];

      try {
        alternatives = await loadTwoSeaterAlternativeShows(
          supabase,
          twoSeaterContext,
        );
      } catch (alternativeError) {
        console.error(
          "[Zingara API] Two-seater alternatives could not be loaded",
          alternativeError,
        );
      }

      return rejectPublicBooking(
        {
          alternatives,
          code: TWO_SEATER_LIMIT_ERROR_CODE,
          error:
            "This performance has reached its limit for two-guest table requests. Choose another available performance or contact Box Office.",
          limit: TWO_SEATER_BOOKING_LIMIT,
          canOverride: twoSeaterOverrideAllowed,
        },
        409,
        "two-seater-limit",
      );
    }

    if (isBookingCapacityError(error)) {
      return rejectPublicBooking(
        {
          error:
            "This seating zone cannot accept additional guests because its venue capacity has been reached.",
        },
        409,
        "zone-capacity-exhausted",
      );
    }

    if (isPromoReservationError(error)) {
      return Response.json(
        {
          error:
            "That promo code is no longer available for this booking. Please refresh your payment summary and try again.",
        },
        { status: 409 },
      );
    }

    const transactionErrorMessage =
      error instanceof Error
        ? error.message
        : typeof error === "object" && error && "message" in error
          ? String(error.message ?? "")
          : "";

    if (
      transactionErrorMessage.includes("FULL_PAYMENT_ONLY") ||
      transactionErrorMessage.includes("FULL_PAYMENT_VERIFICATION_REQUIRED")
    ) {
      return Response.json(
        {
          code: "FULL_PAYMENT_ONLY",
          error:
            "This performance requires full payment. Deposit or partial-payment terms are not available.",
        },
        { status: 409 },
      );
    }

    if (transactionErrorMessage.includes("CORPORATE_CUSTOMER_IDENTITY_AMBIGUOUS")) {
      return Response.json(
        {
          code: "CORPORATE_CUSTOMER_IDENTITY_AMBIGUOUS",
          error:
            "Customer identity is ambiguous. Review the customer records using this email or mobile number, then retry conversion.",
        },
        { status: 409 },
      );
    }

    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "23505" &&
      "details" in error &&
      typeof error.details === "string" &&
      error.details.includes("(email)")
    ) {
      return Response.json(
        {
          code: "CUSTOMER_EMAIL_CONFLICT",
          error:
            "This email already belongs to an existing customer. Select the existing customer and try again.",
        },
        { status: 409 },
      );
    }

    console.error("[Zingara API] Booking transaction failed", error);
    trackPublicRejection("application-error", 500);
    recordPlatformFailureEventBestEffort(
      {
        bookingReference: telemetryBookingReference,
        journeyId: telemetryJourneyId,
        metadata: {
          failureKind: "server-error",
        },
        operation: "create_booking",
        route: "/api/bookings",
        safeFingerprint: "booking_create_unavailable",
        service: "BOOKING API",
        statusCode: 500,
        summary: "Public booking creation failures are recurring.",
      },
      supabase,
    );

    return Response.json(
      { error: "Booking transaction failed." },
      { status: 500 },
    );
  }
}
