import { normalizeAttendingGuestName } from "@/lib/bookingGuestName";
import { canAmendBookingFinancials, hasBookingOperationalAuthority, operationalFinancialFields } from "@/lib/bookingOperationalAuthority";
import { mapBookingAmendmentError } from "@/lib/bookingAmendmentErrors";
import { recordBookingAmendmentFailure } from "@/lib/supabase/bookingAmendmentDiagnostic";
import { loadGuestReductionBasis } from "@/lib/guestReductionServer";
import { getTableBookingMaximum } from "@/lib/physicalTables";
import {
  getAdminRoleFromName,
  getRolePermissions,
  getRequestingUser,
  getServiceClient,
  requireActiveStaff,
} from "@/lib/supabase/serverAdmin";
import {
  diffAuditFields,
  pickAuditFields,
  recordAuditEvent,
  toAuditJsonValue,
  tryRecordAuditEvent,
} from "@/lib/supabase/serverAudit";
import { getActorRoleLabel } from "@/lib/auditTrail";
import type {
  BookingLifecycleEvent,
  BookingStatus,
  DemoBooking,
} from "@/lib/zingaraDemo";
import { enforceCorporateBookingSource } from "@/lib/bookingClassification";
import { signInternalBookingHandoff } from "@/lib/bookingProvenance";
import { notifyAppleWalletBooking } from "@/lib/appleWalletSync";
import { normalizeStaffVenueScope } from "@/lib/staffLocations";
import { rolePermissions } from "@/lib/zingaraAccess";
import { normalizeShowLocation } from "@/lib/zingaraDemo";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  hasValidCalendarBookingContext,
  type CalendarBookingLockContext,
} from "@/lib/showBookingCreation";
import { getDietaryRequirementsProjection } from "@/lib/bookingMetadataDraft";
import {
  calculateBookingAddonFinancialUpdate,
  expandBookingAddonFilter,
  getBookingAddonFilterOptions,
  getBookingAddonTotal,
  getBookingBarAddonTotal,
  getOperationalAddonAgreement,
  hasPricedBookingAddons,
  normalizeInternalBookingAddons,
} from "@/lib/bookingAddons";
import { after } from "next/server";
import { notifyConfirmedDietaryOrderByBookingId } from "@/lib/email/dietaryOrderNotification";
import { enforceDietaryAddonOrdering, hasRestrictedDietaryAddons } from "@/lib/dietaryAddonOrdering";
import {
  getBookingCapacityConflictResponse,
  validateBookingCapacityIncrease,
} from "@/lib/supabase/bookingCapacity";
import {
  parseCorporateZoneEntitlements,
  type CorporateZoneEntitlement,
} from "@/lib/corporateZoneEntitlements";
import { mergeAdminBookingState } from "@/lib/adminBookingStateMerge";
import { bookingSaveConflictDiagnostic, type BookingSaveConflictStage, type BookingSaveLockState } from "@/lib/bookingSaveConflictDiagnostic";
import { resolveBookingCreatedWindow } from "@/lib/bookingSalesFilters";
import { loadCorporateBuyoutBookingReviewReasons } from "@/lib/supabase/corporateBuyoutsServer";
import {
  authorizeTwoSeaterLimitOverride,
  canOverrideTwoSeaterLimit,
  normalizeTwoSeaterOverrideReason,
} from "@/lib/twoSeaterOverrideServer";
import { isFullPaymentOnlyPolicy } from "@/lib/showSpecificPricing";
import { loadShowCustomPricing } from "@/lib/supabase/showSpecificPricingServer";
import {
  getInternalShowBookingDecision,
  isInternalShowApprovalReasonValid,
  normalizeInternalShowApprovalReason,
} from "@/lib/internalShowBookingPolicy";

export const dynamic = "force-dynamic";

const bookingSelect =
  "id,customer_id,company_id,show_id,table_id,booking_reference,booking_source,booking_origin,corporate_request_id,created_by_staff_id,provenance_recorded_at,created_by_staff:staff_profiles!bookings_created_by_staff_id_fkey(id,full_name,email),legacy_payment_evidence:legacy_booking_payment_evidence(ticket_gratuity_amount),company_name,guest_count,booking_status,payment_status,section,zone_entitlements,service_fee,subtotal_amount,discount_amount,addons_total,total_amount,amount_paid,balance_outstanding,attendance_response,attendance_responded_at,corporate_payment_deadline,corporate_payment_reminder_at,corporate_payment_reminder_sent_at,corporate_payment_expired_at,notes,dietary_requirements,archived_at,archived_by,archive_reason,created_at,updated_at";
const bookingMetadataPrefix = "__zingara_booking_meta__:";
const showMetadataPrefix = "__zingara_show_meta__:";
const bookingQueryBatchSize = 1000;
const aggregateQueryBatchSize = 150;
const bookingAuditFields = [
  "booking_source",
  "booking_status",
  "payment_status",
  "guest_count",
  "section",
  "table_id",
  "total_amount",
  "amount_paid",
  "balance_outstanding",
  "notes",
  "dietary_requirements",
  "archived_at",
  "archived_by",
  "archive_reason",
  "customer_id",
  "company_id",
  "show_id",
];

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

type AdminBookingRow = {
  booking_reference?: string;
  company_id: string | null;
  customer_id: string | null;
  id: string;
  show_id: string;
  table_id: string | null;
  [key: string]: unknown;
};

function getShowReference(row: { id: string; notes?: string | null }) {
  if (!row.notes?.startsWith(showMetadataPrefix)) return row.id;

  try {
    const metadata = JSON.parse(row.notes.slice(showMetadataPrefix.length)) as {
      legacyId?: string;
    };
    return metadata.legacyId || row.id;
  } catch {
    return row.id;
  }
}

async function fetchAdminBookingIdentityRows(
  serviceClient: SupabaseClient,
  reference: string | null = null,
) {
  const rows: Array<{ booking_reference: string; id: string }> = [];

  for (let from = 0; ; from += bookingQueryBatchSize) {
    let query = serviceClient
      .from("bookings")
      .select("id,booking_reference");

    if (reference) {
      query = query.eq("booking_reference", reference);
    }

    const { data, error } = await query
      .order("created_at", { ascending: false })
      .range(from, from + bookingQueryBatchSize - 1);

    if (error) {
      return { error, rows };
    }

    const batch = (data ?? []) as Array<{
      booking_reference: string;
      id: string;
    }>;
    rows.push(...batch);

    if (batch.length < bookingQueryBatchSize) {
      return { error: null, rows };
    }
  }
}

type ShowTableAssignmentRow = {
  availability_scope?: string | null;
  booking_id: string | null;
  capacity?: number | null;
  capacity_configured?: boolean;
  id: string;
  is_physical?: boolean;
  is_override?: boolean;
  merged_from?: string[] | null;
  merged_parent_id?: string | null;
  section: string;
  show_id: string;
  status: string;
  table_code: string;
};

function getTableOccupancyConflict(message: string) {
  const match = message.match(/TABLE_OCCUPANCY_OUT_OF_RANGE\|(\d+)\|(\d+)\|/);

  return match
    ? `This table requires ${match[1]}–${match[2]} guests.`
    : null;
}

function normalizeTableZone(section: string | null | undefined) {
  const normalized = section?.trim().toLowerCase() ?? "";

  if (
    [
      "booth",
      "booths",
      "private booth",
      "private booths",
      "royal booth",
      "royal booths",
      "royal-booths",
    ].includes(normalized)
  ) {
    return "royal-booths";
  }

  return normalized.replaceAll(" ", "-");
}

function getBookingSectionForTableZone(section: string | null | undefined) {
  switch (normalizeTableZone(section)) {
    case "golden-circle":
      return "Golden Circle";
    case "middle-ring":
      return "Middle Ring";
    case "royal-booths":
      return "Private Booths";
    case "royal-balcony":
      return "Royal Balcony";
    default:
      return null;
  }
}

async function fetchAdminBookingRows(
  serviceClient: SupabaseClient,
  reference: string | null,
  showId: string | null,
  bookingIds: string[] = [],
) {
  const rows: AdminBookingRow[] = [];

  for (let from = 0; ; from += bookingQueryBatchSize) {
    let query = serviceClient.from("bookings").select(bookingSelect);

    if (reference) {
      query = query.eq("booking_reference", reference);
    }

    if (showId) {
      query = query.eq("show_id", showId);
    }

    if (bookingIds.length > 0) {
      query = query.in("id", bookingIds);
    }

    const { data, error } = await query
      .order("created_at", { ascending: false })
      .range(from, from + bookingQueryBatchSize - 1);

    if (error) {
      return { error, rows };
    }

    const batch = (data ?? []) as AdminBookingRow[];
    rows.push(...batch);

    if (batch.length < bookingQueryBatchSize) {
      return { error: null, rows };
    }
  }
}

async function fetchAggregateRows(
  serviceClient: SupabaseClient,
  tableName: string,
  select: string,
  column: string,
  ids: string[],
  order?: { ascending: boolean; column: string },
) {
  const uniqueIds = [...new Set(ids)].filter(Boolean);
  const rows: unknown[] = [];
  const concurrentBatchCount = 4;

  for (
    let index = 0;
    index < uniqueIds.length;
    index += aggregateQueryBatchSize * concurrentBatchCount
  ) {
    const batchResults = await Promise.all(
      Array.from({ length: concurrentBatchCount }, (_, batchIndex) => {
        const batchStart = index + batchIndex * aggregateQueryBatchSize;
        const batchIds = uniqueIds.slice(
          batchStart,
          batchStart + aggregateQueryBatchSize,
        );

        if (batchIds.length === 0) {
          return Promise.resolve({ data: [], error: null });
        }

        let query = serviceClient
          .from(tableName)
          .select(select)
          .in(column, batchIds);

        if (order) {
          query = query.order(order.column, { ascending: order.ascending });
        }

        return query;
      }),
    );

    for (const result of batchResults) {
      if (result.error) {
        return { error: result.error, rows };
      }

      rows.push(...(result.data ?? []));
    }
  }

  return { error: null, rows };
}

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

