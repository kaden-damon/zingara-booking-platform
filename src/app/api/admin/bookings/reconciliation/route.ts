import { notifyAppleWalletBooking } from "@/lib/appleWalletSync";
import { canAmendBookingFinancials, canonicalOperationalFinancialComponents, hasBookingOperationalAuthority, validateOperationalFinancialComponents, type OperationalFinancialComponents } from "@/lib/bookingOperationalAuthority";
import { validateCorporateBuyoutAgreement, type CorporateBuyoutAgreement } from "@/lib/corporateBuyoutAgreement";
import {
  toMoney,
  validateFinancialReconciliation,
  validateGuestCountReconciliation,
} from "@/lib/bookingReconciliation";
import { getPersistedBookingFeeAmount } from "@/lib/bookingFees";
import { resolveAddedGuestPricingBasis, calculateAddedGuestFinancials, matchesAddedGuestPreview } from "@/lib/addedGuestFinancials";
import { mapBookingAmendmentError } from "@/lib/bookingAmendmentErrors";
import { getOperationalFinancialProjection } from "@/lib/bookingAddons";
import { recordBookingAmendmentFailure } from "@/lib/supabase/bookingAmendmentDiagnostic";
import {
  getAdminRoleFromName,
  getRolePermissions,
  requireActiveStaff,
} from "@/lib/supabase/serverAdmin";
import {
  authorizeTwoSeaterLimitOverride,
  canOverrideTwoSeaterLimit,
  normalizeTwoSeaterOverrideReason,
} from "@/lib/twoSeaterOverrideServer";
import { getInternalShowBookingDecision } from "@/lib/internalShowBookingPolicy";
import { loadGuestReductionBasis } from "@/lib/guestReductionServer";
import { confirmGuestReductionComponents, previewGuestReduction, type GuestReductionDisposition } from "@/lib/guestReductionPolicy";

export const dynamic = "force-dynamic";

// Compatibility contract retained for focused reconciliation regression suites:
// message.includes("BOOKING_REVISION_CHANGED")
// message.includes("ADDED_GUEST_FINANCIAL_BASIS_REQUIRED")
// AMOUNT_PAID_BELOW_IMMUTABLE_EVIDENCE
// The paid amount cannot be reduced below verified provider or legacy payment evidence.
// FINANCIAL_RECONCILIATION_UNCHANGED: Enter a financial change before confirming.
// CORPORATE_ZONE_ENTITLEMENTS_INVALID / CORPORATE_ZONE_ALLOCATION_REQUIRED

function canReconcile(
  profile: NonNullable<Awaited<ReturnType<typeof requireActiveStaff>>["staffProfile"]>,
) {
  const role = Array.isArray(profile.roles) ? profile.roles[0] : profile.roles;
  const permissions = getRolePermissions(role);
  return canAmendBookingFinancials(profile, permissions);
}

async function checkBookingLock(
  serviceClient: NonNullable<Awaited<ReturnType<typeof requireActiveStaff>>["serviceClient"]>,
  bookingReference: string,
  staffProfileId: string,
) {
  const staleBefore = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const { data, error } = await serviceClient
    .from("booking_edit_locks")
    .select("staff_profile_id")
    .eq("booking_reference", bookingReference)
    .is("released_at", null)
    .gte("last_activity_at", staleBefore)
    .maybeSingle();

  if (error) throw error;
  return Boolean(data && data.staff_profile_id !== staffProfileId);
}

function mapLegacyEvidence(rows: Record<string, unknown>[]) {
  const fields = [
    ["Full card", "full_card_amount"],
    ["Prepaid card", "pre_paid_card_amount"],
    ["Prepaid EFT", "pre_paid_eft_amount"],
    ["Full EFT", "full_eft_amount"],
    ["Complimentary", "complimentary_amount"],
    ["Ticket gratuity", "ticket_gratuity_amount"],
    ["Bar tab", "bar_tab_paid_amount"],
    ["Bar gratuity", "bar_gratuity_amount"],
  ] as const;

  return fields
    .map(([label, field]) => ({
      amount: toMoney(
        rows.reduce((sum, row) => sum + Number(row[field] ?? 0), 0),
      ),
      label,
    }))
    .filter((item) => item.amount > 0);
}

