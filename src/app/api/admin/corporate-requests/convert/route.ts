import { rolePermissions } from "@/lib/zingaraAccess";
import { hasBookingOperationalAuthority } from "@/lib/bookingOperationalAuthority";
import { getTableBookingMaximum } from "@/lib/physicalTables";
import {
  loadActiveCorporateImportDuplicates,
  loadCorporateRequestRecord,
} from "@/lib/supabase/corporateRequestsServer";
import {
  getAdminRoleFromName,
  requireActiveStaff,
} from "@/lib/supabase/serverAdmin";
import {
  getBookingCapacityConflictResponse,
  validateBookingCapacityIncrease,
} from "@/lib/supabase/bookingCapacity";
import {
  getDisplayZoneTitle,
  type DemoBooking,
} from "@/lib/zingaraDemo";
import { getCorporateConversionGate } from "@/lib/corporateConversionGuard";
import { getCorporateSeatingZoneId } from "@/lib/corporateZoneMapping";
import {
  getImportedCorporateProvenance,
  importedEnquiryClaimsPayment,
} from "@/lib/corporateFinancialReconciliation";
import {
  validateCorporateZoneEntitlements,
} from "@/lib/corporateZoneEntitlements";
import {
  getCorporateDietarySummary,
  getCorporateDietaryAddons,
  normalizeCorporateDietaryQuantities,
} from "@/lib/corporateDietaryRequirements";
import { recordAuditEvent } from "@/lib/supabase/serverAudit";
import {
  getInternalShowBookingDecision,
  isInternalShowApprovalReasonValid,
  normalizeInternalShowApprovalReason,
} from "@/lib/internalShowBookingPolicy";

export const dynamic = "force-dynamic";

type ConversionBooking = DemoBooking & {
  reservationTableClaims?: Array<{
    capacity: number;
    primary: boolean;
    section: string;
    tableCode: string;
  }>;
};

function safeConversionError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("SEATING_ZONE_DISABLED")) {
    return "That seating zone is disabled for new booking entitlements. Choose an enabled seating zone.";
  }
  return message || "Unable to convert booking.";
}

function getLegacyShowId(notes: string | null) {
  if (!notes?.startsWith("__zingara_show_meta__:")) return "";

  try {
    return String(
      (JSON.parse(notes.slice("__zingara_show_meta__:".length)) as {
        legacyId?: unknown;
      }).legacyId ?? "",
    );
  } catch {
    return "";
  }
}

function hasValidReviewedFinancials(booking: DemoBooking) {
  const total = Number(booking.totalPrice);
  const paid = Number(booking.amountPaid);
  const outstanding = Number(booking.balanceDue);

  if (
    !Number.isFinite(total) ||
    !Number.isFinite(paid) ||
    !Number.isFinite(outstanding) ||
    total < 0 ||
    paid < 0 ||
    paid > total ||
    Math.abs(total - paid - outstanding) > 0.005
  ) {
    return false;
  }

  if (booking.paymentStatus === "comp-vip") {
    return (
      booking.status === "confirmed" &&
      total === 0 &&
      paid === 0 &&
      outstanding === 0
    );
  }
  if (booking.paymentStatus === "fully-paid") {
    return (
      booking.status === "confirmed" &&
      total > 0 &&
      paid === total &&
      outstanding === 0
    );
  }
  if (booking.paymentStatus === "deposit-paid") {
    return (
      booking.status === "pending-payment" &&
      paid > 0 &&
      paid < total &&
      outstanding > 0
    );
  }

  return (
    booking.status === "pending-payment" &&
    booking.paymentStatus === "pending-payment" &&
    total > 0 &&
    paid === 0
  );
}