function toSupabasePaymentStatus(status?: DemoBooking["paymentStatus"]): SupabasePaymentStatus {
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

function serializeBookingNotes(booking: DemoBooking) {
  return `${bookingMetadataPrefix}${JSON.stringify(booking)}`;
}

function parseSerializedBookingNotes(notes: unknown) {
  if (typeof notes !== "string" || !notes.startsWith(bookingMetadataPrefix)) {
    return null;
  }

  try {
    return JSON.parse(notes.slice(bookingMetadataPrefix.length)) as DemoBooking;
  } catch {
    return null;
  }
}

function createLegacyBookingMetadataSnapshot(
  booking: Record<string, unknown>,
  bookingReference: string,
): DemoBooking {
  const normalizedSection = String(booking.section ?? "")
    .trim()
    .toLowerCase();
  const zoneId: DemoBooking["zoneId"] =
    normalizedSection.includes("golden")
      ? "golden-circle"
      : normalizedSection.includes("middle")
        ? "middle-ring"
        : normalizedSection.includes("booth")
          ? "royal-booths"
          : "royal-balcony";
  const statusValue = String(booking.booking_status ?? "confirmed");
  const paymentStatusValue = String(
    booking.payment_status ?? "pending_payment",
  );

  return {
    addons: [],
    addonsTotal: Number(booking.addons_total ?? 0),
    amountPaid: Number(booking.amount_paid ?? 0),
    balanceDue: Number(booking.balance_outstanding ?? 0),
    bookingDate: "",
    bookingOrigin:
      (booking.booking_origin as DemoBooking["bookingOrigin"]) ??
      "legacy_unknown",
    communicationHistory: [],
    companyId:
      typeof booking.company_id === "string" ? booking.company_id : undefined,
    companyName:
      typeof booking.company_name === "string" && booking.company_name.trim()
        ? booking.company_name.trim()
        : undefined,
    createdAt: String(booking.created_at ?? ""),
    customer: { email: "", name: "Imported Guest", phone: "" },
    discountAmount: Number(booking.discount_amount ?? 0),
    lifecycleHistory: [],
    operationalNotes: String(booking.notes ?? ""),
    partySize: Number(booking.guest_count ?? 0),
    paymentStatus:
      paymentStatusValue === "fully_paid"
        ? "fully-paid"
        : paymentStatusValue === "deposit_paid"
          ? "deposit-paid"
          : paymentStatusValue === "comp_vip"
            ? "comp-vip"
            : paymentStatusValue === "refunded"
              ? "refunded"
              : "pending-payment",
    pricePerPerson: 0,
    reference: bookingReference,
    serviceFeeAmount: Number(booking.service_fee ?? 0),
    showId: String(booking.show_id ?? ""),
    source: booking.booking_source as DemoBooking["source"],
    status:
      statusValue === "pending_payment"
        ? "pending-payment"
        : statusValue === "checked_in"
          ? "checked-in"
          : statusValue === "no_show"
            ? "no-show"
            : (statusValue as DemoBooking["status"]),
    subtotalPrice: Number(booking.subtotal_amount ?? 0),
    tableId: String(booking.table_id ?? "requires-floor-assignment"),
    tableNumber: booking.table_id ? "Assigned table" : "Requires floor assignment",
    totalPrice: Number(booking.total_amount ?? 0),
    updatedAt: String(booking.updated_at ?? ""),
    zoneId,
    zoneTitle: String(booking.section ?? ""),
  };
}

function splitCustomerName(name: string) {
  const [firstName = "Guest", ...surnameParts] = name.trim().split(/\s+/);

  return {
    firstName: firstName || "Guest",
    surname: surnameParts.join(" ") || null,
  };
}

function toLifecyclePayload(event: BookingLifecycleEvent, bookingId: string) {
  return {
    booking_id: bookingId,
    created_at: event.createdAt,
    from_status: event.fromStatus
      ? toSupabaseBookingStatus(event.fromStatus)
      : null,
    note: event.note ?? null,
    reason: event.toStatus === "cancelled" ? event.note ?? null : null,
    to_status: toSupabaseBookingStatus(event.toStatus),
  };
}

export async function GET(request: Request) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.serviceClient) {
    return auth.error;
  }

  const serviceClient = auth.serviceClient;

  const url = new URL(request.url);
  const reference = url.searchParams.get("reference");
  const showId = url.searchParams.get("showId");
  const includeHistory = url.searchParams.get("includeHistory") !== "0";
  const historyOnly = url.searchParams.get("historyOnly") === "1";
  const listPage = Number(url.searchParams.get("listPage"));

  if (historyOnly) {
    const { rows: bookingRows, error: bookingRowsError } =
      await fetchAdminBookingIdentityRows(serviceClient, reference);

    if (bookingRowsError) {
      console.error(
        "[Zingara API] Failed to load booking history identities",
        bookingRowsError,
      );
      return Response.json(
        { error: "Booking histories could not be loaded." },
        { status: 500 },
      );
    }

    const bookingIds = bookingRows.map((booking) => booking.id);
    const [communicationsResult, lifecycleResult] = await Promise.all([
      fetchAggregateRows(
        serviceClient,
        "communications",
        "id,customer_id,booking_id,show_id,batch_id,type,channel,subject,message,status,sent_at,created_at",
        "booking_id",
        bookingIds,
        { ascending: false, column: "sent_at" },
      ),
      fetchAggregateRows(
        serviceClient,
        "booking_lifecycle_events",
        "id,booking_id,from_status,to_status,note,reason,changed_by,created_at",
        "booking_id",
        bookingIds,
        { ascending: false, column: "created_at" },
      ),
    ]);

    if (communicationsResult.error || lifecycleResult.error) {
      console.error("[Zingara API] Failed to load booking histories", {
        communicationsError: communicationsResult.error,
        lifecycleError: lifecycleResult.error,
      });
      return Response.json(
        { error: "Booking histories could not be loaded." },
        { status: 500 },
      );
    }

    const communicationsByBookingId = new Map<string, unknown[]>();
    for (const communication of communicationsResult.rows ?? []) {
      if (
        communication &&
        typeof communication === "object" &&
        "booking_id" in communication &&
        typeof communication.booking_id === "string"
      ) {
        communicationsByBookingId.set(communication.booking_id, [
          ...(communicationsByBookingId.get(communication.booking_id) ?? []),
          communication,
        ]);
      }
    }

    const lifecycleByBookingId = new Map<string, unknown[]>();
    for (const lifecycleEvent of lifecycleResult.rows ?? []) {
      if (
        lifecycleEvent &&
        typeof lifecycleEvent === "object" &&
        "booking_id" in lifecycleEvent &&
        typeof lifecycleEvent.booking_id === "string"
      ) {
        lifecycleByBookingId.set(lifecycleEvent.booking_id, [
          ...(lifecycleByBookingId.get(lifecycleEvent.booking_id) ?? []),
          lifecycleEvent,
        ]);
      }
    }

    return Response.json({
      rows: bookingRows.map((booking) => ({
        booking_reference: booking.booking_reference,
        communication_rows:
          communicationsByBookingId.get(booking.id) ?? [],
        lifecycle_event_rows: lifecycleByBookingId.get(booking.id) ?? [],
      })),
    });
  }
  let pageMetadata: {
    addonOptions: Array<{ value: string; label: string }>;
    archivedTotal: number;
    ids: string[];
    page: number;
    pageSize: number;
    promoOptions: string[];
    total: number;
  } | null = null;

  if (Number.isInteger(listPage) && listPage > 0) {
    if (!auth.staffProfile) {
      return Response.json({ error: "Unauthorized." }, { status: 401 });
    }

    const roleRow = Array.isArray(auth.staffProfile.roles)
      ? auth.staffProfile.roles[0]
      : auth.staffProfile.roles;
    const permissions = getRolePermissions(roleRow);

    if (!permissions.some((permission) =>
      permission === "bookings:manage" || permission === "tickets:validate"
    )) {
      return Response.json(
        { error: "Bookings access is required." },
        { status: 403 },
      );
    }

    const pageSize = Math.max(
      1,
      Math.min(100, Number(url.searchParams.get("pageSize")) || 10),
    );
    const createdWindow = resolveBookingCreatedWindow({
      filter: (url.searchParams.get("bookingCreatedDateFilter") ?? "all") as
        | "all"
        | "range"
        | "specific"
        | "today"
        | "yesterday",
      from: url.searchParams.get("bookingCreatedFrom") ?? "",
      specificDate: url.searchParams.get("bookingCreatedSpecificDate") ?? "",
      to: url.searchParams.get("bookingCreatedTo") ?? "",
    });

    if (createdWindow.error) {
      return Response.json({ error: createdWindow.error }, { status: 400 });
    }

    let addons: string[];
    try {
      addons = expandBookingAddonFilter(JSON.parse(url.searchParams.get("addons") ?? "[]"));
    } catch {
      return Response.json({ error: "Choose valid add-ons." }, { status: 400 });
    }
    const rpcFilters = {
      addons,
      addonOptionsOnly: url.searchParams.get("addonOptionsOnly") === "1",
      archive: url.searchParams.get("archive") ?? "active",
      attendance: url.searchParams.get("attendance") ?? "all",
      bookingDate: url.searchParams.get("bookingDate") ?? "all",
      bookingStatus: url.searchParams.get("bookingStatus") ?? "all",
      createdBy: url.searchParams.get("createdBy") ?? "all",
      createdFrom: createdWindow.startMs === null
        ? ""
        : new Date(createdWindow.startMs).toISOString(),
      createdToExclusive: createdWindow.endExclusiveMs === null
        ? ""
        : new Date(createdWindow.endExclusiveMs).toISOString(),
      hideCancelled: url.searchParams.get("hideCancelled") !== "0",
      kind:
        url.searchParams.get("kind") === "all"
          ? "all"
          : url.searchParams.get("kind") === "corporate"
            ? "corporate"
            : "standard",
      location: url.searchParams.get("location") ?? "all",
      paymentStatus: url.searchParams.get("paymentStatus") ?? "all",
      performanceFrom: url.searchParams.get("performanceFrom") ?? "",
      performanceTo: url.searchParams.get("performanceTo") ?? "",
      promo: url.searchParams.get("promo") ?? "all",
      search: url.searchParams.get("search") ?? "",
      seatingZone: url.searchParams.get("seatingZone") ?? "all",
      show: url.searchParams.get("show") ?? "all",
      sortDirection: url.searchParams.get("sortDirection") === "asc" ? "asc" : "desc",
      sortKey: url.searchParams.get("sortKey") ?? "createdAt",
      source: url.searchParams.get("source") ?? "all",
    };
    const venueScope = normalizeStaffVenueScope(auth.staffProfile.venue_scope ?? []);
    const { data: pageResult, error: pageError } = await serviceClient.rpc(
      "get_admin_booking_page",
      {
        p_authorized_venues: venueScope,
        p_filters: rpcFilters,
        p_page: listPage,
        p_page_size: pageSize,
      },
    );

    if (pageError) {
      console.error("[Zingara API] Failed to load paginated bookings", pageError);
      return Response.json(
        { error: "Bookings couldn't be loaded. Try again." },
        { status: 500 },
      );
    }

    const result = (pageResult ?? {}) as {
      addonOptions?: string[];
      archivedTotal?: number;
      ids?: string[];
      total?: number;
    };
    if (rpcFilters.addonOptionsOnly) {
      return Response.json({ addonOptions: getBookingAddonFilterOptions(result.addonOptions ?? []) });
    }
    const { data: promoRows, error: promoError } = await serviceClient
      .from("promo_codes")
      .select("code")
      .order("code", { ascending: true });
    if (promoError) {
      console.error("[Zingara API] Failed to load booking promo filters", promoError);
    }

    pageMetadata = {
      addonOptions: getBookingAddonFilterOptions(result.addonOptions ?? []),
      archivedTotal: Number(result.archivedTotal ?? 0),
      ids: Array.isArray(result.ids) ? result.ids : [],
      page: listPage,
      pageSize,
      promoOptions: [...new Set(
        (promoRows ?? [])
          .map((row) => row.code?.trim().toUpperCase())
          .filter((code): code is string => Boolean(code)),
      )],
      total: Number(result.total ?? 0),
    };

    if (pageMetadata.ids.length === 0) {
      return Response.json({ ...pageMetadata, rows: [] });
    }
  }

  const { rows: loadedRows, error } = await fetchAdminBookingRows(
    serviceClient,
    reference,
    showId,
    pageMetadata?.ids,
  );
  const rows = pageMetadata
    ? pageMetadata.ids
        .map((id) => loadedRows.find((row) => row.id === id))
        .filter((row): row is AdminBookingRow => Boolean(row))
    : loadedRows;

  if (error) {
    console.error("[Zingara API] Failed to load bookings", error);

    return Response.json(
      { error: "Bookings could not be loaded." },
      { status: 500 },
    );
  }

  const bookingIds = rows
    .map((booking) => booking.id)
    .filter((id): id is string => Boolean(id));
  const customerIds = rows
    .map((booking) => booking.customer_id)
    .filter((id): id is string => Boolean(id));
  const companyIds = rows
    .map((booking) => booking.company_id)
    .filter((id): id is string => Boolean(id));
  const tableIds = rows
    .map((booking) => booking.table_id)
    .filter((id): id is string => Boolean(id));
  const showIds = rows
    .map((booking) => booking.show_id)
    .filter((id): id is string => Boolean(id));

  if (bookingIds.length === 0) {
    return Response.json({
      ...(pageMetadata ?? {}),
      rows,
    });
  }

  const [
    { rows: communications, error: communicationsError },
    { rows: lifecycleEvents, error: lifecycleError },
    { rows: customers, error: customersError },
    { rows: companies, error: companiesError },
    { rows: tables, error: tablesError },
    { rows: tableClaims, error: tableClaimsError },
    { rows: shows, error: showsError },
    { rows: promoRedemptions, error: promoRedemptionsError },
    buyoutReviewReasons,
  ] = await Promise.all([
    includeHistory
      ? fetchAggregateRows(
          serviceClient,
          "communications",
          "id,customer_id,booking_id,show_id,batch_id,type,channel,subject,message,status,sent_at,created_at",
          "booking_id",
          bookingIds,
          { ascending: false, column: "sent_at" },
        )
      : Promise.resolve({ rows: [], error: null }),
    includeHistory
      ? fetchAggregateRows(
          serviceClient,
          "booking_lifecycle_events",
          "id,booking_id,from_status,to_status,note,reason,changed_by,created_at",
          "booking_id",
          bookingIds,
          { ascending: false, column: "created_at" },
        )
      : Promise.resolve({ rows: [], error: null }),
    customerIds.length > 0
      ? fetchAggregateRows(
          serviceClient,
          "customers",
          "id,first_name,surname,email,mobile",
          "id",
          customerIds,
        )
      : Promise.resolve({ rows: [], error: null }),
    companyIds.length > 0
      ? fetchAggregateRows(
          serviceClient,
          "companies",
          "id,legal_name,trading_name",
          "id",
          companyIds,
        )
      : Promise.resolve({ rows: [], error: null }),
    tableIds.length > 0
      ? fetchAggregateRows(
          serviceClient,
          "show_tables",
          "id,table_code,section",
          "id",
          tableIds,
        )
      : Promise.resolve({ rows: [], error: null }),
    fetchAggregateRows(
      serviceClient,
      "show_tables",
      "id,booking_id,table_code,section,capacity",
      "booking_id",
      bookingIds,
    ),
    showIds.length > 0
      ? fetchAggregateRows(
          serviceClient,
          "shows",
          "id,notes",
          "id",
          showIds,
        )
      : Promise.resolve({ rows: [], error: null }),
    fetchAggregateRows(
      serviceClient,
      "promo_redemptions",
      "booking_id,discount_amount,subtotal_amount,redeemed_at,promo_code:promo_codes(code)",
      "booking_id",
      bookingIds,
    ),
    loadCorporateBuyoutBookingReviewReasons(serviceClient, rows as Array<{
      archived_at?: string | null;
      booking_status?: string;
      id: string;
      show_id: string;
    }>),
  ]);

  if (communicationsError) {
    console.error(
      "[Zingara API] Failed to load booking communications aggregate",
      communicationsError,
    );
  }

  if (lifecycleError) {
    console.error(
      "[Zingara API] Failed to load booking lifecycle aggregate",
      lifecycleError,
    );
  }

  if (customersError) {
    console.error(
      "[Zingara API] Failed to load booking customer aggregate",
      customersError,
    );
  }

  if (companiesError) {
    console.error(
      "[Zingara API] Failed to load booking company aggregate",
      companiesError,
    );
  }

  if (tablesError) {
    console.error(
      "[Zingara API] Failed to load booking table aggregate",
      tablesError,
    );
  }

  if (tableClaimsError) {
    console.error(
      "[Zingara API] Failed to load booking table claims aggregate",
      tableClaimsError,
    );
    return Response.json(
      { error: "Booking table assignments could not be loaded." },
      { status: 500 },
    );
  }

  if (showsError) {
    console.error(
      "[Zingara API] Failed to load booking show aggregate",
      showsError,
    );
  }

  if (promoRedemptionsError) {
    console.error(
      "[Zingara API] Failed to load booking promo redemption aggregate",
      promoRedemptionsError,
    );
    return Response.json(
      { error: "Booking promo evidence could not be loaded." },
      { status: 500 },
    );
  }

  const communicationsByBookingId = new Map<string, unknown[]>();

  for (const communication of communications ?? []) {
    if (
      !communication ||
      typeof communication !== "object" ||
      !("booking_id" in communication) ||
      typeof communication.booking_id !== "string"
    ) {
      continue;
    }

    communicationsByBookingId.set(communication.booking_id, [
      ...(communicationsByBookingId.get(communication.booking_id) ?? []),
      communication,
    ]);
  }

  const lifecycleByBookingId = new Map<string, unknown[]>();

  for (const lifecycleEvent of lifecycleEvents ?? []) {
    if (
      !lifecycleEvent ||
      typeof lifecycleEvent !== "object" ||
      !("booking_id" in lifecycleEvent) ||
      typeof lifecycleEvent.booking_id !== "string"
    ) {
      continue;
    }

    lifecycleByBookingId.set(lifecycleEvent.booking_id, [
      ...(lifecycleByBookingId.get(lifecycleEvent.booking_id) ?? []),
      lifecycleEvent,
    ]);
  }

  const customersById = new Map<string, unknown>();

  for (const customer of customers ?? []) {
    if (
      customer &&
      typeof customer === "object" &&
      "id" in customer &&
      typeof (customer as { id?: unknown }).id === "string"
    ) {
      customersById.set((customer as { id: string }).id, customer);
    }
  }

  const companiesById = new Map<string, unknown>();

  for (const company of companies ?? []) {
    if (
      company &&
      typeof company === "object" &&
      "id" in company &&
      typeof (company as { id?: unknown }).id === "string"
    ) {
      companiesById.set((company as { id: string }).id, company);
    }
  }

  const tablesById = new Map<string, unknown>();

  for (const table of tables ?? []) {
    if (
      table &&
      typeof table === "object" &&
      "id" in table &&
      typeof (table as { id?: unknown }).id === "string"
    ) {
      tablesById.set((table as { id: string }).id, table);
    }
  }

  const showsById = new Map<string, unknown>();

  const tableClaimsByBookingId = new Map<string, unknown[]>();
  for (const table of tableClaims ?? []) {
    if (
      table &&
      typeof table === "object" &&
      "booking_id" in table &&
      typeof table.booking_id === "string"
    ) {
      tableClaimsByBookingId.set(table.booking_id, [
        ...(tableClaimsByBookingId.get(table.booking_id) ?? []),
        table,
      ]);
    }
  }

  for (const show of shows ?? []) {
    if (
      show &&
      typeof show === "object" &&
      "id" in show &&
      typeof (show as { id?: unknown }).id === "string"
    ) {
      showsById.set((show as { id: string }).id, show);
    }
  }

  const promoRedemptionsByBookingId = new Map<string, unknown>();

  for (const redemption of promoRedemptions ?? []) {
    if (
      redemption &&
      typeof redemption === "object" &&
      "booking_id" in redemption &&
      typeof redemption.booking_id === "string"
    ) {
      promoRedemptionsByBookingId.set(redemption.booking_id, redemption);
    }
  }

  return Response.json({
    ...(pageMetadata ?? {}),
    rows: rows.map((booking) => ({
      ...booking,
      buyout_review_reason: buyoutReviewReasons.get(booking.id) ?? null,
      communication_rows: communicationsByBookingId.get(booking.id) ?? [],
      customer_row: booking.customer_id
        ? customersById.get(booking.customer_id) ?? null
        : null,
      company_row: booking.company_id
        ? companiesById.get(booking.company_id) ?? null
        : null,
      lifecycle_event_rows: lifecycleByBookingId.get(booking.id) ?? [],
      promo_redemption_row:
        promoRedemptionsByBookingId.get(booking.id) ?? null,
      show_row: showsById.get(booking.show_id) ?? null,
      table_row: booking.table_id
        ? tablesById.get(booking.table_id) ?? null
        : null,
      table_claim_rows: tableClaimsByBookingId.get(booking.id) ?? [],
    })),
  });
}

function getRouteClient() {
  return getServiceClient();
}

async function getRequestingStaffProfileId(request: Request) {
  const supabase = getRouteClient();
  const user = await getRequestingUser(request);

  if (!supabase || !user?.id) {
    return null;
  }

  const { data, error } = await supabase
    .from("staff_profiles")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    console.error("[Zingara API] Failed to resolve locking staff", error);
    return null;
  }

  return (data as { id?: string } | null)?.id ?? null;
}

async function getAuditActor(request: Request) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.staffProfile || !auth.user) {
    return {
      staffProfile: null,
      user: null,
    };
  }

  return {
    staffProfile: auth.staffProfile,
    user: auth.user,
  };
}