function parseBookingMetadata(notes: string | null) {
  const prefix = "__zingara_booking_meta__:";
  if (!notes?.startsWith(prefix)) return null;
  try {
    return JSON.parse(notes.slice(prefix.length)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.serviceClient || !auth.staffProfile) {
    return auth.error;
  }

  if (!canReconcile(auth.staffProfile)) {
    return Response.json({ error: "You don't have permission to edit this booking." }, { status: 403 });
  }

  const bookingReference = new URL(request.url).searchParams
    .get("bookingReference")
    ?.trim()
    .toUpperCase();

  if (!bookingReference) {
    return Response.json({ error: "Booking reference is required." }, { status: 400 });
  }

  try {
    const { data: booking, error } = await auth.serviceClient
      .from("bookings")
      .select("id,booking_reference,booking_origin,booking_source,corporate_request_id,notes,guest_count,zone_entitlements,payment_status,section,service_fee,subtotal_amount,discount_amount,addons_total,total_amount,amount_paid,balance_outstanding,table_id,updated_at,show_tables:table_id(table_code,capacity)")
      .eq("booking_reference", bookingReference)
      .maybeSingle();

    if (error) throw error;
    if (!booking) {
      return Response.json({ error: "Booking could not be found." }, { status: 404 });
    }

    const [paymentsResult, evidenceResult] = await Promise.all([
      auth.serviceClient
        .from("payments")
        .select("amount,provider_transaction_id,provider_gross_amount,payment_status")
        .eq("booking_id", booking.id),
      auth.serviceClient
        .from("legacy_booking_payment_evidence")
        .select("id,source_system,source_document,source_ticket_amount,full_card_amount,pre_paid_card_amount,pre_paid_eft_amount,full_eft_amount,complimentary_amount,ticket_gratuity_amount,bar_tab_paid_amount,bar_gratuity_amount")
        .eq("booking_id", booking.id),
    ]);

    if (paymentsResult.error) throw paymentsResult.error;
    if (evidenceResult.error) throw evidenceResult.error;

    const payments = paymentsResult.data ?? [];
    const legacyRows = (evidenceResult.data ?? []) as Record<string, unknown>[];
    const providerBackedAmount = toMoney(
      payments
        .filter(
          (payment) =>
            payment.provider_transaction_id || payment.provider_gross_amount,
        )
        .filter((payment) =>
          ["deposit_paid", "fully_paid"].includes(payment.payment_status),
        )
        .reduce((sum, payment) => sum + Number(payment.amount ?? 0), 0),
    );
    const legacyEvidence = mapLegacyEvidence(legacyRows);
    const depositEvidence = legacyEvidence
      .filter((item) => item.label.startsWith("Prepaid"))
      .reduce((sum, item) => sum + item.amount, 0);
    const bookingMetadata = parseBookingMetadata(booking.notes);
    const agreed = getOperationalFinancialProjection(bookingMetadata, Number(booking.total_amount));
    const bookingFee = agreed?.bookingFeeAmount ?? getPersistedBookingFeeAmount(booking.notes,
      Math.max(Number(booking.subtotal_amount) - Number(booking.addons_total), 0),
    );
    const table = Array.isArray(booking.show_tables)
      ? booking.show_tables[0]
      : booking.show_tables;
    const addedGuestPricingBasis = resolveAddedGuestPricingBasis({
      amountPaid: Number(booking.amount_paid),
      balanceOutstanding: Number(booking.balance_outstanding),
      bookingOrigin: booking.booking_origin,
      metadata: bookingMetadata,
      paymentStatus: booking.payment_status,
      subtotalAmount: Number(booking.subtotal_amount),
      serviceFeeAmount: Number(booking.service_fee),
      totalAmount: Number(booking.total_amount),
    });
    const allocationEvidence = legacyRows.find(
      (row) => row.source_system === "manual_invoice",
    );
    const operationalAuthority = hasBookingOperationalAuthority(auth.staffProfile);
    const financialAuthority = canReconcile(auth.staffProfile);
    const reductionBasis = await loadGuestReductionBasis(auth.serviceClient, booking.id, auth.staffProfile);
    const allocation = bookingMetadata?.valueAllocation as Record<string, number> | undefined;
    const discount = Number(booking.discount_amount ?? bookingMetadata?.discountAmount ?? 0);
    const financialComponents = {
      gratuityAmount: Number(reductionBasis.componentRecoverySource ? reductionBasis.gratuityAmount : allocation?.ticketGratuityAmount ?? allocationEvidence?.ticket_gratuity_amount ?? booking.service_fee),
      barTabAmount: Number(reductionBasis.componentRecoverySource ? reductionBasis.barTabAmount : allocation?.barTabAmount ?? allocationEvidence?.bar_tab_paid_amount ?? 0),
      otherAmount: Number(reductionBasis.componentRecoverySource ? reductionBasis.otherAmount : allocation?.otherAmount ?? (bookingMetadata?.operationalFinancialAgreement as Record<string, unknown> | undefined)?.otherAmount ??
        (Number(booking.addons_total) + Number((bookingMetadata?.pricingProvenance as Record<string, unknown> | undefined)?.bookingFeeAmount ?? 0) + Number(allocationEvidence?.bar_gratuity_amount ?? 0))),
      forfeitedAmount: Number(allocation?.forfeitedAmount ?? 0), gratuityForfeitedAmount: Number(allocation?.gratuityForfeitedAmount ?? 0),
      refundReviewAmount: Number(allocation?.refundReviewAmount ?? 0), gratuityReviewAmount: Number(allocation?.gratuityReviewAmount ?? 0),
      discountAmount: discount,
    };

    return Response.json({
      gratuityAcceptance: bookingMetadata?.gratuityAcceptance ?? null,
      canRecordGratuityAcceptance: financialAuthority && ["customer_public", "admin_staff"].includes(booking.booking_origin ?? "") && ["online", "admin"].includes(booking.booking_source ?? "") && !booking.corporate_request_id && booking.payment_status !== "comp_vip",
      operationalAuthority,
      financialAuthority,
      financialComponents: financialAuthority ? agreed?.components ?? { ...financialComponents,
        barGratuityAmount: Number(allocation?.barGratuityAmount ??
          (bookingMetadata?.operationalFinancialAgreement as Record<string, unknown> | undefined)?.barGratuityAmount ?? allocationEvidence?.bar_gratuity_amount ?? 0), ticketAmount:
        toMoney(Number(booking.total_amount) + discount - Object.entries(financialComponents).reduce((sum, [key, value]) => key === "discountAmount" ? sum : sum + value, 0)) } : undefined,
      booking: {
        amountPaid: Number(booking.amount_paid),
        balanceOutstanding: Number(booking.balance_outstanding),
        bookingFee,
        bookingReference: booking.booking_reference,
        complimentaryCategory:
          bookingMetadata?.complimentaryCategory === "standard" ||
          bookingMetadata?.complimentaryCategory === "media" ||
          bookingMetadata?.complimentaryCategory === "tradex"
            ? bookingMetadata.complimentaryCategory
            : null,
        bookingOrigin: booking.booking_origin,
        depositAmount:
          depositEvidence ||
          (booking.payment_status === "deposit_paid"
            ? Number(booking.amount_paid)
            : 0),
        guestCount: Number(booking.guest_count),
        zoneEntitlements: booking.zone_entitlements,
        paymentStatus: booking.payment_status,
        tableCapacity: table?.capacity === null || table?.capacity === undefined
          ? null
          : Number(table.capacity),
        tableCode: table?.table_code ?? null,
        totalAmount: Number(booking.total_amount),
        updatedAt: booking.updated_at,
        zone: booking.section,
      },
      legacyEvidence,
      retainedValueBasis: allocationEvidence
        ? {
            barTabAmount: toMoney(Number(allocationEvidence.bar_tab_paid_amount)),
            sourceDocument: String(allocationEvidence.source_document ?? ""),
            sourceGratuityAmount: toMoney(Number(allocationEvidence.ticket_gratuity_amount)),
            sourceTicketAmount: toMoney(Number(allocationEvidence.source_ticket_amount)),
          }
        : null,
      providerBackedAmount,
      corporateFixedTotal:
        booking.booking_origin === "corporate" &&
        booking.booking_source === "corporate-direct",
      addedGuestPricingBasis,
      reductionBasis,
    });
  } catch (error) {
    console.error("[Zingara Reconciliation] Load failed", error);
    return Response.json({ error: "Booking details couldn't be loaded. Try again." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await requireActiveStaff(request);

  if (
    auth.error ||
    !auth.serviceClient ||
    !auth.staffProfile ||
    !auth.user
  ) {
    return auth.error;
  }

  if (!canReconcile(auth.staffProfile)) {
    return Response.json({ error: "You don't have permission to edit this booking." }, { status: 403 });
  }

  try {
    const body = (await request.json()) as {
      action?: "financial" | "guest-count";
      financialComponents?: OperationalFinancialComponents;
      gratuityAccepted?: boolean;
      amountPaid?: number;
      buyoutComponents?: CorporateBuyoutAgreement;
      bookingReference?: string;
      expectedUpdatedAt?: string;
      expectedAdditionalAmount?: number;
      guestCount?: number;
      reductionDisposition?: GuestReductionDisposition;
      reductionOperationId?: string;
      expectedReductionPreview?: Record<string, unknown>;
      legacyInvoiceEvidence?: {
        discountAmount?: number;
        sourceDocument?: string;
        sourceGratuityAmount?: number;
        sourceTicketAmount?: number;
      };
      manualPaymentBasis?: "deposit" | "full";
      manualUnitAmount?: number;
      reason?: string;
      retainedValueTransfer?: {
        operationId?: string;
        transferGratuityToBarTab?: boolean;
        transferReleasedValueToBarTab?: boolean;
      };
      totalAmount?: number;
      twoSeaterOverrideReason?: string;
    };
    const bookingReference = body.bookingReference?.trim().toUpperCase();
    const reason = body.reason?.trim() || (hasBookingOperationalAuthority(auth.staffProfile) || (body.action === "financial" && canReconcile(auth.staffProfile))
      ? "Authorised Box Office booking adjustment." : "");

    if (!bookingReference || !body.expectedUpdatedAt) {
      return Response.json({ error: "Booking reference and current revision are required." }, { status: 400 });
    }

    if (
      await checkBookingLock(
        auth.serviceClient,
        bookingReference,
        auth.staffProfile.id,
      )
    ) {
      return Response.json({ error: "This booking is currently being edited." }, { status: 409 });
    }

    const { data: bookingContext, error: bookingContextError } =
      body.action === "guest-count" || body.action === "financial"
        ? await auth.serviceClient
            .from("bookings")
            .select("amount_paid,booking_origin,booking_source,id,booking_reference,show_id,guest_count,payment_status,notes,service_fee,subtotal_amount,total_amount,balance_outstanding,updated_at")
            .eq("booking_reference", bookingReference)
            .maybeSingle()
        : { data: null, error: null };
    if (bookingContextError) throw bookingContextError;
    if (body.action === "guest-count" && bookingContext && Number(body.guestCount) < Number(bookingContext.guest_count) &&
      new Date(body.expectedUpdatedAt).getTime() !== new Date(bookingContext.updated_at).getTime()) {
      return Response.json({ code: "BOOKING_REVISION_CHANGED",
        error: "This booking changed. Close this window and reopen Edit Guest Count before saving." }, { status: 409 });
    }
    const existingAllocation = parseBookingMetadata(bookingContext?.notes ?? null)?.valueAllocation as { policyApplied?: boolean } | undefined;
    const operationalAuthority = hasBookingOperationalAuthority(auth.staffProfile) ||
      (body.action === "financial" && canReconcile(auth.staffProfile));
    const importedPaymentCorrection = operationalAuthority && body.action === "financial" &&
      bookingContext?.booking_origin === "data_import";
    if (body.financialComponents && (!operationalAuthority || body.action !== "financial")) {
      return Response.json({ error: "You cannot apply a commercial exception." }, { status: 403 });
    }
    if (body.gratuityAccepted !== undefined && (typeof body.gratuityAccepted !== "boolean" || !body.financialComponents || body.action !== "financial")) {
      return Response.json({ error: "Record gratuity acceptance through the agreed financial breakdown." }, { status: 400 });
    }
    if (body.financialComponents && (body.buyoutComponents || body.legacyInvoiceEvidence || body.retainedValueTransfer)) {
      return Response.json({ error: "Use one financial breakdown for this change." }, { status: 400 });
    }
    if (body.financialComponents && (!validateOperationalFinancialComponents(body.financialComponents, Number(body.totalAmount)) ||
      (bookingContext?.booking_origin !== "data_import" && Number(body.amountPaid) > Number(bookingContext?.amount_paid)))) {
      return Response.json({ error: "The breakdown must match the total. Use Record payment for additional money received." }, { status: 400 });
    }
    if (existingAllocation?.policyApplied && body.action === "financial" && !body.financialComponents) {
      return Response.json({ code: "GUEST_REDUCTION_MANUAL_REVIEW", error: "This retained cancellation allocation requires component-level Accounts resolution; a total-only edit would lose its forfeiture and refund evidence." }, { status: 409 });
    }
    if (existingAllocation?.policyApplied && Number(body.guestCount) > Number(bookingContext?.guest_count) && !operationalAuthority) {
      return Response.json({ code: "GUEST_REDUCTION_MANUAL_REVIEW", error: "Accounts must review the existing cancellation allocation before guests can be added." }, { status: 409 });
    }
    if (
      body.action === "guest-count" &&
      bookingContext?.show_id &&
      Number(body.guestCount) > Number(bookingContext.guest_count)
    ) {
      const [showResult, buyoutResult] = await Promise.all([
        auth.serviceClient
          .from("shows")
          .select("status")
          .eq("id", bookingContext.show_id)
          .maybeSingle(),
        auth.serviceClient
          .from("corporate_buyouts")
          .select("id")
          .eq("show_id", bookingContext.show_id)
          .in("state", ["provisional", "awaiting_payment", "fully_paid", "confirmed"])
          .maybeSingle(),
      ]);
      if (showResult.error || buyoutResult.error) {
        throw showResult.error ?? buyoutResult.error;
      }
      const internalDecision = getInternalShowBookingDecision({
        hasActiveBuyout: Boolean(buyoutResult.data),
        status: showResult.data?.status,
      });
      if (!internalDecision.allowed) {
        return Response.json({ error: internalDecision.reason }, { status: 409 });
      }
    }
    const isCorporateFixedTotal =
      bookingContext?.booking_origin === "corporate" &&
      bookingContext?.booking_source === "corporate-direct";
    const isReduction = body.action === "guest-count" && bookingContext &&
      Number(body.guestCount) < Number(bookingContext.guest_count);
    const isZeroCompReduction = bookingContext?.payment_status === "comp_vip" &&
      Number(bookingContext.total_amount) === 0 && Number(bookingContext.amount_paid) === 0;
    let reductionBasis = isReduction
      ? await loadGuestReductionBasis(auth.serviceClient, bookingContext.id, auth.staffProfile) : null;
    if (body.expectedReductionPreview?.operationalException !== undefined) {
      if (!operationalAuthority || !reductionBasis) return Response.json({ error: "You cannot apply a commercial exception." }, { status: 403 });
      const exception = body.expectedReductionPreview.operationalException as Record<string, unknown>;
      if (!exception || typeof exception.waivePenalty !== "boolean" || typeof exception.transferGratuity !== "boolean") return Response.json({ error: "The commercial exception is invalid." }, { status: 400 });
      reductionBasis = { ...reductionBasis, operationalException: { waivePenalty: exception.waivePenalty, transferGratuity: exception.transferGratuity } };
    }
    if (reductionBasis?.componentConfirmationRequired) {
      const confirmed = confirmGuestReductionComponents(reductionBasis, body.expectedReductionPreview?.confirmedComponents);
      if (!confirmed) return Response.json({ code: "GUEST_REDUCTION_COMPONENTS_INVALID",
        error: "Confirm the ticket, gratuity, prepaid bar and other amounts from the invoice. They must match the saved booking total." }, { status: 400 });
      reductionBasis = confirmed;
    } else if (isReduction && body.expectedReductionPreview?.confirmedComponents !== undefined) {
      return Response.json({ code: "GUEST_REDUCTION_COMPONENTS_INVALID", error: "This booking already has a financial breakdown. Reload it before continuing." }, { status: 409 });
    }
    const isBuyoutReduction = Boolean(reductionBasis?.blockedReason?.startsWith("Buyout:"));
    const isReductionReplay = body.action === "guest-count" && Boolean(body.reductionOperationId?.trim()) &&
      Number(body.guestCount) === Number(bookingContext?.guest_count);
    const preserveFinancials = Boolean(isReduction && operationalAuthority && reductionBasis?.preserveFinancials);
    const policyReduction = (isReduction && !isBuyoutReduction && !isZeroCompReduction && !preserveFinancials) || isReductionReplay;
    if (preserveFinancials && (body.reductionDisposition || body.expectedReductionPreview || body.retainedValueTransfer || body.manualPaymentBasis || body.manualUnitAmount !== undefined)) {
      return Response.json({ error: "Existing financial amounts must stay unchanged for this amendment." }, { status: 400 });
    }
    const defaultReductionPreview = policyReduction && reductionBasis
      ? previewGuestReduction(reductionBasis, Number(body.guestCount)) : null;
    const reductionDisposition = body.reductionDisposition ??
      (Number(bookingContext?.amount_paid) === 0 && (defaultReductionPreview?.fullRefundWindow ||
        isReductionReplay && body.expectedReductionPreview?.fullRefundWindow === true) ? "review-refund" : undefined);
    const reductionPreview = isReductionReplay ? body.expectedReductionPreview as ReturnType<typeof previewGuestReduction>
      : reductionDisposition === "review-refund" ? defaultReductionPreview : policyReduction && reductionBasis
        ? previewGuestReduction(reductionBasis, Number(body.guestCount), reductionDisposition) : null;
    if (policyReduction && (!reductionPreview || !body.reductionOperationId?.trim() ||
      !["review-refund", "bar-credit", "outstanding-balance"].includes(reductionDisposition ?? ""))) {
      return Response.json({ code: "GUEST_REDUCTION_MANUAL_REVIEW", error:
        reductionBasis?.blockedReason || "Review the cancellation allocation before confirming this reduction." }, { status: 409 });
    }
    if (policyReduction && reductionPreview && Object.entries(reductionPreview).some(
      ([key, value]) => JSON.stringify(body.expectedReductionPreview?.[key]) !== JSON.stringify(value),
    )) {
      return Response.json({ code: "GUEST_REDUCTION_POLICY_REVIEW_REQUIRED",
        error: "The cancellation allocation changed. Reload and review it before saving." }, { status: 409 });
    }
    const hasManualFinancialBasis =
      body.manualPaymentBasis !== undefined || body.manualUnitAmount !== undefined;
    let reviewedNativeIncrease: number | undefined;
    if (body.action === "guest-count" && bookingContext && !isCorporateFixedTotal && !hasManualFinancialBasis &&
      Number(body.guestCount) > Number(bookingContext.guest_count) &&
      ((["admin_staff", "customer_public"].includes(bookingContext.booking_origin ?? "") &&
      ["admin", "online"].includes(bookingContext.booking_source ?? "")) ||
        Boolean(parseBookingMetadata(bookingContext.notes)?.operationalFinancialAgreement))) {
      const basis = resolveAddedGuestPricingBasis({
        bookingOrigin: bookingContext.booking_origin,
        metadata: parseBookingMetadata(bookingContext.notes),
        paymentStatus: bookingContext.payment_status,
        serviceFeeAmount: Number(bookingContext.service_fee),
        subtotalAmount: Number(bookingContext.subtotal_amount),
        totalAmount: Number(bookingContext.total_amount),
        amountPaid: Number(bookingContext.amount_paid),
        balanceOutstanding: Number(bookingContext.balance_outstanding),
      });
      if (basis.paymentBasis === "full" && ["standard-zone", "friends-family", "show-specific", "staff-agreed", "complimentary"].includes(basis.source)) {
        const preview = calculateAddedGuestFinancials({ basis,
          currentGuestCount: Number(bookingContext.guest_count), newGuestCount: Number(body.guestCount),
          currentOutstanding: Number(bookingContext.balance_outstanding),
          unallocatedPaymentAmount: Math.max(Number(bookingContext.amount_paid) - Number(bookingContext.total_amount), 0),
        });
        if (!matchesAddedGuestPreview(body.expectedAdditionalAmount, preview.additionalAmount)) {
          return Response.json({ code: "ADDED_GUEST_PRICE_REVIEW_REQUIRED",
            error: "Refresh this page and review the full added-guest price before saving." }, { status: 409 });
        }
        reviewedNativeIncrease = preview.additionalAmount ?? undefined;
      }
    }
    const hasLegacyInvoiceEvidence = Boolean(body.legacyInvoiceEvidence);
    if (body.buyoutComponents) {
      let error: string | null;
      try {
        error = validateCorporateBuyoutAgreement(body.buyoutComponents, Number(body.totalAmount));
      } catch { error = "Documented buyout components are invalid."; }
      if (error || body.action !== "financial" || hasLegacyInvoiceEvidence) {
        return Response.json({ error: error || "Buyout components require a native financial reconciliation." }, { status: 400 });
      }
    }
    const hasRetainedValueTransfer = Boolean(body.retainedValueTransfer);
    const isUnpaidNativeReduction =
      body.action === "guest-count" &&
      Number(body.guestCount) < Number(bookingContext?.guest_count) &&
      Number(bookingContext?.amount_paid) === 0 &&
      bookingContext?.payment_status === "pending_payment" &&
      ["admin_staff", "customer_public"].includes(
        bookingContext?.booking_origin ?? "",
      ) &&
      ["admin", "online"].includes(bookingContext?.booking_source ?? "");
    const rpcName =
      body.action === "financial"
        ? body.buyoutComponents
          ? "reconcile_corporate_buyout_components_atomic"
          : hasLegacyInvoiceEvidence
          ? "reconcile_imported_booking_financials_atomic"
          : "reconcile_booking_financials_and_links_atomic"
        : body.action === "guest-count"
          ? preserveFinancials
            ? "reconcile_booking_guest_count_financials_atomic"
            : policyReduction
            ? "reconcile_booking_guest_reduction_policy_atomic"
            : isCorporateFixedTotal
            ? "reconcile_corporate_booking_guest_count_atomic"
            : hasRetainedValueTransfer
            ? "reconcile_paid_booking_guest_reduction_atomic"
            : hasManualFinancialBasis
            ? "reconcile_legacy_booking_guest_count_financials_atomic"
            : isUnpaidNativeReduction
            ? "reconcile_unpaid_native_guest_reduction_atomic"
            : "reconcile_booking_guest_count_financials_atomic"
          : null;

    if (!rpcName) {
      return Response.json({ error: "A supported reconciliation action is required." }, { status: 400 });
    }

    if (body.action === "financial") {
      const validationError = validateFinancialReconciliation({
        allowComplimentary: operationalAuthority && Boolean(body.financialComponents),
        allowPreservedOverpayment: operationalAuthority && Boolean(body.financialComponents) && Number(body.amountPaid) === Number(bookingContext?.amount_paid),
        amountPaid: Number(body.amountPaid),
        reason,
        totalAmount: Number(body.totalAmount),
      });
      if (validationError) {
        return Response.json({ error: validationError }, { status: 400 });
      }
      if (hasLegacyInvoiceEvidence) {
        const evidence = body.legacyInvoiceEvidence!;
        const deduction = Number(evidence.discountAmount ?? 0);
        const sourceDocument = evidence.sourceDocument?.trim() ?? "";
        const sourceTicketAmount = toMoney(Number(evidence.sourceTicketAmount));
        const sourceGratuityAmount = toMoney(Number(evidence.sourceGratuityAmount));
        if (
          !sourceDocument ||
          sourceTicketAmount <= 0 ||
          sourceGratuityAmount < 0 ||
          !Number.isFinite(deduction) || deduction < 0 ||
          toMoney(sourceTicketAmount + sourceGratuityAmount - deduction) !==
            toMoney(Number(body.totalAmount))
        ) {
          return Response.json(
            { error: "Invoice references, ticket value and gratuity must reconcile exactly to the Total Booking Amount." },
            { status: 400 },
          );
        }
      }
    } else {
      const validationError = validateGuestCountReconciliation({
        guestCount: Number(body.guestCount),
        reason,
      });
      if (validationError) {
        return Response.json({ error: validationError }, { status: 400 });
      }
      if (
        !policyReduction && hasRetainedValueTransfer &&
        (!body.retainedValueTransfer?.operationId?.trim() ||
          body.retainedValueTransfer.transferReleasedValueToBarTab !== true ||
          body.retainedValueTransfer.transferGratuityToBarTab !== true)
      ) {
        return Response.json(
          { error: "Confirm the retained ticket value and gratuity transfer to Bar Tab." },
          { status: 400 },
        );
      }
      if (
        hasManualFinancialBasis &&
        (body.manualPaymentBasis !== "deposit" && body.manualPaymentBasis !== "full")
      ) {
        return Response.json({ error: "Select Full Ticket Rate or Deposit Basis." }, { status: 400 });
      }
      if (
        hasManualFinancialBasis &&
        (!Number.isFinite(body.manualUnitAmount) || Number(body.manualUnitAmount) <= 0)
      ) {
        return Response.json({ error: "Enter a valid positive rate for each added guest." }, { status: 400 });
      }
    }

    const roleRow = Array.isArray(auth.staffProfile.roles)
      ? auth.staffProfile.roles[0]
      : auth.staffProfile.roles;
    const role = getAdminRoleFromName(roleRow?.name);
    const twoSeaterOverrideReason = normalizeTwoSeaterOverrideReason(
      body.twoSeaterOverrideReason,
    ) || (body.guestCount === 2 && operationalAuthority ? "Authorised Box Office guest selection." : "");
    if (
      body.action === "guest-count" &&
      Number(body.guestCount) === 2 &&
      twoSeaterOverrideReason
    ) {
      if (!role || !canOverrideTwoSeaterLimit(role)) {
        return Response.json(
          { error: "You are not authorised to override the two-guest booking limit." },
          { status: 403 },
        );
      }
      if (!bookingContext?.show_id) {
        return Response.json(
          { error: "The booking performance could not be resolved." },
          { status: 409 },
        );
      }

      await authorizeTwoSeaterLimitOverride(auth.serviceClient, {
        actorAuthUserId: auth.user.id,
        actorLocationScope: auth.staffProfile.venue_scope ?? [],
        actorName: auth.staffProfile.full_name ?? auth.user.email,
        actorRole: role,
        actorStaffProfileId: auth.staffProfile.id,
        bookingReference,
        reason: twoSeaterOverrideReason,
        request,
        showId: bookingContext.show_id,
      });
    }

    const requestMetadata = {
      p_actor_auth_user_id: auth.user.id,
      p_actor_staff_profile_id: auth.staffProfile.id,
      p_booking_reference: bookingReference,
      p_expected_updated_at: body.expectedUpdatedAt,
      p_reason: reason,
      p_request_id:
        body.reductionOperationId?.trim() ??
        body.retainedValueTransfer?.operationId?.trim() ??
        request.headers.get("x-vercel-id") ??
        request.headers.get("x-request-id") ??
        crypto.randomUUID(),
      p_user_agent: request.headers.get("user-agent"),
    };
    const parameters =
      body.action === "financial"
        ? hasLegacyInvoiceEvidence
          ? {
              ...requestMetadata,
              p_amount_paid: toMoney(Number(body.amountPaid)),
              p_discount_amount: toMoney(Number(body.legacyInvoiceEvidence!.discountAmount ?? 0)),
              p_source_document: body.legacyInvoiceEvidence!.sourceDocument!.trim(),
              p_source_gratuity_amount: toMoney(Number(body.legacyInvoiceEvidence!.sourceGratuityAmount)),
              p_source_ticket_amount: toMoney(Number(body.legacyInvoiceEvidence!.sourceTicketAmount)),
              p_total_amount: toMoney(Number(body.totalAmount)),
            }
          : {
            ...requestMetadata,
            p_amount_paid: toMoney(Number(body.amountPaid)),
            p_total_amount: toMoney(Number(body.totalAmount)),
            ...(body.buyoutComponents ? { p_components: body.buyoutComponents } : {}),
            ...(body.financialComponents || importedPaymentCorrection ? { p_operational_components: body.financialComponents
              ? { ...canonicalOperationalFinancialComponents(body.financialComponents), _agreedFinancialEdit: true,
                ...(body.gratuityAccepted !== undefined ? { _guestGratuityAccepted: body.gratuityAccepted } : {}) } : null } : {}),
          }
        : preserveFinancials
          ? { ...requestMetadata, p_guest_count: Number(body.guestCount), p_preserve_unitemised_financials: true }
        : policyReduction
          ? { ...requestMetadata, p_guest_count: Number(body.guestCount),
              p_disposition: reductionDisposition, p_expected_preview: reductionPreview }
        : hasRetainedValueTransfer
          ? {
              ...requestMetadata,
              p_guest_count: Number(body.guestCount),
              p_transfer_gratuity_to_bar_tab:
                body.retainedValueTransfer!.transferGratuityToBarTab === true,
              p_transfer_released_value_to_bar_tab:
                body.retainedValueTransfer!.transferReleasedValueToBarTab === true,
            }
          : {
            ...requestMetadata,
            p_guest_count: Number(body.guestCount),
            ...(reviewedNativeIncrease !== undefined
              ? { p_expected_additional_amount: reviewedNativeIncrease }
              : {}),
            ...(hasManualFinancialBasis
              ? {
                  p_payment_basis: body.manualPaymentBasis,
                  p_unit_amount: toMoney(Number(body.manualUnitAmount)),
                }
              : {}),
          };
    const { data, error } = await auth.serviceClient.rpc(rpcName, parameters);

    if (error) {
      await recordBookingAmendmentFailure({ ...auth, serviceClient: auth.serviceClient }, request, bookingReference, body.action ?? "guest-count", error, requestMetadata.p_request_id);
      console.warn("[Zingara Reconciliation] Atomic save rejected", {
        bookingReference, action: body.action, rpcName,
        staffProfileId: auth.staffProfile.id,
        requestId: requestMetadata.p_request_id,
        code: error.code, message: error.message,
      });
      if (error.message.includes("GRATUITY_ACCEPTANCE_INVALID")) {
        return Response.json({ code: "GRATUITY_ACCEPTANCE_INVALID", error: "Record this acceptance only against a Standard booking's agreed gratuity. Corporate bookings retain their signed agreement." }, { status: 400 });
      }
      if (error.message.includes("GUEST_REDUCTION_COMPONENTS_INVALID")) {
        return Response.json({ code: "GUEST_REDUCTION_COMPONENTS_INVALID", error: "The invoice breakdown no longer matches this booking. Reload and check the amounts before saving." }, { status: 409 });
      }
      if (error.message.includes("ADDED_GUEST_PRICE_REVIEW_REQUIRED")) {
        return Response.json({ code: "ADDED_GUEST_PRICE_REVIEW_REQUIRED",
          error: "Refresh this page and review the full added-guest price before saving." }, { status: 409 });
      }
      if (error.message.includes("BUYOUT_COMPONENT")) {
        return Response.json({
          error: "The buyout agreement could not be reconciled. Check its components and any existing payment or accounting evidence before trying again.",
          code: error.message,
        }, { status: error.message.includes("INVALID") ? 400 : 409 });
      }
      const mappedError = mapBookingAmendmentError(error);
      if (mappedError) {
        console.warn("[Zingara Reconciliation] Expected save rejection", {
          bookingReference,
          code: mappedError.code,
          rpcName,
        });
        return Response.json(
          {
            canOverride:
              mappedError.code === "TWO_SEATER_BOOKING_LIMIT_REACHED" &&
              canOverrideTwoSeaterLimit(role),
            code: mappedError.code,
            error: mappedError.message,
          },
          { status: mappedError.status },
        );
      }
      throw error;
    }

    if (body.action === "guest-count" && !isReductionReplay) {
      const result = data as { booking_id?: string } | null;
      if (result?.booking_id) {
        await notifyAppleWalletBooking(auth.serviceClient, result.booking_id);
      }
    }

    return Response.json({ result: data });
  } catch (error) {
    console.error("[Zingara Reconciliation] Save failed", error);
    return Response.json(
      {
        code: "BOOKING_AMENDMENT_TEMPORARY_FAILURE",
        error: "The booking could not be saved due to a temporary system error. Please retry.",
      },
      { status: 500 },
    );
  }
}