export async function POST(request: Request) {
  const startedAt = performance.now();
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

  const body = (await request.json().catch(() => ({}))) as {
    booking?: DemoBooking;
    reconciliationUpdatedAt?: string;
    requestId?: string;
    restrictedShowApprovalReason?: string;
  };
  const clientBooking = body.booking;
  const requestId = body.requestId?.trim();
  const restrictedShowApprovalReason = normalizeInternalShowApprovalReason(
    body.restrictedShowApprovalReason,
  ) || (hasBookingOperationalAuthority(auth.staffProfile) ? "Authorised Box Office performance selection." : "");

  if (!requestId || !clientBooking?.reference) {
    return Response.json(
      { error: "A Corporate enquiry and reviewed booking are required." },
      { status: 400 },
    );
  }

  const record = await loadCorporateRequestRecord(auth.serviceClient, requestId);

  if (!record) {
    return Response.json({ error: "Corporate enquiry was not found." }, { status: 404 });
  }

  const conversionGate = getCorporateConversionGate(record.request);

  if (conversionGate.outcome === "idempotent") {
    return Response.json({
      bookingReference: conversionGate.bookingReference,
      idempotent: true,
      request: record.request,
    });
  }

  if (conversionGate.outcome === "blocked") {
    return Response.json(
      { error: conversionGate.reason },
      { status: 409 },
    );
  }

  const importProvenance = getImportedCorporateProvenance(record.request);
  const financialReconciliation = record.request.financialReconciliation;

  if (
    importedEnquiryClaimsPayment(record.request) &&
    !financialReconciliation
  ) {
    return Response.json(
      {
        error:
          "FINANCIAL RECONCILIATION REQUIRED: This imported enquiry records a payment but does not contain an authoritative paid amount. Confirm and persist the historical financial evidence before conversion.",
      },
      { status: 409 },
    );
  }

  if (importProvenance?.fingerprint) {
    const activeDuplicates = await loadActiveCorporateImportDuplicates(
      auth.serviceClient,
      importProvenance.fingerprint,
    );

    if (activeDuplicates.some((duplicate) => duplicate.id !== record.row.id)) {
      return Response.json(
        {
          error:
            "DUPLICATE IMPORTED ENQUIRY: Resolve the duplicate source record before conversion.",
        },
        { status: 409 },
      );
    }
  }

  if (
    financialReconciliation &&
    body.reconciliationUpdatedAt !== financialReconciliation.reconciledAt
  ) {
    return Response.json(
      {
        error:
          "The authoritative financial reconciliation changed. Reopen the conversion review before continuing.",
      },
      { status: 409 },
    );
  }

  const reconciledPaymentBasis = financialReconciliation
    ? financialReconciliation.paymentMethod === "COMP"
      ? "complimentary"
      : financialReconciliation.amountPaid ===
          financialReconciliation.totalObligation
        ? "invoice-paid"
        : financialReconciliation.amountPaid > 0
          ? "deposit"
          : "invoice-outstanding"
    : null;
  const reconciledPaymentStatus = financialReconciliation
    ? reconciledPaymentBasis === "complimentary"
      ? "comp-vip"
      : reconciledPaymentBasis === "invoice-paid"
        ? "fully-paid"
        : reconciledPaymentBasis === "deposit"
          ? "deposit-paid"
          : "pending-payment"
    : null;
  const hasRecordedDietaryQuantities = Boolean(
    record.request.dietaryQuantities &&
      Object.keys(record.request.dietaryQuantities).length > 0,
  );
  let authoritativeDietaryRequest = record.request;
  try {
    authoritativeDietaryRequest = {
      ...record.request,
      dietaryQuantities: normalizeCorporateDietaryQuantities({
        dietaryRequirements: record.request.dietaryRequirements,
        guestCount: record.request.guestCount,
        quantities: record.request.dietaryQuantities,
        requireSelectedQuantities: hasRecordedDietaryQuantities,
      }),
    };
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Corporate dietary quantities are invalid.",
      },
      { status: 409 },
    );
  }
  const dietarySummary = getCorporateDietarySummary(authoritativeDietaryRequest);
  const clientNonDietaryAddons = (clientBooking.addons ?? []).filter(
    (addon) => !addon.id.startsWith("dietary-"),
  );
  const authoritativeDietaryAddons = getCorporateDietaryAddons(
    authoritativeDietaryRequest,
  );
  const operationalNotesWithoutDietary = (clientBooking.operationalNotes ?? "")
    .split("\n")
    .filter((line) => !line.startsWith("Dietary:"))
    .join("\n")
    .trim();
  const authoritativeClientBooking: DemoBooking = {
    ...clientBooking,
    addons: [...clientNonDietaryAddons, ...authoritativeDietaryAddons],
    addonsTotal: authoritativeDietaryAddons.reduce(
      (total, addon) => total + addon.price,
      0,
    ),
    operationalNotes: [
      dietarySummary ? `Dietary: ${dietarySummary}` : "",
      operationalNotesWithoutDietary,
    ]
      .filter(Boolean)
      .join("\n"),
  };
  const booking: DemoBooking = financialReconciliation && reconciledPaymentStatus
    ? {
        ...authoritativeClientBooking,
        amountPaid: financialReconciliation.amountPaid,
        balanceDue: financialReconciliation.outstandingAmount,
        corporateInvoiceOutstandingAmount:
          reconciledPaymentBasis === "invoice-outstanding"
            ? financialReconciliation.outstandingAmount
            : reconciledPaymentBasis === "invoice-paid"
              ? 0
              : undefined,
        corporatePaymentBasis:
          reconciledPaymentBasis === "invoice-outstanding" ||
          reconciledPaymentBasis === "invoice-paid"
            ? reconciledPaymentBasis
            : undefined,
        depositPercentage:
          financialReconciliation.totalObligation > 0
            ? (financialReconciliation.amountPaid /
                financialReconciliation.totalObligation) *
              100
            : 0,
        historicalPaymentMethod:
          financialReconciliation.paymentMethod === "EFT"
            ? "eft"
            : financialReconciliation.paymentMethod === "CC"
              ? "card"
              : financialReconciliation.paymentMethod === "UNKNOWN"
                ? "unknown"
                : undefined,
        paymentOption:
          reconciledPaymentBasis === "deposit" ? "deposit" : "full",
        paymentStatus: reconciledPaymentStatus,
        pricePerPerson:
          authoritativeClientBooking.partySize > 0
            ? financialReconciliation.ticketObligation / authoritativeClientBooking.partySize
            : 0,
        status:
          reconciledPaymentStatus === "fully-paid" ||
          reconciledPaymentStatus === "comp-vip"
            ? "confirmed"
            : "pending-payment",
        addonsTotal: financialReconciliation.additionalAmount,
        serviceFeeAmount: financialReconciliation.gratuityAmount,
        subtotalPrice: financialReconciliation.totalObligation - financialReconciliation.gratuityAmount,
        totalPrice: financialReconciliation.totalObligation,
      }
    : authoritativeClientBooking;

  if (
    booking.source !== "corporate-direct" ||
    !Number.isInteger(booking.partySize) ||
    booking.partySize <= 0 ||
    booking.customer.name.trim() !== record.request.contactName.trim() ||
    booking.customer.email.trim().toLowerCase() !==
      record.request.email.trim().toLowerCase()
  ) {
    return Response.json(
      { error: "Corporate customer or guest details no longer match." },
      { status: 409 },
    );
  }

  if (!hasValidReviewedFinancials(booking)) {
    return Response.json(
      { error: "The reviewed Corporate financials are incomplete or inconsistent." },
      { status: 400 },
    );
  }

  const canonicalZoneId = getCorporateSeatingZoneId(booking.zoneId);
  const canonicalZoneTitle = getDisplayZoneTitle(
    canonicalZoneId,
    booking.zoneTitle,
  );

  if (
    !canonicalZoneId ||
    canonicalZoneId !== booking.zoneId ||
    canonicalZoneTitle !== booking.zoneTitle
  ) {
    return Response.json(
      { error: "Select a valid authoritative Corporate seating zone." },
      { status: 400 },
    );
  }

  const entitlementDrafts = (booking.zoneEntitlements ?? []).map((entitlement) => ({
    pax: String(entitlement.pax),
    zoneId: entitlement.zoneId,
  }));
  const entitlementError = validateCorporateZoneEntitlements(
    entitlementDrafts.length > 0
      ? entitlementDrafts
      : [{ pax: String(booking.partySize), zoneId: booking.zoneId }],
    booking.partySize,
  );
  if (entitlementError) {
    return Response.json({ error: entitlementError }, { status: 400 });
  }
  if (
    booking.zoneEntitlements?.length &&
    booking.zoneEntitlements[0]?.zoneId !== booking.zoneId
  ) {
    return Response.json(
      { error: "The primary Corporate zone must match the first seating allocation." },
      { status: 400 },
    );
  }

  const { data: showRows, error: showsError } = await auth.serviceClient
    .from("shows")
    .select("id,notes,status")
    .in("status", ["active", "blackout", "inactive", "special_event", "sold_out"]);
  const show = (showRows ?? []).find(
    (row) =>
      row.id === booking.showId || getLegacyShowId(row.notes) === booking.showId,
  );

  if (showsError || !show) {
    return Response.json(
      { error: "The selected performance is no longer available." },
      { status: 409 },
    );
  }

  const { data: activeBuyout, error: activeBuyoutError } = await auth.serviceClient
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
    return Response.json({ error: internalDecision.reason }, { status: 409 });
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

  for (const entitlement of booking.zoneEntitlements?.length
    ? booking.zoneEntitlements
    : [{ pax: booking.partySize, zoneId: booking.zoneId }]) {
    const capacityResult = await validateBookingCapacityIncrease(auth.serviceClient, {
      bookingReference: booking.reference,
      bookingStatus:
        booking.status === "pending-payment" ? "pending_payment" : booking.status,
      guestCount: entitlement.pax,
      section: getDisplayZoneTitle(entitlement.zoneId),
      showId: show.id,
    });
    if (!capacityResult.allowed) {
      return getBookingCapacityConflictResponse(capacityResult);
    }
  }

  let table: {
    is_physical: boolean;
    is_override: boolean;
    capacity_configured: boolean;
    merged_from: string[] | null;
    booking_id: string | null;
    capacity: number;
    id: string;
    merged_parent_id: string | null;
    section: string | null;
    show_id: string;
    status: string;
    table_code: string;
  } | null = null;

  if (booking.tableId) {
    const { data, error } = await auth.serviceClient
      .from("show_tables")
      .select("id,show_id,table_code,section,capacity,status,booking_id,merged_parent_id,is_physical,is_override,capacity_configured,merged_from")
      .eq("id", booking.tableId)
      .maybeSingle();

    table = data;

    if (
      error ||
      !table ||
      table.show_id !== show.id ||
      table.status !== "available" ||
      table.booking_id ||
      table.merged_parent_id ||
      getTableBookingMaximum({ zoneId: booking.zoneId, tableNumber: table.table_code,
        physicalTable: table.is_physical, seatCapacity: Number(table.capacity),
        capacityConfigured: table.capacity_configured, isOverride: table.is_override,
        mergedFrom: table.merged_from ?? [], mergedInto: table.merged_parent_id ?? undefined }) < booking.partySize
    ) {
      return Response.json(
        { error: "The selected table is no longer available." },
        { status: 409 },
      );
    }
  }

  const bookingWithClaim: ConversionBooking = {
    ...booking,
    corporateRequestId: record.row.id,
    reservationTableClaims: table
      ? [
          {
            capacity: Number(table.capacity),
            primary: true,
            section: table.section ?? booking.zoneTitle,
            tableCode: table.table_code,
          },
        ]
      : [],
  };

  try {
    const headers = new Headers({ "Content-Type": "application/json" });
    const authorization = request.headers.get("authorization");
    const cookie = request.headers.get("cookie");

    if (authorization) headers.set("authorization", authorization);
    if (cookie) headers.set("cookie", cookie);

    const bookingResponse = await fetch(new URL("/api/admin/bookings", request.url), {
      body: JSON.stringify({
        booking: bookingWithClaim,
        restrictedShowApprovalReason,
      }),
      headers,
      method: "POST",
    });
    const bookingResult = (await bookingResponse.json().catch(() => ({}))) as {
      error?: string;
    };

    if (!bookingResponse.ok) {
      throw new Error(bookingResult.error ?? "Unable to create booking.");
    }

    const convertedRecord = await loadCorporateRequestRecord(
      auth.serviceClient,
      record.row.id,
    );

    if (
      !convertedRecord ||
      convertedRecord.request.status !== "converted" ||
      convertedRecord.request.linkedBookingReference !== booking.reference ||
      convertedRecord.row.linked_booking_id === null
    ) {
      throw new Error(
        "Corporate booking was created without an authoritative enquiry link.",
      );
    }

    if (internalDecision.requiresManagementApproval) {
      await recordAuditEvent(
        auth.serviceClient,
        auth.staffProfile,
        auth.user,
        {
          action: "booking.restricted-show-approved",
          afterValues: {
            approval: internalDecision.label,
            showId: show.id,
            showStatus: show.status,
          },
          changedFields: ["showId", "showStatus"],
          entityId: convertedRecord.row.linked_booking_id,
          entityReference: booking.reference,
          entityType: "booking",
          outcome: "success",
          reason: restrictedShowApprovalReason,
          request,
          sourceArea: "Corporate",
        },
      );
    }

    return Response.json({
      bookingReference: booking.reference,
      durationMs: Math.round(performance.now() - startedAt),
      idempotent: false,
      request: convertedRecord.request,
    });
  } catch (error) {
    const latest = await loadCorporateRequestRecord(
      auth.serviceClient,
      record.row.id,
    );

    if (latest?.request.linkedBookingReference) {
      return Response.json({
        bookingReference: latest.request.linkedBookingReference,
        durationMs: Math.round(performance.now() - startedAt),
        idempotent: true,
        request: latest.request,
      });
    }

    return Response.json({ error: safeConversionError(error) }, { status: 409 });
  }
}