async function expireStaleBookingLocks() {
  const supabase = getRouteClient();

  if (!supabase) {
    return;
  }

  await supabase
    .from("booking_edit_locks")
    .update({
      release_reason: "heartbeat-timeout",
      released_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .is("released_at", null)
    .lt(
      "last_activity_at",
      new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    );
}

function warnBookingSaveConflict(
  request: Request,
  evidence: Omit<Parameters<typeof bookingSaveConflictDiagnostic>[0], "requestId">,
) {
  console.warn("[Booking Save Conflict]", bookingSaveConflictDiagnostic({
    ...evidence,
    requestId: request.headers.get("x-vercel-id"),
  }));
}

async function ensureNoConflictingBookingLock(
  request: Request,
  bookingReference?: string,
  observe?: (state: BookingSaveLockState) => void,
) {
  const supabase = getRouteClient();

  if (!supabase || !bookingReference) {
    observe?.("unavailable");
    return null;
  }

  await expireStaleBookingLocks();

  const { data: activeLock, error } = await supabase
    .from("booking_edit_locks")
    .select(
      "id,booking_reference,session_id,staff_profile_id,staff_name,staff_role,last_activity_at,started_at",
    )
    .eq("booking_reference", bookingReference)
    .is("released_at", null)
    .maybeSingle();

  if (error) {
    console.error("[Zingara API] Failed to verify booking edit lock", error);

    return Response.json(
      { error: "Booking edit lock could not be verified." },
      { status: 500 },
    );
  }

  if (!activeLock) {
    observe?.("absent");
    return null;
  }

  const requestingStaffProfileId = await getRequestingStaffProfileId(request);
  const requestingSessionId = request.headers
    .get("x-zingara-booking-lock-session")
    ?.trim();

  if (
    requestingStaffProfileId &&
    requestingSessionId &&
    activeLock.staff_profile_id === requestingStaffProfileId &&
    activeLock.session_id === requestingSessionId
  ) {
    observe?.("owned");
    return null;
  }

  observe?.(activeLock.staff_profile_id !== requestingStaffProfileId
    ? "different-owner"
    : requestingSessionId ? "different-session" : "missing-session");
  const actor = await getAuditActor(request);

  await tryRecordAuditEvent(supabase, actor.staffProfile, actor.user, {
    action: "booking.write-blocked-by-lock",
    beforeValues: pickAuditFields(activeLock as Record<string, unknown>, [
      "booking_reference",
      "staff_name",
      "staff_role",
      "last_activity_at",
      "started_at",
    ]),
    entityReference: bookingReference,
    entityType: "booking",
    outcome: "blocked",
    reason: "A valid booking edit lock exists for another staff member.",
    request,
    sourceArea: "Bookings",
  });

  return Response.json(
    {
      error: "This booking is currently being edited.",
      lock: activeLock,
    },
    { status: 409 },
  );
}

async function releaseTableClaimsForBookings(
  supabase: SupabaseClient,
  bookingIds: string[],
) {
  const uniqueBookingIds = [...new Set(bookingIds.filter(Boolean))];

  if (uniqueBookingIds.length === 0) {
    return;
  }

  const { error } = await supabase
    .from("show_tables")
    .update({
      booking_id: null,
      status: "available",
      updated_at: new Date().toISOString(),
    })
    .in("booking_id", uniqueBookingIds)
    .eq("status", "booked");

  if (error) {
    throw error;
  }
}

async function persistBookingTableAssignment(
  request: Request,
  booking: DemoBooking | undefined,
) {
  const auth = await requireActiveStaff(request);

  if (
    auth.error ||
    !auth.serviceClient ||
    !auth.staffProfile ||
    !auth.user
  ) {
    return auth.error;
  }

  const roleRow = Array.isArray(auth.staffProfile.roles)
    ? auth.staffProfile.roles[0]
    : auth.staffProfile.roles;
  const role = getAdminRoleFromName(roleRow?.name);

  if (!role || !rolePermissions[role].includes("bookings:manage")) {
    return Response.json(
      { error: "Booking management access is required." },
      { status: 403 },
    );
  }

  if (
    !booking?.reference ||
    !booking.tableId
  ) {
    return Response.json(
      { error: "A valid booking table assignment is required." },
      { status: 400 },
    );
  }

  const { data: beforeBooking, error: bookingLoadError } =
    await auth.serviceClient
      .from("bookings")
      .select(bookingSelect)
      .eq("booking_reference", booking.reference)
      .maybeSingle();

  if (bookingLoadError) {
    throw bookingLoadError;
  }

  if (!beforeBooking) {
    return Response.json(
      { error: "Booking could not be resolved." },
      { status: 404 },
    );
  }

  if ((beforeBooking as { archived_at?: string | null }).archived_at) {
    return Response.json(
      { error: "Archived bookings must be restored before editing." },
      { status: 409 },
    );
  }

  const bookingId = (beforeBooking as { id: string }).id;
  const showId = (beforeBooking as { show_id: string }).show_id;

  const { data: show, error: showError } = await auth.serviceClient
    .from("shows")
    .select("id,venue")
    .eq("id", showId)
    .maybeSingle();

  if (showError) {
    throw showError;
  }

  const location = normalizeShowLocation(show?.venue);
  const venueScope = normalizeStaffVenueScope(auth.staffProfile.venue_scope ?? []);

  if (!location || (!venueScope.includes("all") && !venueScope.includes(location))) {
    return Response.json(
      { error: "This performance is outside your assigned location." },
      { status: 403 },
    );
  }

  const { data: assignment, error: assignmentError } =
    await auth.serviceClient.rpc("assign_unallocated_booking_table_atomic", {
      p_booking_id: bookingId,
      p_target_table_id: booking.tableId,
      ...(hasBookingOperationalAuthority(auth.staffProfile) ? { p_actor_staff_profile_id: auth.staffProfile.id, p_actor_auth_user_id: auth.user.id } : {}),
    });

  if (assignmentError) {
    await recordBookingAmendmentFailure({ ...auth, serviceClient: auth.serviceClient }, request, booking.reference, "assign-table", assignmentError);
    const occupancyConflict = getTableOccupancyConflict(
      assignmentError.message,
    );

    if (occupancyConflict) {
      return Response.json({ error: occupancyConflict }, { status: 409 });
    }

    const knownConflict = [
      "BOOKING_ALREADY_ASSIGNED",
      "BOOKING_NOT_ASSIGNABLE",
      "MERGED_TABLE_NOT_AVAILABLE",
      "TABLE_NOT_AVAILABLE",
    ].some((code) => assignmentError.message.includes(code));

    if (knownConflict) {
      const bookingNoLongerAssignable =
        assignmentError.message.includes("BOOKING_NOT_ASSIGNABLE");

      return Response.json(
        {
          error: bookingNoLongerAssignable
            ? "This booking is no longer eligible for Floor assignment. Refresh Floor and review its status."
            : "The selected table is no longer valid for this booking. Refresh Floor and choose another table.",
        },
        { status: 409 },
      );
    }

    throw assignmentError;
  }

  const result = assignment as {
    booking_id: string;
    booking_reference: string;
    show_id: string;
    table_code: string;
    table_id: string;
  };

  await tryRecordAuditEvent(
    auth.serviceClient,
    auth.staffProfile,
    auth.user,
    {
      action: "booking.table-assign",
      afterValues: { table_id: result.table_id },
      beforeValues: {
        table_id: (beforeBooking as { table_id: string | null }).table_id,
      },
      changedFields: ["table_id"],
      entityId: bookingId,
      entityReference: booking.reference,
      entityType: "booking",
      outcome: "success",
      reason: `Assigned table ${result.table_code}.`,
      request,
      sourceArea: "Operations Floor",
    },
  );

  await notifyAppleWalletBooking(auth.serviceClient, bookingId);

  return Response.json({
    bookingId: result.booking_id,
    bookingReference: result.booking_reference,
    showId: result.show_id,
    tableCode: result.table_code,
    tableId: result.table_id,
  });
}

async function persistPhysicalTableMapping(
  request: Request,
  bookingReference?: string,
  targetTableId?: string,
) {
  const auth = await requireActiveStaff(request);

  if (
    auth.error ||
    !auth.serviceClient ||
    !auth.staffProfile ||
    !auth.user
  ) {
    return auth.error;
  }

  const roleRow = Array.isArray(auth.staffProfile.roles)
    ? auth.staffProfile.roles[0]
    : auth.staffProfile.roles;
  const role = getAdminRoleFromName(roleRow?.name);

  if (!role || !rolePermissions[role].includes("bookings:manage")) {
    return Response.json(
      { error: "Booking management access is required." },
      { status: 403 },
    );
  }

  if (!bookingReference?.trim() || !targetTableId?.trim()) {
    return Response.json(
      { error: "A booking and operational table are required." },
      { status: 400 },
    );
  }

  const { data: booking, error: bookingError } = await auth.serviceClient
    .from("bookings")
    .select("id,booking_reference,show_id,table_id,section,zone_entitlements,guest_count,booking_status,archived_at")
    .eq("booking_reference", bookingReference.trim())
    .maybeSingle();

  if (bookingError) {
    throw bookingError;
  }

  if (!booking || booking.archived_at) {
    return Response.json(
      { error: "The active booking could not be resolved." },
      { status: booking ? 409 : 404 },
    );
  }

  if (
    Array.isArray(booking.zone_entitlements) &&
    booking.zone_entitlements.length > 1
  ) {
    return Response.json(
      { error: "Use the Corporate multi-zone Floor workflow for this booking." },
      { status: 409 },
    );
  }

  const { data: currentClaims, error: currentClaimsError } =
    await auth.serviceClient
      .from("show_tables")
      .select("id")
      .eq("booking_id", booking.id)
      .is("merged_parent_id", null);

  if (currentClaimsError) throw currentClaimsError;
  if ((currentClaims ?? []).length > 1) {
    return Response.json(
      {
        error:
          "This booking uses multiple tables. Use Manual table set to move the complete assignment together.",
      },
      { status: 409 },
    );
  }

  const sourceTableQuery = booking.table_id
    ? auth.serviceClient
        .from("show_tables")
        .select("id,show_id,table_code,section,status,booking_id,is_physical,is_override,availability_scope,merged_from,merged_parent_id")
        .eq("id", booking.table_id)
        .maybeSingle()
    : Promise.resolve({ data: null, error: null });

  const [
    { data: show, error: showError },
    { data: sourceTable, error: sourceTableError },
    { data: targetTable, error: tableError },
  ] = await Promise.all([
      auth.serviceClient
        .from("shows")
        .select("id,venue")
        .eq("id", booking.show_id)
        .maybeSingle(),
      sourceTableQuery,
      auth.serviceClient
        .from("show_tables")
        .select("id,show_id,table_code,section,capacity,capacity_configured,status,booking_id,is_physical,is_override,availability_scope,merged_from,merged_parent_id")
        .eq("id", targetTableId.trim())
        .maybeSingle(),
    ]);

  if (showError) {
    throw showError;
  }

  if (tableError) {
    throw tableError;
  }

  if (sourceTableError) {
    throw sourceTableError;
  }

  const location = normalizeShowLocation(show?.venue);
  const venueScope = normalizeStaffVenueScope(auth.staffProfile.venue_scope ?? []);

  if (!location || (!venueScope.includes("all") && !venueScope.includes(location))) {
    return Response.json(
      { error: "This performance is outside your assigned location." },
      { status: 403 },
    );
  }

  const typedTargetTable = targetTable as ShowTableAssignmentRow | null;
  const typedSourceTable = sourceTable as ShowTableAssignmentRow | null;
  const targetBookingSection = getBookingSectionForTableZone(
    typedTargetTable?.section,
  );
  const targetMergedMemberIds = Array.from(
    new Set(typedTargetTable?.merged_from ?? []),
  );
  const targetIsPhysical =
    typedTargetTable?.is_physical === true &&
    targetMergedMemberIds.length === 0;
  const targetIsTemporaryOperational = Boolean(
    typedTargetTable &&
      typedTargetTable.is_physical !== true &&
      typedTargetTable.is_override === true &&
      typedTargetTable.availability_scope === "operational" &&
      !typedTargetTable.merged_parent_id &&
      targetMergedMemberIds.length === 0,
  );
  const targetIsMergedCandidate = Boolean(
    typedTargetTable &&
      typedTargetTable.is_physical !== true &&
      typedTargetTable.is_override === true &&
      typedTargetTable.availability_scope === "operational" &&
      !typedTargetTable.merged_parent_id &&
      targetMergedMemberIds.length >= 2 &&
      targetMergedMemberIds.length ===
        (typedTargetTable.merged_from ?? []).length,
  );
  let targetIsValidMergedParent = false;

  if (typedTargetTable && targetIsMergedCandidate) {
    const { data: memberRows, error: memberError } = await auth.serviceClient
      .from("show_tables")
      .select("id,show_id,section,capacity,capacity_configured,status,booking_id,is_physical,merged_from,merged_parent_id")
      .in("id", targetMergedMemberIds);

    if (memberError) {
      throw memberError;
    }

    const typedMemberRows = (memberRows ?? []) as ShowTableAssignmentRow[];
    targetIsValidMergedParent =
      typedMemberRows.length === targetMergedMemberIds.length &&
      typedMemberRows.every(
        (member) =>
          member.show_id === typedTargetTable.show_id &&
          normalizeTableZone(member.section) ===
            normalizeTableZone(typedTargetTable.section) &&
          member.is_physical === true &&
          member.capacity_configured !== false &&
          member.capacity !== null &&
          member.status === "disabled" &&
          !member.booking_id &&
          member.merged_parent_id === typedTargetTable.id &&
          !(member.merged_from ?? []).length,
      ) &&
      typedMemberRows.reduce(
        (total, member) => total + Number(member.capacity ?? 0),
        0,
      ) === Number(typedTargetTable.capacity ?? 0);
  }

  if (
    !typedTargetTable ||
    typedTargetTable.show_id !== booking.show_id ||
    !targetBookingSection ||
    (!targetIsPhysical &&
      !targetIsTemporaryOperational &&
      !targetIsValidMergedParent) ||
    !typedTargetTable.capacity_configured ||
    typedTargetTable.capacity === null ||
    getTableBookingMaximum({ zoneId: normalizeTableZone(typedTargetTable.section),
      tableNumber: typedTargetTable.table_code, physicalTable: typedTargetTable.is_physical,
      seatCapacity: Number(typedTargetTable.capacity), capacityConfigured: typedTargetTable.capacity_configured,
      isOverride: typedTargetTable.is_override, mergedFrom: typedTargetTable.merged_from ?? [],
      mergedInto: typedTargetTable.merged_parent_id ?? undefined }) < booking.guest_count ||
    typedTargetTable.merged_parent_id ||
    typedTargetTable.status === "disabled" ||
    (typedTargetTable.id !== booking.table_id &&
      (typedTargetTable.status !== "available" || typedTargetTable.booking_id)) ||
    (typedTargetTable.id === booking.table_id &&
      typedTargetTable.booking_id !== booking.id)
  ) {
    return Response.json(
      { error: "The selected operational table is not available for this booking." },
      { status: 409 },
    );
  }

  const capacityResult = await validateBookingCapacityIncrease(
    auth.serviceClient,
    {
      bookingReference: booking.booking_reference,
      bookingStatus: booking.booking_status,
      guestCount: booking.guest_count,
      section: targetBookingSection,
      showId: booking.show_id,
    },
  );

  if (!capacityResult.allowed) {
    return getBookingCapacityConflictResponse(capacityResult);
  }

  const { data: mappingResult, error: mappingError } = await auth.serviceClient.rpc(
    "map_booking_operational_table_atomic",
    {
      p_booking_id: booking.id,
      p_expected_previous_table_id: booking.table_id,
      p_target_table_id: typedTargetTable.id,
      ...(hasBookingOperationalAuthority(auth.staffProfile) ? { p_actor_staff_profile_id: auth.staffProfile.id, p_actor_auth_user_id: auth.user.id } : {}),
    },
  );

  if (mappingError) {
    await recordBookingAmendmentFailure({ ...auth, serviceClient: auth.serviceClient }, request, bookingReference, "map-physical-table", mappingError);
    throw mappingError;
  }

  const zoneChanged = booking.section !== targetBookingSection;
  const sourceTableCode = typedSourceTable?.table_code ?? "unknown";

  await tryRecordAuditEvent(
    auth.serviceClient,
    auth.staffProfile,
    auth.user,
    {
      afterValues: {
        section: targetBookingSection,
        table_code: typedTargetTable.table_code,
        table_id: typedTargetTable.id,
      },
      beforeValues: {
        section: booking.section,
        table_code: sourceTableCode,
        table_id: booking.table_id,
      },
      changedFields: zoneChanged ? ["section", "table_id"] : ["table_id"],
      entityId: booking.id,
      entityReference: booking.booking_reference,
      entityType: "booking",
      outcome: "success",
      action:
        typedSourceTable?.is_physical === true ||
        typedSourceTable?.availability_scope === "operational" ||
        (typedSourceTable?.merged_from?.length ?? 0) >= 2
          ? "booking.physical_table_reallocated"
          : "booking.physical_table_map",
      reason:
        typedSourceTable?.is_physical === true ||
        typedSourceTable?.availability_scope === "operational" ||
        (typedSourceTable?.merged_from?.length ?? 0) >= 2
          ? `Reallocated ${booking.section} table ${sourceTableCode} to ${targetBookingSection} table ${typedTargetTable.table_code}.`
          : `Mapped ${booking.section} legacy assignment ${sourceTableCode} to ${targetBookingSection} operational table ${typedTargetTable.table_code}.`,
      request,
      sourceArea: "Operations Floor",
    },
  );

  if (booking.table_id && booking.table_id !== typedTargetTable.id) {
    await notifyAppleWalletBooking(auth.serviceClient, booking.id);
  }

  return Response.json({
    bookingId: booking.id,
    bookingReference: booking.booking_reference,
    mapping: mappingResult,
    showId: booking.show_id,
    section: targetBookingSection,
    tableCode: typedTargetTable.table_code,
    tableId: typedTargetTable.id,
  });
}

async function persistCorporateZoneTransfer(
  request: Request,
  input: {
    bookingReference?: string;
    expectedShowId?: string;
    expectedTableId?: string | null;
    expectedUpdatedAt?: string;
    expectedZone?: string;
    targetZone?: string;
  },
) {
  const auth = await requireActiveStaff(request);

  if (
    auth.error ||
    !auth.serviceClient ||
    !auth.staffProfile ||
    !auth.user
  ) {
    return auth.error;
  }

  const roleRow = Array.isArray(auth.staffProfile.roles)
    ? auth.staffProfile.roles[0]
    : auth.staffProfile.roles;
  const role = getAdminRoleFromName(roleRow?.name);

  if (!role || !rolePermissions[role].includes("bookings:manage")) {
    return Response.json(
      { error: "Booking management access is required." },
      { status: 403 },
    );
  }

  const bookingReference = input.bookingReference?.trim() ?? "";
  const expectedShowId = input.expectedShowId?.trim() ?? "";
  const expectedUpdatedAt = input.expectedUpdatedAt?.trim() ?? "";
  const expectedZone = input.expectedZone?.trim() ?? "";
  const targetZone = input.targetZone?.trim() ?? "";
  const targetSection = getBookingSectionForTableZone(targetZone);

  if (
    !bookingReference ||
    !expectedShowId ||
    !expectedUpdatedAt ||
    !expectedZone ||
    !targetSection
  ) {
    return Response.json(
      { error: "A current Corporate booking, show, and target seating zone are required." },
      { status: 400 },
    );
  }

  const { data: booking, error: bookingError } = await auth.serviceClient
    .from("bookings")
    .select(
      "id,booking_reference,booking_source,booking_origin,show_id,table_id,section,guest_count,updated_at,archived_at",
    )
    .eq("booking_reference", bookingReference)
    .maybeSingle();

  if (bookingError) throw bookingError;
  if (!booking || booking.archived_at) {
    return Response.json(
      { error: "The active Corporate booking could not be resolved." },
      { status: booking ? 409 : 404 },
    );
  }
  if (
    booking.booking_origin !== "corporate" ||
    booking.booking_source !== "corporate-direct"
  ) {
    return Response.json(
      { error: "Independent seating-zone transfer is available only for Corporate bookings." },
      { status: 409 },
    );
  }

  const { data: show, error: showError } = await auth.serviceClient
    .from("shows")
    .select("id,venue")
    .eq("id", booking.show_id)
    .maybeSingle();
  if (showError) throw showError;

  const location = normalizeShowLocation(show?.venue);
  const venueScope = normalizeStaffVenueScope(auth.staffProfile.venue_scope ?? []);
  if (!location || (!venueScope.includes("all") && !venueScope.includes(location))) {
    return Response.json(
      { error: "This performance is outside your assigned location." },
      { status: 403 },
    );
  }

  const { data, error } = await auth.serviceClient.rpc(
    "transfer_corporate_booking_zone_atomic",
    {
      p_actor_auth_user_id: auth.user.id,
      p_actor_location_scope: auth.staffProfile.venue_scope ?? [],
      p_actor_name: auth.staffProfile.full_name ?? auth.user.email,
      p_actor_role: roleRow?.name ?? "staff",
      p_actor_staff_profile_id: auth.staffProfile.id,
      p_booking_reference: bookingReference,
      p_expected_show_id: expectedShowId,
      p_expected_table_id: input.expectedTableId || null,
      p_expected_updated_at: expectedUpdatedAt,
      p_expected_zone: expectedZone,
      p_target_zone: targetZone,
    },
  );

  if (error) {
    await recordBookingAmendmentFailure({ ...auth, serviceClient: auth.serviceClient }, request, bookingReference, "transfer-corporate-zone", error);
    throw error;
  }
  try {
    await notifyAppleWalletBooking(auth.serviceClient, booking.id);
  } catch (walletError) {
    console.error(
      "[Zingara API] Corporate zone moved but Wallet refresh failed",
      walletError,
    );
  }

  return Response.json({ ok: true, result: data });
}

async function persistBookingZoneTableSet(
  request: Request,
  input: {
    bookingReference?: string;
    expectedTableIds?: string[];
    expectedUpdatedAt?: string;
    targetTableIds?: string[];
    targetZone?: string;
  },
) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.serviceClient || !auth.staffProfile || !auth.user) {
    return auth.error;
  }

  const roleRow = Array.isArray(auth.staffProfile.roles)
    ? auth.staffProfile.roles[0]
    : auth.staffProfile.roles;
  const role = getAdminRoleFromName(roleRow?.name);
  const bookingReference = input.bookingReference?.trim() ?? "";
  const expectedUpdatedAt = input.expectedUpdatedAt?.trim() ?? "";
  const expectedTableIds = Array.from(
    new Set((input.expectedTableIds ?? []).filter(Boolean)),
  );
  const targetTableIds = Array.from(
    new Set((input.targetTableIds ?? []).filter(Boolean)),
  );
  const targetZone = input.targetZone?.trim() ?? "";

  if (
    !role ||
    !rolePermissions[role].includes("bookings:manage") ||
    !rolePermissions[role].includes("tables:manage")
  ) {
    return Response.json(
      { error: "Booking and table management access is required." },
      { status: 403 },
    );
  }

  if (
    !bookingReference ||
    !expectedUpdatedAt ||
    !targetZone ||
    targetTableIds.length === 0 ||
    targetTableIds.length !== (input.targetTableIds ?? []).length ||
    expectedTableIds.length !== (input.expectedTableIds ?? []).length
  ) {
    return Response.json(
      { error: "Select a valid, distinct operational table set." },
      { status: 400 },
    );
  }

  const { data, error } = await auth.serviceClient.rpc(
    "reallocate_booking_zone_tables_atomic",
    {
      p_actor_auth_user_id: auth.user.id,
      p_actor_staff_profile_id: auth.staffProfile.id,
      p_booking_reference: bookingReference,
      p_expected_table_ids: expectedTableIds,
      p_expected_updated_at: expectedUpdatedAt,
      p_target_table_ids: targetTableIds,
      p_target_zone: targetZone,
    },
  );

  if (error) {
    await recordBookingAmendmentFailure({ ...auth, serviceClient: auth.serviceClient }, request, bookingReference, "reallocate-zone-tables", error);
    throw error;
  }

  return Response.json({ ok: true, result: data });
}

async function persistCorporateZoneEntitlementUpdate(
  request: Request,
  input: {
    bookingReference?: string;
    expectedUpdatedAt?: string;
    validateOnly?: boolean;
    zoneEntitlements?: CorporateZoneEntitlement[];
  },
) {
  const auth = await requireActiveStaff(request);
  if (auth.error || !auth.serviceClient || !auth.staffProfile || !auth.user) {
    return auth.error;
  }

  const roleRow = Array.isArray(auth.staffProfile.roles)
    ? auth.staffProfile.roles[0]
    : auth.staffProfile.roles;
  const role = getAdminRoleFromName(roleRow?.name);
  if (!role || !rolePermissions[role].includes("bookings:manage")) {
    return Response.json(
      { error: "Booking management access is required." },
      { status: 403 },
    );
  }

  const bookingReference = input.bookingReference?.trim() ?? "";
  const expectedUpdatedAt = input.expectedUpdatedAt?.trim() ?? "";
  const draft = (input.zoneEntitlements ?? []).map((entitlement) => ({
    pax: String(entitlement.pax),
    zoneId: entitlement.zoneId,
  }));
  const totalPax = draft.reduce((sum, entitlement) => sum + Number(entitlement.pax), 0);
  const entitlements = parseCorporateZoneEntitlements(draft, totalPax);
  if (!bookingReference || !expectedUpdatedAt || !entitlements) {
    return Response.json(
      { error: "A valid Corporate booking and complete seating allocation are required." },
      { status: 400 },
    );
  }

  const { data: booking, error: bookingError } = await auth.serviceClient
    .from("bookings")
    .select("id,booking_reference,booking_source,booking_origin,show_id,guest_count,archived_at")
    .eq("booking_reference", bookingReference)
    .maybeSingle();
  if (bookingError) throw bookingError;
  if (!booking || booking.archived_at) {
    return Response.json(
      { error: "The active Corporate booking could not be resolved." },
      { status: booking ? 409 : 404 },
    );
  }
  if (booking.booking_origin !== "corporate" || booking.booking_source !== "corporate-direct") {
    return Response.json(
      { error: "Multi-zone seating allocation is available only for Corporate bookings." },
      { status: 409 },
    );
  }
  if (totalPax !== booking.guest_count && !hasBookingOperationalAuthority(auth.staffProfile)) {
    return Response.json(
      { error: `This booking has ${booking.guest_count} guests. Allocate all ${booking.guest_count} guests across the selected seating zones before saving.` },
      { status: 400 },
    );
  }

  const { data: show, error: showError } = await auth.serviceClient
    .from("shows")
    .select("id,venue")
    .eq("id", booking.show_id)
    .maybeSingle();
  if (showError) throw showError;
  const location = normalizeShowLocation(show?.venue);
  const venueScope = normalizeStaffVenueScope(auth.staffProfile.venue_scope ?? []);
  if (!location || (!venueScope.includes("all") && !venueScope.includes(location))) {
    return Response.json(
      { error: "This performance is outside your assigned location." },
      { status: 403 },
    );
  }

  const { data, error } = await auth.serviceClient.rpc(
    "update_corporate_booking_zone_entitlements_atomic",
    {
      p_actor_auth_user_id: auth.user.id,
      p_actor_staff_profile_id: auth.staffProfile.id,
      p_booking_reference: bookingReference,
      p_expected_updated_at: expectedUpdatedAt,
      p_validate_only: Boolean(input.validateOnly),
      p_zone_entitlements: entitlements,
    },
  );
  if (error) {
    await recordBookingAmendmentFailure({ ...auth, serviceClient: auth.serviceClient }, request, bookingReference, "update-zone-entitlements", error);
    throw error;
  }

  return Response.json({ ok: true, result: data });
}

async function persistBookingShowTransfer(
  request: Request,
  input: {
    bookingReference?: string;
    destinationShowId?: string;
    expectedShowId?: string;
    restrictedShowApprovalReason?: string;
    twoSeaterOverrideReason?: string;
  },
) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.serviceClient || !auth.staffProfile || !auth.user) {
    return auth.error;
  }

  const roleRow = Array.isArray(auth.staffProfile.roles)
    ? auth.staffProfile.roles[0]
    : auth.staffProfile.roles;
  const role = getAdminRoleFromName(roleRow?.name);

  if (!role || !rolePermissions[role].includes("bookings:manage")) {
    return Response.json(
      { error: "Booking management access is required." },
      { status: 403 },
    );
  }

  const bookingReference = input.bookingReference?.trim();
  const destinationShowId = input.destinationShowId?.trim();
  const expectedShowId = input.expectedShowId?.trim();
  const twoSeaterOverrideReason = normalizeTwoSeaterOverrideReason(
    input.twoSeaterOverrideReason,
  );
  const restrictedShowApprovalReason = normalizeInternalShowApprovalReason(
    input.restrictedShowApprovalReason,
  ) || (hasBookingOperationalAuthority(auth.staffProfile) ? "Authorised Box Office performance selection." : "");

  if (!bookingReference || !destinationShowId || !expectedShowId) {
    return Response.json(
      { error: "A booking, current show, and destination show are required." },
      { status: 400 },
    );
  }

  const [bookingResult, sourceShowResult, destinationShowResult] =
    await Promise.all([
      auth.serviceClient
        .from("bookings")
        .select("id,booking_reference,show_id,section,guest_count,booking_status,payment_status,total_amount,amount_paid,balance_outstanding,notes,archived_at")
        .eq("booking_reference", bookingReference)
        .maybeSingle(),
      auth.serviceClient
        .from("shows")
        .select("id,name,date,time,venue,status")
        .eq("id", expectedShowId)
        .maybeSingle(),
      auth.serviceClient
        .from("shows")
        .select("id,name,date,time,venue,status")
        .eq("id", destinationShowId)
        .maybeSingle(),
    ]);

  if (bookingResult.error || sourceShowResult.error || destinationShowResult.error) {
    throw (
      bookingResult.error ?? sourceShowResult.error ?? destinationShowResult.error
    );
  }

  const booking = bookingResult.data;
  const sourceShow = sourceShowResult.data;
  const destinationShow = destinationShowResult.data;

  if (!booking || !sourceShow || !destinationShow) {
    return Response.json(
      { error: "The booking or selected show could not be resolved." },
      { status: 404 },
    );
  }

  if (booking.show_id !== expectedShowId) {
    return Response.json(
      { error: "The booking's current show changed. Refresh and try again." },
      { status: 409 },
    );
  }

  if (destinationShow.id === booking.show_id) {
    return Response.json(
      { error: "Select a different active show." },
      { status: 409 },
    );
  }

  const { data: activeBuyout, error: activeBuyoutError } = await auth.serviceClient
    .from("corporate_buyouts")
    .select("id")
    .eq("show_id", destinationShow.id)
    .in("state", ["provisional", "awaiting_payment", "fully_paid", "confirmed"])
    .maybeSingle();
  if (activeBuyoutError) throw activeBuyoutError;

  const internalDecision = getInternalShowBookingDecision({
    hasActiveBuyout: Boolean(activeBuyout),
    status: destinationShow.status,
  });
  if (!internalDecision.allowed) {
    return Response.json(
      { error: internalDecision.reason },
      { status: 409 },
    );
  }
  if (internalDecision.requiresManagementApproval && !hasBookingOperationalAuthority(auth.staffProfile)) {
    if (!rolePermissions[role].includes("bookings:reconcile")) {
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

  const destinationCommercialConfiguration = await loadShowCustomPricing(
    auth.serviceClient,
    destinationShow.id,
  );
  if (isFullPaymentOnlyPolicy(destinationCommercialConfiguration)) {
    const paymentOption = booking.notes?.startsWith(bookingMetadataPrefix)
      ? (() => {
          try {
            return String(
              (JSON.parse(booking.notes.slice(bookingMetadataPrefix.length)) as {
                paymentOption?: unknown;
              }).paymentOption ?? "",
            );
          } catch {
            return "";
          }
        })()
      : "";
    const totalAmount = Number(booking.total_amount) || 0;
    const amountPaid = Number(booking.amount_paid) || 0;
    const outstanding = Number(booking.balance_outstanding) || 0;
    const isFullyPaid =
      booking.payment_status === "fully_paid" &&
      totalAmount > 0 &&
      amountPaid >= totalAmount &&
      outstanding === 0;
    const isUnpaidFullAgreement =
      booking.payment_status === "pending_payment" &&
      totalAmount > 0 &&
      amountPaid === 0 &&
      outstanding === totalAmount &&
      paymentOption !== "deposit";

    if (!isFullyPaid && !isUnpaidFullAgreement) {
      return Response.json(
        {
          code: "FULL_PAYMENT_ONLY",
          error:
            "The destination performance requires full payment. Settle this booking in full before moving it.",
        },
        { status: 409 },
      );
    }
  }

  const venueScope = normalizeStaffVenueScope(auth.staffProfile.venue_scope ?? []);
  const sourceLocation = normalizeShowLocation(sourceShow.venue);
  const destinationLocation = normalizeShowLocation(destinationShow.venue);
  const canAccessLocation = (
    location: ReturnType<typeof normalizeShowLocation>,
  ) =>
    Boolean(
      location &&
        (venueScope.includes("all") || venueScope.includes(location)),
    );

  if (!canAccessLocation(sourceLocation) || !canAccessLocation(destinationLocation)) {
    return Response.json(
      { error: "One of these performances is outside your assigned location." },
      { status: 403 },
    );
  }

  if (twoSeaterOverrideReason || (Number(bookingResult.data?.guest_count) === 2 && hasBookingOperationalAuthority(auth.staffProfile))) {
    if (!canOverrideTwoSeaterLimit(role)) {
      return Response.json(
        { error: "You are not authorised to override the two-guest booking limit." },
        { status: 403 },
      );
    }

    await authorizeTwoSeaterLimitOverride(auth.serviceClient, {
      actorAuthUserId: auth.user.id,
      actorLocationScope: auth.staffProfile.venue_scope ?? [],
      actorName: auth.staffProfile.full_name ?? auth.user.email,
      actorRole: role,
      actorStaffProfileId: auth.staffProfile.id,
      bookingReference,
      reason: twoSeaterOverrideReason || "Authorised Box Office performance selection.",
      request,
      showId: destinationShowId,
    });
  }

  const requestId =
    request.headers.get("x-vercel-id") ??
    request.headers.get("x-request-id") ??
    crypto.randomUUID();
  const { data, error } = await auth.serviceClient.rpc(
    "transfer_booking_show_atomic",
    {
      p_actor_auth_user_id: auth.user.id,
      p_actor_location_scope: auth.staffProfile.venue_scope ?? [],
      p_actor_name: auth.staffProfile.full_name ?? auth.user.email,
      p_actor_role: getActorRoleLabel(role),
      p_actor_staff_profile_id: auth.staffProfile.id,
      p_booking_reference: bookingReference,
      p_destination_show_id: destinationShowId,
      p_expected_show_id: expectedShowId,
      p_request_id: requestId,
      p_user_agent: request.headers.get("user-agent"),
    },
  );

  if (error) {
    const message = error.message ?? "";
    await recordBookingAmendmentFailure({ ...auth, serviceClient: auth.serviceClient }, request, bookingReference, "transfer-show", error);

    if (
      message.includes("BOOKING_SHOW_CHANGED") ||
      message.includes("ARCHIVED_BOOKING_TRANSFER_BLOCKED") ||
      message.includes("BOOKING_STATUS_TRANSFER_BLOCKED") ||
      message.includes("DESTINATION_SHOW_NOT_ACTIVE") ||
      message.includes("BOOKING_ZONE_NOT_SUPPORTED") ||
      message.includes("ZONE_CAPACITY_EXCEEDED") ||
      message.includes("TWO_SEATER_BOOKING_LIMIT_REACHED") ||
      message.includes("FULL_PAYMENT_ONLY") ||
      message.includes("FULL_PAYMENT_VERIFICATION_REQUIRED")
    ) {
      const publicMessage = message.includes("FULL_PAYMENT")
        ? "The destination performance requires full payment. Settle this booking in full before moving it."
        : message.includes("TWO_SEATER_BOOKING_LIMIT_REACHED")
        ? "The destination performance has reached its limit for two-guest table requests."
        : message.includes("ZONE_CAPACITY_EXCEEDED")
          ? "The destination show does not have enough capacity in this seating zone."
          : "The booking or destination show is no longer eligible for this move.";

      return Response.json(
        {
          canOverride: canOverrideTwoSeaterLimit(role),
          code: message.includes("TWO_SEATER_BOOKING_LIMIT_REACHED")
            ? "TWO_SEATER_BOOKING_LIMIT_REACHED"
            : undefined,
          error: publicMessage,
        },
        { status: 409 },
      );
    }

    throw error;
  }

  const result = data as {
    booking_id?: string;
    destination_show_id?: string;
    idempotent?: boolean;
    table_assigned?: boolean;
    table_code?: string | null;
    table_id?: string | null;
  } | null;

  if (!result?.idempotent && result?.booking_id) {
    await notifyAppleWalletBooking(auth.serviceClient, result.booking_id);
  }

  if (!result?.idempotent && internalDecision.requiresManagementApproval) {
    await recordAuditEvent(auth.serviceClient, auth.staffProfile, auth.user, {
      action: "booking.restricted-show-transfer-approved",
      afterValues: {
        approval: internalDecision.label,
        destinationShowId,
        destinationShowStatus: destinationShow.status,
      },
      changedFields: ["showId", "showStatus"],
      entityId: result?.booking_id ?? booking.id,
      entityReference: bookingReference,
      entityType: "booking",
      outcome: "success",
      reason: restrictedShowApprovalReason,
      request,
      sourceArea: "Bookings",
    });
  }

  return Response.json({
    bookingId: result?.booking_id ?? booking.id,
    bookingReference,
    destinationShowId: result?.destination_show_id ?? destinationShowId,
    idempotent: Boolean(result?.idempotent),
    tableAssigned: Boolean(result?.table_assigned),
    tableCode: result?.table_code ?? null,
    tableId: result?.table_id ?? null,
  });
}

async function runBookingTransaction(request: Request, body?: unknown) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.serviceClient || !auth.staffProfile || !auth.user) {
    return auth.error;
  }

  const roleRow = Array.isArray(auth.staffProfile.roles)
    ? auth.staffProfile.roles[0]
    : auth.staffProfile.roles;
  const role = getAdminRoleFromName(roleRow?.name);

  if (!role || !rolePermissions[role].includes("bookings:manage")) {
    return Response.json(
      { error: "Booking management access is required." },
      { status: 403 },
    );
  }

  const rawRequestBody = body ?? (await request.json());
  const calendarBookingContext =
    typeof rawRequestBody === "object" &&
    rawRequestBody &&
    "calendarBookingContext" in rawRequestBody
      ? (rawRequestBody as {
          calendarBookingContext?: CalendarBookingLockContext | null;
        }).calendarBookingContext
      : null;
  const rawBooking =
    typeof rawRequestBody === "object" && rawRequestBody && "booking" in rawRequestBody
      ? (rawRequestBody as { booking?: DemoBooking }).booking
      : undefined;
  const restrictedShowApprovalReason = normalizeInternalShowApprovalReason(
    typeof rawRequestBody === "object" &&
      rawRequestBody &&
      "restrictedShowApprovalReason" in rawRequestBody
      ? (rawRequestBody as { restrictedShowApprovalReason?: unknown })
          .restrictedShowApprovalReason
      : "",
  ) || (hasBookingOperationalAuthority(auth.staffProfile) ? "Authorised Box Office performance selection." : "");
  let restrictedShowApproval: {
    label: string;
    showId: string;
    status: string;
  } | null = null;
  const requestBody = rawBooking
    ? {
        ...(rawRequestBody as Record<string, unknown>),
        booking: {
          ...rawBooking,
          source: enforceCorporateBookingSource(
            rawBooking.partySize,
            rawBooking.source,
          ),
        },
      }
    : rawRequestBody;
  const bookingReference =
    typeof requestBody === "object" &&
    requestBody &&
    "booking" in requestBody &&
    typeof (requestBody as { booking?: { reference?: unknown } }).booking
      ?.reference === "string"
      ? (requestBody as { booking: { reference: string } }).booking.reference
      : undefined;
  const supabase = auth.serviceClient;
  const actor = {
    staffProfile: auth.staffProfile,
    user: auth.user,
  };

  if (calendarBookingContext) {
    if (!hasValidCalendarBookingContext(calendarBookingContext) || !rawBooking) {
      return Response.json(
        { error: "A valid calendar booking context is required." },
        { status: 409 },
      );
    }

    if (
      !rawBooking.customer.name?.trim() ||
      !Number.isInteger(rawBooking.partySize) ||
      rawBooking.partySize < 1
    ) {
      return Response.json(
        { error: "Full Name and a valid Pax value are required." },
        { status: 400 },
      );
    }

    const { data: showRows, error: showError } = await supabase
      .from("shows")
      .select("id,date,time,venue,status,notes")
      .limit(500);
    const lockedShow = (showRows ?? []).find(
      (show) => getShowReference(show) === calendarBookingContext.showReference,
    );
    const lockedLocation = lockedShow
      ? normalizeShowLocation(lockedShow.venue)
      : null;

    const { data: activeBuyout, error: activeBuyoutError } = lockedShow
      ? await supabase
          .from("corporate_buyouts")
          .select("id")
          .eq("show_id", lockedShow.id)
          .in("state", ["provisional", "awaiting_payment", "fully_paid", "confirmed"])
          .maybeSingle()
      : { data: null, error: null };
    const internalDecision = getInternalShowBookingDecision({
      hasActiveBuyout: Boolean(activeBuyout),
      status: lockedShow?.status,
    });

    if (
      showError ||
      activeBuyoutError ||
      !lockedShow ||
      !internalDecision.allowed ||
      calendarBookingContext.showReference !== rawBooking.showId ||
      lockedShow.date !== calendarBookingContext.expectedDate ||
      lockedShow.time.slice(0, 5) !==
        calendarBookingContext.expectedTime.slice(0, 5) ||
      lockedLocation !== calendarBookingContext.expectedLocation
    ) {
      return Response.json(
        {
          error:
            "This performance changed after booking creation began. Reopen it from the Admin calendar.",
        },
        { status: 409 },
      );
    }

    if (internalDecision.requiresManagementApproval) {
      const operationalAuthority = hasBookingOperationalAuthority(auth.staffProfile);
      if (!operationalAuthority && !rolePermissions[role].includes("bookings:reconcile")) {
        return Response.json(
          { error: "Authorised management approval is required for this performance." },
          { status: 403 },
        );
      }
      if (!operationalAuthority && !isInternalShowApprovalReasonValid(restrictedShowApprovalReason)) {
        return Response.json(
          { error: "Enter the management approval reason before continuing." },
          { status: 400 },
        );
      }
      restrictedShowApproval = {
        label: internalDecision.label,
        showId: lockedShow.id,
        status: lockedShow.status,
      };
    }
  }
  const { data: beforeBooking } =
    supabase && bookingReference
      ? await supabase
          .from("bookings")
          .select(bookingSelect)
          .eq("booking_reference", bookingReference)
          .maybeSingle()
      : { data: null };

  if (
    supabase &&
    beforeBooking &&
    (beforeBooking as { archived_at?: string | null }).archived_at
  ) {
    await tryRecordAuditEvent(supabase, actor.staffProfile, actor.user, {
      action: "booking.edit",
      beforeValues: pickAuditFields(beforeBooking as Record<string, unknown>, [
        "booking_reference",
        "archived_at",
        "archive_reason",
      ]),
      entityId: (beforeBooking as { id?: string }).id ?? null,
      entityReference: bookingReference ?? "unknown-booking",
      entityType: "booking",
      outcome: "blocked",
      reason: "Archived bookings must be restored before editing.",
      request,
      sourceArea: "Bookings",
    });

    return Response.json(
      { error: "Archived bookings must be restored before editing." },
      { status: 409 },
    );
  }

  const forwardedHeaders = new Headers({
    "Content-Type": "application/json",
  });
  const forwardedBody = JSON.stringify(requestBody);
  const authorization = request.headers.get("authorization");
  const cookie = request.headers.get("cookie");
  const timestamp = Date.now().toString();
  const handoffSecret = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!handoffSecret) {
    return Response.json(
      { error: "Secure booking creation handoff is not configured." },
      { status: 500 },
    );
  }

  forwardedHeaders.set("x-zingara-booking-handoff-timestamp", timestamp);
  forwardedHeaders.set(
    "x-zingara-booking-handoff-staff",
    auth.staffProfile.id,
  );
  forwardedHeaders.set(
    "x-zingara-booking-handoff-signature",
    signInternalBookingHandoff({
      body: forwardedBody,
      secret: handoffSecret,
      staffProfileId: auth.staffProfile.id,
      timestamp,
    }),
  );

  if (authorization) {
    forwardedHeaders.set("authorization", authorization);
  }

  if (cookie) {
    forwardedHeaders.set("cookie", cookie);
  }

  const response = await fetch(new URL("/api/bookings", request.url), {
    body: forwardedBody,
    headers: forwardedHeaders,
    method: "POST",
  });
  const payload = await response.json().catch(() => ({}));

  if (supabase && bookingReference) {
    const { data: afterBooking } = await supabase
      .from("bookings")
      .select(bookingSelect)
      .eq("booking_reference", bookingReference)
      .maybeSingle();
    const diff = diffAuditFields(
      beforeBooking as Record<string, unknown> | null,
      afterBooking as Record<string, unknown> | null,
      bookingAuditFields,
    );
    const action = beforeBooking ? "booking.edit" : "booking.create";

    if (response.ok) {
      try {
        await recordAuditEvent(supabase, actor.staffProfile, actor.user, {
          action,
          afterValues:
            diff.changedFields.length > 0
              ? diff.afterValues
              : pickAuditFields(afterBooking as Record<string, unknown>, [
                  "booking_reference",
                  "booking_status",
                  "payment_status",
                ]),
          beforeValues: diff.beforeValues,
          changedFields:
            diff.changedFields.length > 0
              ? diff.changedFields
              : ["booking_reference"],
          entityId:
            ((afterBooking ?? beforeBooking) as { id?: string } | null)?.id ??
            null,
          entityReference: bookingReference,
          entityType: "booking",
          outcome: "success",
          request,
          sourceArea: "Bookings",
        });

        if (restrictedShowApproval) {
          await recordAuditEvent(supabase, actor.staffProfile, actor.user, {
            action: "booking.restricted-show-approved",
            afterValues: {
              approval: restrictedShowApproval.label,
              showId: restrictedShowApproval.showId,
              showStatus: restrictedShowApproval.status,
            },
            changedFields: ["showId", "showStatus"],
            entityId:
              ((afterBooking ?? beforeBooking) as { id?: string } | null)?.id ??
              null,
            entityReference: bookingReference,
            entityType: "booking",
            outcome: "success",
            reason: restrictedShowApprovalReason,
            request,
            sourceArea: "Bookings",
          });
        }

        if (!beforeBooking && Number((afterBooking as { addons_total?: number } | null)?.addons_total ?? 0) >= 0) {
          const createdMetadata = parseSerializedBookingNotes(
            (afterBooking as { notes?: unknown } | null)?.notes,
          );

          if ((createdMetadata?.addons?.length ?? 0) > 0) {
            await recordAuditEvent(supabase, actor.staffProfile, actor.user, {
              action: "booking.addons-created",
              afterValues: {
                addons: toAuditJsonValue(createdMetadata?.addons ?? []),
                addonsTotal: Number((afterBooking as { addons_total?: number }).addons_total ?? 0),
                obligation: Number((afterBooking as { total_amount?: number }).total_amount ?? 0),
                outstanding: Number((afterBooking as { balance_outstanding?: number }).balance_outstanding ?? 0),
              },
              beforeValues: { addons: [], addonsTotal: 0 },
              changedFields: ["addons", "addonsTotal"],
              entityId: (afterBooking as { id?: string } | null)?.id ?? null,
              entityReference: bookingReference,
              entityType: "booking",
              outcome: "success",
              request,
              sourceArea: "Bookings",
            });
          }
        }

        if (
          !beforeBooking &&
          (rawBooking?.corporatePaymentBasis === "invoice-outstanding" ||
            rawBooking?.corporatePaymentBasis === "invoice-paid")
        ) {
          const createdBooking = afterBooking as Record<string, unknown>;

          await recordAuditEvent(supabase, actor.staffProfile, actor.user, {
            action: "corporate.invoice-booking.created",
            afterValues: {
              amount_paid: toAuditJsonValue(createdBooking.amount_paid),
              balance_outstanding: toAuditJsonValue(
                createdBooking.balance_outstanding,
              ),
              booking_reference: bookingReference,
              obligation: toAuditJsonValue(createdBooking.total_amount),
              payment_basis: rawBooking.corporatePaymentBasis,
              payment_method: "eft",
            },
            changedFields: [
              "total_amount",
              "amount_paid",
              "balance_outstanding",
              "payment_status",
            ],
            entityId:
              (afterBooking as { id?: string } | null)?.id ?? null,
            entityReference: bookingReference,
            entityType: "booking",
            outcome: "success",
            reason:
              rawBooking.corporatePaymentBasis === "invoice-paid"
                ? "Corporate booking created as invoiced and paid in full by EFT."
                : "Corporate booking created with invoice / EFT payment outstanding.",
            request,
            sourceArea: "Corporate Bookings",
          });
        }

        const bookingId = (afterBooking as { id?: string } | null)?.id;
        const walletFields = new Set([
          "booking_status",
          "payment_status",
          "section",
          "show_id",
          "table_id",
        ]);

        if (
          bookingId &&
          diff.changedFields.some((field) => walletFields.has(field))
        ) {
          await notifyAppleWalletBooking(supabase, bookingId);
        }
      } catch {
        return Response.json(
          {
            ...payload,
            auditError:
              "Booking was saved, but the audit event could not be recorded.",
          },
          { status: 500 },
        );
      }
    } else {
      await tryRecordAuditEvent(supabase, actor.staffProfile, actor.user, {
        action,
        beforeValues: pickAuditFields(beforeBooking as Record<string, unknown>, [
          "booking_reference",
          "booking_status",
          "payment_status",
        ]),
        entityReference: bookingReference,
        entityType: "booking",
        outcome: "failed",
        reason:
          typeof payload?.error === "string"
            ? payload.error
            : "Booking save request failed.",
        request,
        sourceArea: "Bookings",
      });
    }
  }

  return Response.json(payload, { status: response.status });
}

async function persistBookingCancellation(request: Request) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.serviceClient || !auth.staffProfile || !auth.user) {
    return auth.error;
  }

  const roleRow = Array.isArray(auth.staffProfile.roles)
    ? auth.staffProfile.roles[0]
    : auth.staffProfile.roles;
  const role = getAdminRoleFromName(roleRow?.name);

  if (!role || !rolePermissions[role].includes("bookings:manage")) {
    return Response.json(
      { error: "Booking management access is required." },
      { status: 403 },
    );
  }

  const supabase = auth.serviceClient;

  try {
    const body = (await request.json()) as {
      booking?: DemoBooking;
    };
    const booking = body.booking;

    if (!booking?.reference || booking.status !== "cancelled") {
      return Response.json(
        { error: "A cancelled booking payload is required." },
        { status: 400 },
      );
    }

    const { data: beforeBooking, error: loadError } = await supabase
      .from("bookings")
      .select(bookingSelect)
      .eq("booking_reference", booking.reference)
      .maybeSingle();

    if (loadError) {
      throw loadError;
    }

    if (!beforeBooking?.id) {
      return Response.json(
        { error: "Booking could not be resolved for cancellation." },
        { status: 404 },
      );
    }

    if (beforeBooking.archived_at) {
      await tryRecordAuditEvent(supabase, auth.staffProfile, auth.user, {
        action: "booking.cancel",
        entityId: beforeBooking.id,
        entityReference: booking.reference,
        entityType: "booking",
        outcome: "blocked",
        reason: "Archived bookings must be restored before cancellation.",
        request,
        sourceArea: "Bookings",
      });

      return Response.json(
        {
          error: "Archived bookings must be restored before cancellation.",
        },
        { status: 409 },
      );
    }

    const latestCancellationEvent = booking.lifecycleHistory?.find(
      (event) => event.toStatus === "cancelled",
    );
    const requestId =
      request.headers.get("x-vercel-id") ??
      request.headers.get("x-request-id") ??
      crypto.randomUUID();
    const { data: cancellationResult, error: cancellationError } =
      await supabase.rpc("cancel_booking_atomic", {
        p_actor_auth_user_id: auth.user.id,
        p_actor_location_scope: auth.staffProfile.venue_scope ?? [],
        p_actor_name: auth.staffProfile.full_name ?? auth.user.email,
        p_actor_role: getActorRoleLabel(role),
        p_actor_staff_profile_id: auth.staffProfile.id,
        p_booking_reference: booking.reference,
        p_cancelled_at: booking.cancelledAt ?? new Date().toISOString(),
        p_lifecycle_note:
          latestCancellationEvent?.note ?? "Booking cancelled.",
        p_request_id: requestId,
        p_serialized_notes: serializeBookingNotes(booking),
        p_user_agent: request.headers.get("user-agent"),
      });

    if (cancellationError) {
      throw cancellationError;
    }

    const typedResult = cancellationResult as {
      idempotent?: boolean;
    } | null;
    const { data: updatedBooking, error: refreshError } = await supabase
      .from("bookings")
      .select(bookingSelect)
      .eq("id", beforeBooking.id)
      .maybeSingle();

    if (refreshError || !updatedBooking) {
      throw refreshError ?? new Error("Cancelled booking could not be refreshed.");
    }

    if (!typedResult?.idempotent) {
      await notifyAppleWalletBooking(supabase, beforeBooking.id);
    }

    return Response.json({
      idempotent: Boolean(typedResult?.idempotent),
      row: updatedBooking,
    });
  } catch (error) {
    console.error("[Zingara API] Failed to persist booking cancellation", error);

    return Response.json(
      { error: "Booking cancellation could not be saved." },
      { status: 500 },
    );
  }
}

async function persistBookingStateUpdate(request: Request, body: {
  booking?: DemoBooking;
  expectedUpdatedAt?: string;
  financialMutation?: boolean;
  previousBooking?: DemoBooking;
  twoSeaterOverrideReason?: string;
}) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.serviceClient || !auth.staffProfile || !auth.user) {
    return auth.error;
  }

  const roleRow = Array.isArray(auth.staffProfile.roles)
    ? auth.staffProfile.roles[0]
    : auth.staffProfile.roles;
  const role = getAdminRoleFromName(roleRow?.name);

  if (!role || !rolePermissions[role].includes("bookings:manage")) {
    return Response.json(
      { error: "Booking management access is required." },
      { status: 403 },
    );
  }

  const supabase = auth.serviceClient;

  try {
    const requestedBooking = body.booking;
    let lockState: BookingSaveLockState = "unchecked";
    const diagnoseConflict = (
      stage: BookingSaveConflictStage,
      currentVersion?: string,
      conflictingFields?: string[],
    ) => {
      warnBookingSaveConflict(request, {
        stage,
        lock: lockState,
        expectedVersion: body.expectedUpdatedAt,
        currentVersion,
        conflictingFields,
      });
    };

    if (
      !requestedBooking?.reference ||
      !body.previousBooking ||
      !body.expectedUpdatedAt
    ) {
      diagnoseConflict("missing-snapshot");
      return Response.json(
        {
          error:
            "The booking changed-state snapshot is required. Refresh the booking and try again.",
          code: "BOOKING_CHANGED",
        },
        { status: 400 },
      );
    }

    if (body.previousBooking.reference !== requestedBooking.reference) {
      return Response.json(
        { error: "The booking snapshot does not match this booking." },
        { status: 400 },
      );
    }

    if (body.previousBooking.updatedAt !== body.expectedUpdatedAt) {
      diagnoseConflict("snapshot-revision-mismatch", body.previousBooking.updatedAt);
      return Response.json(
        {
          code: "BOOKING_CHANGED",
          error: "The booking revision does not match the supplied snapshot.",
        },
        { status: 409 },
      );
    }

    const lockError = await ensureNoConflictingBookingLock(
      request,
      requestedBooking.reference,
      (state) => { lockState = state; },
    );

    if (lockError) {
      if (lockError.status === 409) diagnoseConflict("edit-lock");
      return lockError;
    }

    const { data: beforeBooking, error: beforeError } = await supabase
      .from("bookings")
      .select(bookingSelect)
      .eq("booking_reference", requestedBooking.reference)
      .maybeSingle();

    if (beforeError) {
      throw beforeError;
    }

    if (!beforeBooking) {
      return Response.json(
        { error: "Booking could not be resolved." },
        { status: 404 },
      );
    }

    const currentUpdatedAt = String(
      (beforeBooking as { updated_at?: string }).updated_at ?? "",
    );
    const currentMetadata =
      parseSerializedBookingNotes((beforeBooking as { notes?: unknown }).notes) ??
      createLegacyBookingMetadataSnapshot(
        beforeBooking as Record<string, unknown>,
        requestedBooking.reference,
      );
    const currentPaymentStatus = String(
      (beforeBooking as { payment_status?: string }).payment_status ??
        "pending_payment",
    );
    const currentBookingStatus = String(
      (beforeBooking as { booking_status?: string }).booking_status ??
        "confirmed",
    );
    const authoritativeBooking: DemoBooking = {
      ...currentMetadata,
      addonsTotal: Number((beforeBooking as { addons_total?: number }).addons_total ?? 0),
      amountPaid: Number((beforeBooking as { amount_paid?: number }).amount_paid ?? 0),
      balanceDue: Number(
        (beforeBooking as { balance_outstanding?: number }).balance_outstanding ?? 0,
      ),
      discountAmount: Number(
        (beforeBooking as { discount_amount?: number }).discount_amount ?? 0,
      ),
      partySize: Number((beforeBooking as { guest_count?: number }).guest_count ?? 0),
      paymentStatus:
        currentPaymentStatus === "fully_paid"
          ? "fully-paid"
          : currentPaymentStatus === "deposit_paid"
            ? "deposit-paid"
            : currentPaymentStatus === "comp_vip"
              ? "comp-vip"
              : currentPaymentStatus === "refunded"
                ? "refunded"
                : "pending-payment",
      serviceFeeAmount: Number(
        (beforeBooking as { service_fee?: number }).service_fee ?? 0,
      ),
      source: (beforeBooking as { booking_source?: DemoBooking["source"] })
        .booking_source,
      status:
        currentBookingStatus === "pending_payment"
          ? "pending-payment"
          : currentBookingStatus === "checked_in"
            ? "checked-in"
            : currentBookingStatus === "no_show"
              ? "no-show"
              : (currentBookingStatus as DemoBooking["status"]),
      subtotalPrice: Number(
        (beforeBooking as { subtotal_amount?: number }).subtotal_amount ?? 0,
      ),
      totalPrice: Number((beforeBooking as { total_amount?: number }).total_amount ?? 0),
      updatedAt: currentUpdatedAt,
    };
    const merge = mergeAdminBookingState({
      authoritative: authoritativeBooking,
      previous: body.previousBooking,
      requested: requestedBooking,
    });

    if (merge.financialFields.length > 0 && !body.financialMutation) {
      return Response.json(
        {
          code: "PAYMENT_WORKFLOW_REQUIRED",
          error:
            "Payment totals can only be changed through Payment Controls or Financial Reconciliation.",
        },
        { status: 409 },
      );
    }

    if (merge.conflictingFields.length > 0) {
      diagnoseConflict("field-conflict", currentUpdatedAt, merge.conflictingFields);
      return Response.json(
        {
          code: "BOOKING_CHANGED",
          error: "This booking changed while you had it open.",
          explanation:
            "Refresh the booking and review the latest information before saving again.",
        },
        { status: 409 },
      );
    }

    const booking = merge.mergedBooking;
    const changedFieldSet = new Set(merge.changedFields);
    const beforeStatus = (beforeBooking as { booking_status?: string })
      .booking_status;
    const beforePaymentStatus = (
      beforeBooking as { payment_status?: string }
    ).payment_status;

    if (
      (toSupabaseBookingStatus(booking.status) === "refunded" ||
        toSupabasePaymentStatus(booking.paymentStatus) === "refunded") &&
      beforeStatus !== "refunded" &&
      beforePaymentStatus !== "refunded"
    ) {
      return Response.json(
        {
          error:
            "Use Refund Booking so provider eligibility and refund history are verified.",
        },
        { status: 409 },
      );
    }

    if ((beforeBooking as { archived_at?: string | null }).archived_at) {
      const actor = await getAuditActor(request);

      await tryRecordAuditEvent(supabase, actor.staffProfile, actor.user, {
        action: "booking.edit",
        entityId: (beforeBooking as { id?: string }).id ?? null,
        entityReference: booking.reference,
        entityType: "booking",
        outcome: "blocked",
        reason: "Archived bookings must be restored before editing.",
        request,
        sourceArea: "Bookings",
      });

      return Response.json(
        { error: "Archived bookings must be restored before editing." },
        { status: 409 },
      );
    }

    const bookingId = (beforeBooking as { id: string }).id;
    const bookingSource = enforceCorporateBookingSource(
      booking.partySize,
      booking.source,
    );
    const classifiedBooking = { ...booking, source: bookingSource };
    const previousMetadata = parseSerializedBookingNotes(
      (beforeBooking as { notes?: unknown }).notes,
    );
    const customerChanged =
      JSON.stringify(previousMetadata?.customer ?? null) !==
      JSON.stringify(classifiedBooking.customer);

    const updatePayload: Record<string, unknown> = {
      notes: serializeBookingNotes(classifiedBooking),
      updated_at: new Date().toISOString(),
    };
    if (JSON.stringify(previousMetadata?.valueAllocation) !== JSON.stringify(classifiedBooking.valueAllocation)) {
      return Response.json({ code: "GUEST_REDUCTION_POLICY_REVIEW_REQUIRED",
        error: "Existing financial allocations cannot be changed through a general booking edit. Use the authorised reconciliation process." }, { status: 409 });
    }
    if (previousMetadata?.valueAllocation?.policyApplied && ["partySize", "serviceFeeAmount", "subtotalPrice", "discountAmount", "addonsTotal", "totalPrice", "amountPaid", "source"].some((field) => changedFieldSet.has(field))) {
      return Response.json({ code: "GUEST_REDUCTION_MANUAL_REVIEW", error: "The existing cancellation allocation requires authorised Accounts review before further financial or guest-count changes." }, { status: 409 });
    }

    if (changedFieldSet.has("addonsTotal")) {
      updatePayload.addons_total = booking.addonsTotal ?? 0;
    }
    if (changedFieldSet.has("source") || changedFieldSet.has("partySize")) {
      updatePayload.booking_source = bookingSource;
    }
    if (changedFieldSet.has("status")) {
      updatePayload.booking_status = toSupabaseBookingStatus(booking.status);
    }
    if (changedFieldSet.has("source") || changedFieldSet.has("operationalNotes")) {
      updatePayload.company_name =
        bookingSource === "corporate-direct"
          ? booking.operationalNotes?.match(/^Company: (.+)$/m)?.[1] ?? null
          : null;
    }
    if (changedFieldSet.has("operationalNotes")) {
      updatePayload.dietary_requirements =
        booking.operationalNotes?.match(/^Dietary: (.+)$/m)?.[1] ?? null;
    }
    if (changedFieldSet.has("discountAmount")) {
      updatePayload.discount_amount = booking.discountAmount ?? 0;
    }
    if (changedFieldSet.has("partySize")) {
      if (booking.partySize < Number((beforeBooking as { guest_count?: number }).guest_count)) {
        return Response.json({ code: "GUEST_REDUCTION_POLICY_REVIEW_REQUIRED",
          error: "Use Edit Guest Count to review the cancellation allocation before reducing guests." }, { status: 409 });
      }
      updatePayload.guest_count = booking.partySize;
    }
    if (changedFieldSet.has("serviceFeeAmount")) {
      updatePayload.service_fee = booking.serviceFeeAmount ?? 0;
    }
    if (changedFieldSet.has("subtotalPrice")) {
      updatePayload.subtotal_amount = booking.subtotalPrice ?? booking.totalPrice;
    }
    if (changedFieldSet.has("totalPrice")) {
      updatePayload.total_amount = booking.totalPrice;
    }
    if (body.financialMutation) {
      if (changedFieldSet.has("amountPaid")) {
        updatePayload.amount_paid = booking.amountPaid ?? 0;
      }
      if (changedFieldSet.has("balanceDue")) {
        updatePayload.balance_outstanding = booking.balanceDue ?? 0;
      }
      if (changedFieldSet.has("paymentStatus")) {
        updatePayload.payment_status = toSupabasePaymentStatus(
          booking.paymentStatus,
        );
      }
    }

    const twoSeaterOverrideReason = normalizeTwoSeaterOverrideReason(
      body.twoSeaterOverrideReason,
    );
    if (booking.partySize === 2 && twoSeaterOverrideReason) {
      if (!canOverrideTwoSeaterLimit(role)) {
        return Response.json(
          { error: "You are not authorised to override the two-guest booking limit." },
          { status: 403 },
        );
      }

      await authorizeTwoSeaterLimitOverride(supabase, {
        actorAuthUserId: auth.user.id,
        actorLocationScope: auth.staffProfile.venue_scope ?? [],
        actorName: auth.staffProfile.full_name ?? auth.user.email,
        actorRole: role,
        actorStaffProfileId: auth.staffProfile.id,
        bookingReference: booking.reference,
        reason: twoSeaterOverrideReason,
        request,
        showId: String((beforeBooking as { show_id?: string }).show_id ?? ""),
      });
    }

    const { data: updatedBooking, error: updateError } = await supabase
      .from("bookings")
      .update(updatePayload)
      .eq("id", bookingId)
      .eq("updated_at", currentUpdatedAt)
      .select(bookingSelect)
      .maybeSingle();

    if (updateError) {
      throw updateError;
    }

    if (!updatedBooking) {
      diagnoseConflict("write-version-miss", currentUpdatedAt);
      return Response.json(
        {
          code: "BOOKING_CHANGED",
          error: "This booking changed while you had it open.",
          explanation:
            "Refresh the booking and review the latest information before saving again.",
        },
        { status: 409 },
      );
    }

    if (customerChanged) {
      const customerId = (beforeBooking as { customer_id?: string | null })
        .customer_id;

      if (!customerId) {
        return Response.json(
          { error: "The booking has no linked customer to update." },
          { status: 409 },
        );
      }

      const customerName = splitCustomerName(classifiedBooking.customer.name);
      const { error: customerUpdateError } = await supabase
        .from("customers")
        .update({
          email: classifiedBooking.customer.email.trim() || null,
          first_name: customerName.firstName,
          mobile: classifiedBooking.customer.phone.trim() || null,
          surname: customerName.surname,
          updated_at: new Date().toISOString(),
        })
        .eq("id", customerId);

      if (customerUpdateError) {
        throw customerUpdateError;
      }
    }

    if (
      toSupabaseBookingStatus(booking.status) === "refunded" ||
      toSupabasePaymentStatus(booking.paymentStatus) === "refunded"
    ) {
      await releaseTableClaimsForBookings(supabase, [bookingId]);
    }

    for (const event of booking.lifecycleHistory ?? []) {
      const payload = toLifecyclePayload(event, bookingId);
      let existingEventQuery = supabase
        .from("booking_lifecycle_events")
        .select("id")
        .eq("booking_id", bookingId)
        .eq("note", payload.note)
        .eq("to_status", payload.to_status)
        .limit(1);

      existingEventQuery = payload.from_status
        ? existingEventQuery.eq("from_status", payload.from_status)
        : existingEventQuery.is("from_status", null);

      const { data: existingEvents, error: eventLoadError } =
        await existingEventQuery;

      if (eventLoadError) {
        throw eventLoadError;
      }

      if (!existingEvents?.length) {
        const { error: eventInsertError } = await supabase
          .from("booking_lifecycle_events")
          .insert(payload);

        if (eventInsertError) {
          throw eventInsertError;
        }
      }
    }

    const diff = diffAuditFields(
      beforeBooking as Record<string, unknown>,
      updatedBooking as Record<string, unknown>,
      bookingAuditFields,
    );

    await recordAuditEvent(supabase, auth.staffProfile, auth.user, {
      action: "booking.edit",
      afterValues: diff.afterValues,
      beforeValues: diff.beforeValues,
      changedFields: diff.changedFields,
      entityId: bookingId,
      entityReference: booking.reference,
      entityType: "booking",
      outcome: "success",
      request,
      sourceArea: "Bookings",
    });

    const walletFields = new Set([
      "booking_status",
      "payment_status",
      "section",
      "show_id",
      "table_id",
    ]);

    if (diff.changedFields.some((field) => walletFields.has(field))) {
      await notifyAppleWalletBooking(supabase, bookingId);
    }

    if (hasRestrictedDietaryAddons(classifiedBooking.addons) && ["confirmed", "checked_in"].includes(String(updatedBooking.booking_status))) {
      const wasConfirmed = ["confirmed", "checked_in"].includes(currentBookingStatus);
      const addonsChanged = JSON.stringify(previousMetadata?.addons ?? []) !== JSON.stringify(classifiedBooking.addons ?? []);
      if (!wasConfirmed || addonsChanged) {
        after(async () => {
          try {
            await notifyConfirmedDietaryOrderByBookingId(supabase, {
              bookingId,
              confirmationKey: wasConfirmed ? String(updatedBooking.updated_at) : "booking-confirmed",
              existingAddons: wasConfirmed ? previousMetadata?.addons : undefined,
            });
          } catch (notificationError) {
            console.error("[Zingara Dietary] Confirmed amendment notification failed", notificationError);
          }
        });
      }
    }

    return Response.json({ row: updatedBooking });
  } catch (error) {
    const message =
      typeof error === "object" && error && "message" in error
        ? String((error as { message?: unknown }).message ?? "")
        : "";

    if (message.includes("TWO_SEATER_BOOKING_LIMIT_REACHED")) {
      return Response.json(
        {
          code: "TWO_SEATER_BOOKING_LIMIT_REACHED",
          canOverride: canOverrideTwoSeaterLimit(role),
          error:
            "This performance has reached its limit for two-guest table requests. Keep the current guest count or choose another available performance.",
        },
        { status: 409 },
      );
    }

    console.error("[Zingara API] Failed to persist booking state update", error);

    return Response.json(
      { error: "Booking update could not be saved." },
      { status: 500 },
    );
  }
}

async function persistBookingMetadataUpdate(
  request: Request,
  body: {
    attendingGuestName?: string | null;
    addons?: DemoBooking["addons"];
    bookingId?: string;
    bookingReference?: string;
    expectedUpdatedAt?: string;
    operationalNotes?: string;
  },
) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.serviceClient || !auth.staffProfile || !auth.user) {
    return auth.error;
  }

  const roleRow = Array.isArray(auth.staffProfile.roles)
    ? auth.staffProfile.roles[0]
    : auth.staffProfile.roles;
  const role = getAdminRoleFromName(roleRow?.name);

  if (!role || !rolePermissions[role].includes("bookings:manage")) {
    return Response.json(
      { error: "Booking management access is required." },
      { status: 403 },
    );
  }

  const bookingId = body.bookingId?.trim();
  const requestedBookingReference = body.bookingReference?.trim();
  const operationalNotes = body.operationalNotes;

  if (
    (!bookingId && !requestedBookingReference) ||
    typeof operationalNotes !== "string"
  ) {
    return Response.json(
      { error: "Booking notes and an authoritative booking identity are required." },
      { status: 400 },
    );
  }

  let beforeQuery = auth.serviceClient
    .from("bookings")
    .select(bookingSelect);
  beforeQuery = bookingId
    ? beforeQuery.eq("id", bookingId)
    : beforeQuery.eq("booking_reference", requestedBookingReference as string);
  const { data: beforeBooking, error: beforeError } =
    await beforeQuery.maybeSingle();

  if (beforeError) throw beforeError;

  if (!beforeBooking) {
    return Response.json(
      { error: "Booking could not be resolved." },
      { status: 404 },
    );
  }

  const bookingReference = String(
    (beforeBooking as { booking_reference?: unknown }).booking_reference ?? "",
  ).trim();

  if (!bookingReference) {
    return Response.json(
      { error: "The authoritative booking reference is missing." },
      { status: 409 },
    );
  }

  if (
    requestedBookingReference &&
    requestedBookingReference !== bookingReference
  ) {
    return Response.json(
      { error: "The booking identity changed. Reload Booking Details before saving." },
      { status: 409 },
    );
  }

  if ((beforeBooking as { archived_at?: string | null }).archived_at) {
    return Response.json(
      { error: "Archived bookings must be restored before editing." },
      { status: 409 },
    );
  }

  const { data: show, error: showError } = await auth.serviceClient
    .from("shows")
    .select("date,time,venue")
    .eq("id", (beforeBooking as { show_id: string }).show_id)
    .maybeSingle();

  if (showError) throw showError;

  const location = normalizeShowLocation(show?.venue);
  const venueScope = normalizeStaffVenueScope(auth.staffProfile.venue_scope ?? []);

  if (!location || (!venueScope.includes("all") && !venueScope.includes(location))) {
    return Response.json(
      { error: "This performance is outside your assigned location." },
      { status: 403 },
    );
  }

  const previousUpdatedAt = (beforeBooking as { updated_at?: string }).updated_at;

  if (!body.expectedUpdatedAt || previousUpdatedAt !== body.expectedUpdatedAt) {
    return Response.json(
      {
        error:
          "This booking changed while you were editing. Your draft is preserved; reload the booking and review before saving.",
      },
      { status: 409 },
    );
  }

  const previousMetadata = parseSerializedBookingNotes(
    (beforeBooking as { notes?: unknown }).notes,
  );
  let attendingGuestName: string | undefined;
  try {
    attendingGuestName = body.attendingGuestName === undefined
      ? previousMetadata?.attendingGuestName
      : normalizeAttendingGuestName(body.attendingGuestName);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Invalid attending guest name." }, { status: 400 });
  }
  const attendingGuestChanged = attendingGuestName !== previousMetadata?.attendingGuestName;
  const previousOperationalNotes = previousMetadata
    ? previousMetadata.operationalNotes ?? ""
    : String((beforeBooking as { notes?: unknown }).notes ?? "");

  const requestedAddons = body.addons ?? previousMetadata?.addons ?? [];

  if (!Array.isArray(requestedAddons)) {
    return Response.json(
      { error: "Booking add-ons must be supplied as a list." },
      { status: 400 },
    );
  }

  let addons: NonNullable<DemoBooking["addons"]>;

  try {
    const normalizedAddons = normalizeInternalBookingAddons(requestedAddons, {
      allowCorporateBarTab:
        (beforeBooking as { booking_origin?: string }).booking_origin === "corporate" ||
        (beforeBooking as { booking_source?: string }).booking_source === "corporate-direct",
      allowCorporateBarTabPricing:
        (beforeBooking as { booking_origin?: string }).booking_origin === "corporate" ||
        (beforeBooking as { booking_source?: string }).booking_source === "corporate-direct",
      allowCustomPricing: canAmendBookingFinancials(auth.staffProfile, rolePermissions[role]),
      existingAddons: previousMetadata?.addons ?? [],
      location,
    });
    addons = enforceDietaryAddonOrdering({
      date: String(show?.date ?? ""),
      existingAddons: previousMetadata?.addons ?? [],
      requestedAddons: normalizedAddons,
      time: String(show?.time ?? ""),
    }).addons;
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Booking add-ons are invalid." },
      { status: 400 },
    );
  }

  const previousAddons = previousMetadata?.addons ?? [];
  const previousAddonsTotal = Number(
    (beforeBooking as { addons_total?: number }).addons_total ?? 0,
  );
  const nextAddonsTotal = getBookingAddonTotal(addons);
  const addonsChanged = JSON.stringify(previousAddons) !== JSON.stringify(addons);
  const financials = calculateBookingAddonFinancialUpdate({
    amountPaid: Number((beforeBooking as { amount_paid?: number }).amount_paid ?? 0),
    currentServiceFee: Number((beforeBooking as { service_fee?: number }).service_fee ?? 0),
    currentTotalAmount: Number((beforeBooking as { total_amount?: number }).total_amount ?? 0),
    newAddonsTotal: nextAddonsTotal,
    oldAddonsTotal: previousAddonsTotal,
    partySize: Number((beforeBooking as { guest_count?: number }).guest_count ?? 0),
    subtotalAmount: Number((beforeBooking as { subtotal_amount?: number }).subtotal_amount ?? 0),
  });
  const financialChanged = nextAddonsTotal !== previousAddonsTotal;

  if (financialChanged && (hasBookingOperationalAuthority(auth.staffProfile) || rolePermissions[role].includes("bookings:reconcile"))) {
    const current = beforeBooking as Record<string, unknown>;
    const basis = await loadGuestReductionBasis(auth.serviceClient, String(current.id), auth.staffProfile);
    const components = getOperationalAddonAgreement({
      basis, addonDelta: nextAddonsTotal - previousAddonsTotal,
      barTabDelta: getBookingBarAddonTotal(addons) - getBookingBarAddonTotal(previousAddons),
      gratuityDelta: financials.serviceFee - Number(current.service_fee ?? 0),
      complimentary: current.payment_status === "comp_vip" && Number(current.total_amount) === 0 && Number(current.amount_paid) === 0,
      amountPaid: Number(current.amount_paid ?? 0), discountAmount: Number(current.discount_amount ?? 0),
    });
    const retainedTotal = components ? Math.round(operationalFinancialFields.reduce(
      (sum, key) => sum + components[key] * (key === "discountAmount" ? -1 : 1), 0) * 100) / 100 : Number(current.total_amount);
    const { data, error } = await auth.serviceClient.rpc("reconcile_booking_financials_and_links_atomic", {
      p_booking_reference: bookingReference, p_expected_updated_at: previousUpdatedAt,
      p_total_amount: retainedTotal, p_amount_paid: Number(current.amount_paid ?? 0),
      p_reason: "Authorised Box Office add-on adjustment. Existing receipts preserved.",
      p_actor_staff_profile_id: auth.staffProfile.id, p_actor_auth_user_id: auth.user.id,
      p_request_id: request.headers.get("x-request-id") ?? crypto.randomUUID(), p_user_agent: request.headers.get("user-agent"),
      p_operational_components: { ...components, _preserveFinancials: !components,
        _bookingMetadata: { addons, operationalNotes, attendingGuestName: attendingGuestName ?? null,
          dietaryRequirements: getDietaryRequirementsProjection(operationalNotes) } },
    });
    if (error) {
      await recordBookingAmendmentFailure({ ...auth, serviceClient: auth.serviceClient }, request, bookingReference, "update-addons", error);
      throw error;
    }
    const result = data as { updated_at: string; total_amount: number; balance_outstanding: number;
      service_fee?: number; subtotal_amount?: number; addons_total?: number; payment_links_revoked?: number; financials_preserved?: boolean };
    if (addonsChanged && ["confirmed", "checked_in"].includes(String(current.booking_status))) {
      after(async () => {
        try { await notifyConfirmedDietaryOrderByBookingId(auth.serviceClient!, {
          bookingId: String(current.id), confirmationKey: result.updated_at, existingAddons: previousAddons,
        }); } catch (error) { console.error("[Zingara Dietary] Confirmed order notification failed", error); }
      });
    }
    return Response.json({ addons, attendingGuestName: attendingGuestName ?? null, operationalNotes,
      addonsTotal: result.addons_total ?? nextAddonsTotal, balanceDue: result.balance_outstanding,
      totalPrice: result.total_amount, serviceFeeAmount: result.service_fee ?? components?.gratuityAmount ?? Number(current.service_fee),
      subtotalPrice: result.subtotal_amount ?? result.total_amount - Number(components?.gratuityAmount ?? current.service_fee),
      financialChanged: !result.financials_preserved, financialsPreserved: Boolean(result.financials_preserved),
      paymentLinksInvalidated: result.payment_links_revoked ?? 0, updatedAt: result.updated_at });
  }

  if (
    (beforeBooking as { payment_status?: string }).payment_status === "comp_vip" &&
    hasPricedBookingAddons(addons)
  ) {
    return Response.json(
      { error: "Priced add-ons cannot be added to a complimentary booking without separate financial approval." },
      { status: 409 },
    );
  }

  if (financials.createsCredit) {
    return Response.json(
      {
        error:
          "Removing these add-ons would create a credit or refund condition. Use Booking Financial Reconciliation before changing the add-ons.",
      },
      { status: 409 },
    );
  }

  if (
    !attendingGuestChanged &&
    previousOperationalNotes === operationalNotes &&
    JSON.stringify(previousAddons) === JSON.stringify(addons)
  ) {
    return Response.json({
      attendingGuestName: attendingGuestName ?? null,
      addons,
      addonsTotal: previousAddonsTotal,
      balanceDue: Number((beforeBooking as { balance_outstanding?: number }).balance_outstanding ?? 0),
      financialChanged: false,
      operationalNotes,
      paymentLinksInvalidated: 0,
      serviceFeeAmount: Number((beforeBooking as { service_fee?: number }).service_fee ?? 0),
      subtotalPrice: Number((beforeBooking as { subtotal_amount?: number }).subtotal_amount ?? 0),
      totalPrice: Number((beforeBooking as { total_amount?: number }).total_amount ?? 0),
      updatedAt: previousUpdatedAt,
    });
  }

  const nextUpdatedAt = new Date().toISOString();
  const nextPaymentStatus = financialChanged
    ? financials.balanceOutstanding === 0
      ? "fully_paid"
      : financials.amountPaid > 0
        ? "deposit_paid"
        : "pending_payment"
    : (beforeBooking as { payment_status?: string }).payment_status;
  const metadataBase =
    previousMetadata ??
    createLegacyBookingMetadataSnapshot(
      beforeBooking as Record<string, unknown>,
      bookingReference,
    );
  const nextNotes = serializeBookingNotes({
    ...metadataBase,
    attendingGuestName,
    addons,
    addonsTotal: nextAddonsTotal,
    amountPaid: financials.amountPaid,
    balanceDue: financials.balanceOutstanding,
    operationalNotes,
    paymentStatus:
      nextPaymentStatus === "fully_paid"
        ? "fully-paid"
        : nextPaymentStatus === "deposit_paid"
          ? "deposit-paid"
          : nextPaymentStatus === "pending_payment"
            ? "pending-payment"
            : metadataBase.paymentStatus,
    reference: bookingReference,
    serviceFeeAmount: financials.serviceFee,
    subtotalPrice: financials.subtotalAmount,
    totalPrice: financials.totalAmount,
    updatedAt: nextUpdatedAt,
  });
  let revokedPaymentLinkIds: string[] = [];

  if (financialChanged) {
    const { data: activeLinks, error: activeLinksError } = await auth.serviceClient
      .from("booking_payment_links")
      .select("id")
      .eq("booking_id", (beforeBooking as { id: string }).id)
      .eq("status", "active");

    if (activeLinksError) throw activeLinksError;
    revokedPaymentLinkIds = (activeLinks ?? []).map((link) => link.id);
  }
  const { data: updatedBooking, error: updateError } = await auth.serviceClient
    .from("bookings")
    .update({
      addons_total: nextAddonsTotal,
      balance_outstanding: financials.balanceOutstanding,
      dietary_requirements: getDietaryRequirementsProjection(operationalNotes),
      notes: nextNotes,
      payment_status: nextPaymentStatus,
      service_fee: financials.serviceFee,
      subtotal_amount: financials.subtotalAmount,
      total_amount: financials.totalAmount,
      updated_at: nextUpdatedAt,
    })
    .eq("id", (beforeBooking as { id: string }).id)
    .eq("updated_at", previousUpdatedAt)
    .select("id,updated_at")
    .maybeSingle();

  if (updateError) throw updateError;

  if (!updatedBooking) {
    return Response.json(
      {
        error:
          "This booking changed while you were editing. Your draft is preserved; reload the booking and review before saving.",
      },
      { status: 409 },
    );
  }

  if (revokedPaymentLinkIds.length > 0) {
    const { error: revokeError } = await auth.serviceClient
      .from("booking_payment_links")
      .update({ revoked_at: nextUpdatedAt, status: "revoked" })
      .in("id", revokedPaymentLinkIds);

    if (revokeError) {
      await auth.serviceClient
        .from("bookings")
        .update({
          addons_total: previousAddonsTotal,
          balance_outstanding: (beforeBooking as { balance_outstanding?: number }).balance_outstanding ?? 0,
          dietary_requirements: (beforeBooking as { dietary_requirements?: string | null }).dietary_requirements ?? null,
          notes: (beforeBooking as { notes?: string | null }).notes ?? null,
          payment_status: (beforeBooking as { payment_status?: string }).payment_status,
          service_fee: (beforeBooking as { service_fee?: number }).service_fee ?? 0,
          subtotal_amount: (beforeBooking as { subtotal_amount?: number }).subtotal_amount ?? 0,
          total_amount: (beforeBooking as { total_amount?: number }).total_amount ?? 0,
          updated_at: previousUpdatedAt,
        })
        .eq("id", (beforeBooking as { id: string }).id)
        .eq("updated_at", nextUpdatedAt);
      throw revokeError;
    }
  }

  try {
    await recordAuditEvent(auth.serviceClient, auth.staffProfile, auth.user, {
      action: addonsChanged ? "booking.addons-updated" : "booking.metadata-edit",
      afterValues: {
        attendingGuestName: attendingGuestName ?? null,
        addons: toAuditJsonValue(addons),
        addonsTotal: nextAddonsTotal,
        operationalNotes,
        outstanding: financials.balanceOutstanding,
        paid: financials.amountPaid,
        paymentLinksInvalidated: revokedPaymentLinkIds.length,
        paymentStatus: nextPaymentStatus ?? null,
        serviceFee: financials.serviceFee,
        total: financials.totalAmount,
      },
      beforeValues: {
        attendingGuestName: previousMetadata?.attendingGuestName ?? null,
        addons: toAuditJsonValue(previousAddons),
        addonsTotal: previousAddonsTotal,
        operationalNotes: previousOperationalNotes,
        outstanding: Number((beforeBooking as { balance_outstanding?: number }).balance_outstanding ?? 0),
        paid: Number((beforeBooking as { amount_paid?: number }).amount_paid ?? 0),
        paymentLinksInvalidated: 0,
        paymentStatus:
          (beforeBooking as { payment_status?: string }).payment_status ?? null,
        serviceFee: Number((beforeBooking as { service_fee?: number }).service_fee ?? 0),
        total: Number((beforeBooking as { total_amount?: number }).total_amount ?? 0),
      },
      changedFields: [
        ...(attendingGuestChanged ? ["attendingGuestName"] : []),
        ...(previousOperationalNotes === operationalNotes ? [] : ["operationalNotes"]),
        ...(addonsChanged ? ["addons"] : []),
        ...(financialChanged
          ? [
              "addonsTotal",
              "serviceFee",
              "total",
              "outstanding",
              "paymentStatus",
              "paymentLinksInvalidated",
            ]
          : []),
      ],
      entityId: (beforeBooking as { id: string }).id,
      entityLocation: location,
      entityReference: bookingReference,
      entityType: "booking",
      outcome: "success",
      request,
      sourceArea: "Bookings",
    });
  } catch (auditError) {
    const { error: rollbackError } = await auth.serviceClient
      .from("bookings")
      .update({
        addons_total: previousAddonsTotal,
        balance_outstanding: (beforeBooking as { balance_outstanding?: number }).balance_outstanding ?? 0,
        dietary_requirements: (
          beforeBooking as { dietary_requirements?: string | null }
        ).dietary_requirements ?? null,
        notes: (beforeBooking as { notes?: string | null }).notes ?? null,
        payment_status: (beforeBooking as { payment_status?: string }).payment_status,
        service_fee: (beforeBooking as { service_fee?: number }).service_fee ?? 0,
        subtotal_amount: (beforeBooking as { subtotal_amount?: number }).subtotal_amount ?? 0,
        total_amount: (beforeBooking as { total_amount?: number }).total_amount ?? 0,
        updated_at: previousUpdatedAt,
      })
      .eq("id", (beforeBooking as { id: string }).id)
      .eq("updated_at", nextUpdatedAt);

    if (rollbackError) {
      console.error(
        "[Zingara API] Booking metadata audit rollback failed",
        rollbackError,
      );
    }

    if (revokedPaymentLinkIds.length > 0) {
      await auth.serviceClient
        .from("booking_payment_links")
        .update({ revoked_at: null, status: "active" })
        .in("id", revokedPaymentLinkIds);
    }

    throw auditError;
  }

  if (
    addonsChanged &&
    ["confirmed", "checked_in"].includes(
      String((beforeBooking as { booking_status?: string }).booking_status ?? ""),
    )
  ) {
    after(async () => {
      try {
        await notifyConfirmedDietaryOrderByBookingId(auth.serviceClient!, {
          bookingId: (beforeBooking as { id: string }).id,
          confirmationKey: nextUpdatedAt,
          existingAddons: previousAddons,
        });
      } catch (notificationError) {
        console.error(
          "[Zingara Dietary] Confirmed order notification failed",
          notificationError,
        );
      }
    });
  }

  return Response.json({
    attendingGuestName: attendingGuestName ?? null,
    addons,
    addonsTotal: nextAddonsTotal,
    balanceDue: financials.balanceOutstanding,
    financialChanged,
    operationalNotes,
    paymentLinksInvalidated: revokedPaymentLinkIds.length,
    serviceFeeAmount: financials.serviceFee,
    subtotalPrice: financials.subtotalAmount,
    totalPrice: financials.totalAmount,
    updatedAt: (updatedBooking as { updated_at: string }).updated_at,
  });
}

async function setBookingArchiveState(
  request: Request,
  options: {
    archive: boolean;
    reason?: string;
    references: string[];
  },
) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.serviceClient || !auth.staffProfile || !auth.user) {
    return auth.error;
  }

  const role = Array.isArray(auth.staffProfile.roles)
    ? auth.staffProfile.roles[0]
    : auth.staffProfile.roles;

  if (role?.name?.trim().toLowerCase() !== "super admin") {
    await tryRecordAuditEvent(auth.serviceClient, auth.staffProfile, auth.user, {
      action: options.archive ? "booking.archive" : "booking.restore",
      entityReference: options.references[0] ?? "unknown-booking",
      entityType: "booking",
      outcome: "blocked",
      reason: "Super Admin access is required.",
      request,
      sourceArea: "Bookings",
    });

    return Response.json(
      { error: "Super Admin access is required." },
      { status: 403 },
    );
  }

  const references = [...new Set(options.references.map((reference) => reference.trim()).filter(Boolean))];

  if (references.length === 0) {
    return Response.json(
      { error: "At least one booking reference is required." },
      { status: 400 },
    );
  }

  const { data: beforeRows, error: loadError } = await auth.serviceClient
    .from("bookings")
    .select(bookingSelect)
    .in("booking_reference", references);

  if (loadError) {
    throw loadError;
  }

  const rowsToChange = (beforeRows ?? []).filter((row) =>
    options.archive ? !row.archived_at : Boolean(row.archived_at),
  );

  if (rowsToChange.length === 0) {
    return Response.json({
      archived: 0,
      restored: 0,
      skipped: references.length,
    });
  }

  const updatePayload = options.archive
    ? {
        archive_reason: options.reason?.trim() || "Archived by Super Admin.",
        archived_at: new Date().toISOString(),
        archived_by: auth.user.id,
        updated_at: new Date().toISOString(),
      }
    : {
        archive_reason: null,
        archived_at: null,
        archived_by: null,
        updated_at: new Date().toISOString(),
      };

  const { data: afterRows, error: updateError } = await auth.serviceClient
    .from("bookings")
    .update(updatePayload)
    .in(
      "booking_reference",
      rowsToChange.map((row) => row.booking_reference),
    )
    .select(bookingSelect);

  if (updateError) {
    throw updateError;
  }

  if (options.archive) {
    await releaseTableClaimsForBookings(
      auth.serviceClient,
      rowsToChange.map((row) => row.id),
    );
  }

  try {
    const afterRowsByReference = new Map(
      (afterRows ?? []).map((row) => [row.booking_reference, row]),
    );

    for (const beforeRow of rowsToChange) {
      const afterRow = afterRowsByReference.get(beforeRow.booking_reference);
      const diff = diffAuditFields(
        beforeRow as Record<string, unknown>,
        afterRow as Record<string, unknown>,
        bookingAuditFields,
      );

      await recordAuditEvent(auth.serviceClient, auth.staffProfile, auth.user, {
        action: options.archive ? "booking.archive" : "booking.restore",
        afterValues: diff.afterValues,
        beforeValues: diff.beforeValues,
        changedFields: diff.changedFields,
        entityId: beforeRow.id,
        entityReference: beforeRow.booking_reference,
        entityType: "booking",
        outcome: "success",
        reason: options.reason ?? (options.archive ? "Booking archived." : "Booking restored."),
        request,
        sourceArea: "Bookings",
      });
    }
  } catch (auditError) {
    if (options.archive) {
      await auth.serviceClient
        .from("bookings")
        .update({
          archive_reason: null,
          archived_at: null,
          archived_by: null,
          updated_at: new Date().toISOString(),
        })
        .in(
          "booking_reference",
          rowsToChange.map((row) => row.booking_reference),
        );
    } else {
      for (const beforeRow of rowsToChange) {
        await auth.serviceClient
          .from("bookings")
          .update({
            archive_reason: beforeRow.archive_reason,
            archived_at: beforeRow.archived_at,
            archived_by: beforeRow.archived_by,
            updated_at: new Date().toISOString(),
          })
          .eq("booking_reference", beforeRow.booking_reference);
      }
    }

    console.error("[Zingara API] Booking archive audit failed", auditError);

    return Response.json(
      {
        auditError: "Booking archive audit could not be recorded.",
      },
      { status: 500 },
    );
  }

  return Response.json({
    archived: options.archive ? rowsToChange.length : 0,
    restored: options.archive ? 0 : rowsToChange.length,
    skipped: references.length - rowsToChange.length,
  });
}

export async function POST(request: Request) {
  return runBookingTransaction(request);
}

export async function PATCH(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    attendingGuestName?: string | null;
    action?: string;
    addons?: DemoBooking["addons"];
    booking?: DemoBooking;
    bookingId?: string;
    bookingReference?: string;
    destinationShowId?: string;
    expectedShowId?: string;
    expectedTableId?: string | null;
    expectedTableIds?: string[];
    expectedUpdatedAt?: string;
    expectedZone?: string;
    operationalNotes?: string;
    targetTableId?: string;
    targetTableIds?: string[];
    targetZone?: string;
    twoSeaterOverrideReason?: string;
    validateOnly?: boolean;
    zoneEntitlements?: CorporateZoneEntitlement[];
  };
  let patchLockState: BookingSaveLockState = "unchecked";
  const lockError = await ensureNoConflictingBookingLock(
    request,
    body.booking?.reference ?? body.bookingReference,
    (state) => { patchLockState = state; },
  );

  if (lockError) {
    if (lockError.status === 409) {
      warnBookingSaveConflict(request, { stage: "edit-lock", lock: patchLockState });
    }
    return lockError;
  }

  if (body.action === "assign-table") {
    try {
      return await persistBookingTableAssignment(request, body.booking);
    } catch (error) {
      console.error("[Zingara API] Failed to assign booking table", error);
      const mapped = mapBookingAmendmentError(error);
      if (mapped) return Response.json({ error: mapped.message, code: mapped.code }, { status: mapped.status });

      return Response.json(
        { error: "The booking table assignment could not be saved." },
        { status: 500 },
      );
    }
  }

  if (body.action === "map-physical-table") {
    try {
      return await persistPhysicalTableMapping(
        request,
        body.bookingReference,
        body.targetTableId,
      );
    } catch (error) {
      const message =
        typeof error === "object" && error && "message" in error
          ? String((error as { message?: unknown }).message ?? "")
          : "";

      if (message.includes("ZONE_CAPACITY_EXCEEDED")) {
        return Response.json(
          {
            error:
              "The target seating zone no longer has sufficient capacity. Refresh and choose another table.",
          },
          { status: 409 },
        );
      }
      if (message.includes("SEATING_ZONE_DISABLED")) {
        return Response.json(
          { error: "That seating zone is disabled for new booking entitlements. Choose an enabled zone in Venue Configuration." },
          { status: 409 },
        );
      }

      const occupancyConflict = getTableOccupancyConflict(message);

      if (occupancyConflict) {
        return Response.json({ error: occupancyConflict }, { status: 409 });
      }

      if (
        message.includes("BOOKING_TABLE_ASSIGNMENT_CHANGED") ||
        message.includes("LEGACY_TABLE_ASSIGNMENT_REQUIRED") ||
        message.includes("SOURCE_TABLE_ASSIGNMENT_REQUIRED") ||
        message.includes("SOURCE_TABLE_NOT_REALLOCATABLE") ||
        message.includes("TABLE_ZONE_NOT_SUPPORTED") ||
        message.includes("PHYSICAL_TABLE_NOT_AVAILABLE") ||
        message.includes("TABLE_NOT_AVAILABLE") ||
        message.includes("TABLE_ASSIGNMENT_INTEGRITY_VIOLATION")
      ) {
        return Response.json(
          {
            error:
              "The booking or operational table changed before the mapping could be saved. Refresh and retry.",
          },
          { status: 409 },
        );
      }

      console.error("[Zingara API] Failed to map physical booking table", error);

      return Response.json(
        { error: "The operational table mapping could not be saved." },
        { status: 500 },
      );
    }
  }

  if (body.action === "reallocate-zone-tables") {
    try {
      return await persistBookingZoneTableSet(request, body);
    } catch (error) {
      const message =
        typeof error === "object" && error && "message" in error
          ? String((error as { message?: unknown }).message ?? "")
          : "";

      if (/FLOOR_PLAN_STALE/i.test(message)) {
        return Response.json(
          {
            error:
              "The booking or table plan changed. Refresh and review the full assignment before retrying.",
          },
          { status: 409 },
        );
      }
      if (/TABLE_ALREADY_CLAIMED|TABLE_NOT_AVAILABLE/i.test(message)) {
        return Response.json(
          { error: "One or more selected tables are no longer available." },
          { status: 409 },
        );
      }
      if (/COMBINED_TABLE_CAPACITY_INSUFFICIENT|TABLE_OCCUPANCY_OUT_OF_RANGE/i.test(message)) {
        return Response.json(
          { error: "The selected tables do not safely accommodate this booking." },
          { status: 409 },
        );
      }
      if (/ZONE_CAPACITY_EXCEEDED/i.test(message)) {
        return Response.json(
          { error: "The target seating zone no longer has sufficient operational capacity." },
          { status: 409 },
        );
      }
      if (
        /CROSS_SHOW|CROSS_ZONE|MERGED_|TABLE_CAPACITY_REQUIRED|TABLE_NOT_ASSIGNABLE|TABLE_ASSIGNMENT_SET_INVALID|SUPPORTED_TARGET_ZONE_REQUIRED|MULTI_ZONE_BOOKING_WORKFLOW_REQUIRED|SEATING_ZONE_DISABLED/i.test(
          message,
        )
      ) {
        return Response.json(
          { error: "The selected operational table set is not valid for this booking." },
          { status: 409 },
        );
      }
      if (/BOOKING_NOT_FOUND|ACTIVE_BOOKING_REQUIRED/i.test(message)) {
        return Response.json(
          { error: "The booking state changed. Refresh before retrying." },
          { status: 409 },
        );
      }
      if (/FLOOR_MANAGEMENT_PERMISSION_REQUIRED|SHOW_OUTSIDE_STAFF_SCOPE/i.test(message)) {
        return Response.json(
          { error: "Booking and table management access is required." },
          { status: 403 },
        );
      }

      console.error("[Zingara API] Operational table-set transfer failed", error);
      return Response.json(
        { error: "The seating transfer could not be completed." },
        { status: 500 },
      );
    }
  }

  if (body.action === "transfer-corporate-zone") {
    try {
      return await persistCorporateZoneTransfer(request, body);
    } catch (error) {
      const message =
        typeof error === "object" && error && "message" in error
          ? String((error as { message?: unknown }).message ?? "")
          : "";

      if (message.includes("ZONE_CAPACITY_EXCEEDED")) {
        return Response.json(
          { error: "The target seating zone no longer has sufficient capacity." },
          { status: 409 },
        );
      }
      if (
        message.includes("CORPORATE_ZONE_TRANSFER_STALE") ||
        message.includes("CORPORATE_BOOKING_REQUIRED") ||
        message.includes("ACTIVE_CORPORATE_BOOKING_REQUIRED")
      ) {
        return Response.json(
          { error: "The Corporate booking changed before the zone move could be saved. Refresh and retry." },
          { status: 409 },
        );
      }

      console.error("[Zingara API] Corporate zone transfer failed", error);
      return Response.json(
        { error: "The Corporate seating zone could not be changed." },
        { status: 500 },
      );
    }
  }

  if (body.action === "update-corporate-zone-entitlements") {
    try {
      return await persistCorporateZoneEntitlementUpdate(request, body);
    } catch (error) {
      const message =
        typeof error === "object" && error && "message" in error
          ? String((error as { message?: unknown }).message ?? "")
          : "";
      const capacity = message.match(/ZONE_CAPACITY_EXCEEDED\|([^|]+)\|/);
      if (capacity) {
        const targetTitle = getBookingSectionForTableZone(capacity[1]) ?? "The selected zone";
        return Response.json(
          { error: `${targetTitle} does not currently have enough operational capacity for this allocation. Reduce the allocation or add operational capacity from Floor.` },
          { status: 409 },
        );
      }
      if (message.includes("SEATING_ZONE_DISABLED")) {
        return Response.json(
          { error: "That seating zone is disabled for new booking entitlements. Choose an enabled zone in Venue Configuration." },
          { status: 409 },
        );
      }
      if (message.includes("CORPORATE_ZONE_TABLE_CONFLICT")) {
        return Response.json(
          { error: "Existing table assignments are not compatible with this new seating split. Release or update the affected table assignment before changing the zone allocation." },
          { status: 409 },
        );
      }
      if (
        message.includes("CORPORATE_ZONE_ENTITLEMENTS_STALE") ||
        message.includes("CORPORATE_ZONE_PRIMARY_TABLE_INVALID")
      ) {
        return Response.json(
          { error: "The Corporate booking or its table assignments changed. Refresh Booking Details and review the allocation before saving." },
          { status: 409 },
        );
      }
      if (message.includes("CORPORATE_ZONE_ENTITLEMENTS_INVALID")) {
        return Response.json(
          { error: "Allocate every booking guest once across valid, distinct seating zones." },
          { status: 400 },
        );
      }
      if (message.includes("BOOKING_MANAGEMENT_PERMISSION_REQUIRED")) {
        return Response.json(
          { error: "Booking management access is required." },
          { status: 403 },
        );
      }

      console.error("[Zingara API] Corporate zone entitlement update failed", error);
      return Response.json(
        { error: "The Corporate seating allocation could not be saved." },
        { status: 500 },
      );
    }
  }

  if (body.action === "transfer-show") {
    try {
      return await persistBookingShowTransfer(request, body);
    } catch (error) {
      console.error("[Zingara API] Failed to transfer booking show", error);
      const mapped = mapBookingAmendmentError(error);
      if (mapped) return Response.json({ error: mapped.message, code: mapped.code }, { status: mapped.status });

      return Response.json(
        { error: "The booking could not be moved to the selected show." },
        { status: 500 },
      );
    }
  }

  if (body.action === "cancel") {
    return persistBookingCancellation(
      new Request(request.url, {
        body: JSON.stringify(body),
        headers: request.headers,
        method: request.method,
      }),
    );
  }

  if (body.action === "update-state") {
    return persistBookingStateUpdate(request, body);
  }

  if (body.action === "update-metadata") {
    try {
      return await persistBookingMetadataUpdate(request, body);
    } catch (error) {
      console.error("[Zingara API] Failed to persist booking metadata", error);
      const mapped = mapBookingAmendmentError(error);
      if (mapped) return Response.json({ error: mapped.message, code: mapped.code }, { status: mapped.status });

      return Response.json(
        { error: "Booking notes could not be saved." },
        { status: 500 },
      );
    }
  }

  if (body.action === "archive" || body.action === "restore") {
    const archiveBody = body as {
      action: "archive" | "restore";
      reason?: string;
      references?: string[];
    };

    return setBookingArchiveState(request, {
      archive: archiveBody.action === "archive",
      reason: archiveBody.reason,
      references: archiveBody.references ?? [],
    });
  }

  return Response.json(
    { error: "A supported targeted booking action is required." },
    { status: 400 },
  );
}

export async function DELETE(request: Request) {
  const auth = await requireActiveStaff(request);
  if (auth.error || !auth.serviceClient || !auth.staffProfile || !auth.user) return auth.error;
  const staffRole = Array.isArray(auth.staffProfile.roles) ? auth.staffProfile.roles[0] : auth.staffProfile.roles;
  if (getAdminRoleFromName(staffRole?.name) !== "super-admin") {
    return Response.json({ error: "Super Admin access is required." }, { status: 403 });
  }
  const supabase = auth.serviceClient;

  const url = new URL(request.url);
  const body = (await request.json().catch(() => ({}))) as {
    reference?: string;
  };
  const reference = body.reference ?? url.searchParams.get("reference");

  if (!reference) {
    return Response.json(
      { error: "Booking reference is required." },
      { status: 400 },
    );
  }

  const lockError = await ensureNoConflictingBookingLock(request, reference);

  if (lockError) {
    return lockError;
  }

  const { data: beforeBooking } = await supabase
    .from("bookings")
    .select(bookingSelect)
    .eq("booking_reference", reference)
    .maybeSingle();

  if (!beforeBooking) return Response.json({ error: "Booking could not be resolved." }, { status: 404 });
  const { data: show, error: showError } = await supabase.from("shows")
    .select("venue").eq("id", beforeBooking.show_id).maybeSingle();
  const location = normalizeShowLocation(show?.venue);
  const scope = normalizeStaffVenueScope(auth.staffProfile.venue_scope ?? []);
  if (showError || !location || (!scope.includes("all") && !scope.includes(location))) {
    return Response.json({ error: "This booking is outside your assigned location." }, { status: 403 });
  }

  const { error } = await supabase
    .from("bookings")
    .delete()
    .eq("booking_reference", reference);

  if (error) {
    console.error("[Zingara API] Failed to delete booking", error);

    return Response.json(
      { error: "Booking could not be deleted." },
      { status: 500 },
    );
  }

  const actor = await getAuditActor(request);
  await tryRecordAuditEvent(supabase, actor.staffProfile, actor.user, {
    action: "booking.delete",
    beforeValues: pickAuditFields(beforeBooking as Record<string, unknown>, [
      "booking_reference",
      "booking_status",
      "payment_status",
      "guest_count",
    ]),
    entityId: (beforeBooking as { id?: string } | null)?.id ?? null,
    entityReference: reference,
    entityType: "booking",
    outcome: "success",
    reason: "Booking deleted through admin API.",
    request,
    sourceArea: "Bookings",
  });

  return Response.json({ ok: true });
}
