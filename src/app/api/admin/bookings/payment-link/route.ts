import { sendOperationalCustomerEmail } from "@/lib/email/smtp";
import { includedBookingFeeAmount } from "@/lib/bookingFees";
import { getGuestPaymentDisclosures, isStandardPaymentDisclosure } from "@/lib/guestDisclosures";
import { canAmendBookingFinancials, hasBookingOperationalAuthority } from "@/lib/bookingOperationalAuthority";
import {
  findDuplicateSentCommunication,
  insertCommunicationPayload,
} from "@/lib/email/communicationIdempotency";
import {
  createPaymentLinkToken,
  getCustomerName,
  getManagedPaymentLinkStatus,
  getOutstandingAmount,
  getPaymentLinkCheckoutAmount,
  getPaymentLinkUrl,
  getSelectedBookingPaymentAmount,
  hashPaymentLinkToken,
  isBookingPaymentLinkEligible,
  loadActivePaymentLink,
  loadBookingForPaymentLink,
  loadCustomerForPaymentLink,
  loadLatestPaymentLinkForBooking,
  loadPaymentLinkById,
  parseBookingMetadata,
} from "@/lib/payment-links/customerPaymentLinks";
import {
  openPaymentLinkToken,
  sealPaymentLinkToken,
} from "@/lib/payment-links/paymentLinkTokenVault";
import {
  getRolePermissions,
  isSuperAdminProfile,
  requireActiveStaff,
} from "@/lib/supabase/serverAdmin";

export const dynamic = "force-dynamic";

type PaymentLinkRequest = {
  action?:
    | "create"
    | "create-deposit"
    | "create-outstanding"
    | "create-and-send"
    | "send-existing"
    | "send-existing-outstanding";
  bookingReference?: string;
  linkId?: string;
  token?: string;
  depositGuests?: number;
};

function getPaymentLinkPermissions(
  staffProfile: NonNullable<Parameters<typeof isSuperAdminProfile>[0]>,
) {
  const role = Array.isArray(staffProfile.roles)
    ? staffProfile.roles[0]
    : staffProfile.roles;
  const permissions = getRolePermissions(role);

  return {
    canManage: permissions.includes("bookings:manage"),
    canReconcile: canAmendBookingFinancials(staffProfile, permissions),
    canSend: permissions.includes("communications:manage"),
  };
}

function createPaymentLinkMessage(input: {
  paymentNotices: string[];
  amount: number;
  bookingReference: string;
  customerName: string;
  paymentUrl: string;
}) {
  return [
    `Dear ${input.customerName || "guest"},`,
    "",
    `Your secure Zingara payment link for booking ${input.bookingReference} is ready:`,
    input.paymentUrl,
    "",
    `Amount due: R${input.amount.toFixed(2)}.`,
    "",
    "Payment is processed through the secure PayFast checkout.",
    "",
    ...input.paymentNotices,
  ].join("\n");
}

function isMissingPaymentLinkTable(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    ((error as { code?: string }).code === "42P01" ||
      (error as { code?: string }).code === "PGRST205")
  );
}

function getManagedLinkToken(
  link: Awaited<ReturnType<typeof loadPaymentLinkById>>,
  bookingNotes: string | null,
) {
  if (!link) {
    return null;
  }

  const protectedToken = openPaymentLinkToken(link.metadata?.tokenEnvelope);

  if (protectedToken) {
    return protectedToken;
  }

  const legacyToken = parseBookingMetadata(bookingNotes)?.corporatePaymentToken?.trim();

  return legacyToken && hashPaymentLinkToken(legacyToken) === link.token_hash
    ? legacyToken
    : null;
}

export async function POST(request: Request) {
  const { error, serviceClient, staffProfile, user } =
    await requireActiveStaff(request);

  if (error || !serviceClient || !staffProfile) {
    return error ?? Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const supabase = serviceClient;

  try {
    const body = (await request.json()) as PaymentLinkRequest;
    const action = body.action ?? "create-and-send";
    const isManualCheckoutAction =
      action === "create" || action === "send-existing";
    const { canManage, canReconcile, canSend } =
      getPaymentLinkPermissions(staffProfile);

    if (!canReconcile) {
      return Response.json(
        { error: "Booking reconciliation access is required to send a payment link." },
        { status: 403 },
      );
    }

    if (isManualCheckoutAction && !isSuperAdminProfile(staffProfile) && !hasBookingOperationalAuthority(staffProfile)) {
      return Response.json(
        { error: "Authorised booking operations access is required to create this payment link." },
        { status: 403 },
      );
    }

    if (
      !canManage ||
      (action !== "create" && action !== "create-deposit" && action !== "create-outstanding" && !canSend)
    ) {
      return Response.json(
        { error: "Booking and communication management access is required." },
        { status: 403 },
      );
    }

    const bookingReference = body.bookingReference?.trim().toUpperCase();

    if (!bookingReference) {
      return Response.json(
        { error: "Booking reference is required." },
        { status: 400 },
      );
    }
    const authoritativeBookingReference = bookingReference;

    const booking = await loadBookingForPaymentLink(
      supabase,
      bookingReference,
    );

    if (!booking) {
      return Response.json(
        { error: "Booking could not be found." },
        { status: 404 },
      );
    }
    const authoritativeBooking = booking;

    if (!isBookingPaymentLinkEligible(authoritativeBooking)) {
      return Response.json(
        { error: "This booking is not awaiting customer payment." },
        { status: 409 },
      );
    }

    const customer = await loadCustomerForPaymentLink(
      supabase,
      authoritativeBooking.customer_id,
    );
    const recipient = customer?.email?.trim().toLowerCase();
    const customerName = getCustomerName(customer);
    const now = new Date();

    if (action === "create-deposit") {
      if (!Number.isInteger(body.depositGuests) || Number(body.depositGuests) < 1 || Number(body.depositGuests) > booking.guest_count) {
        return Response.json({ error: "Enter the number of guests who still need to pay a deposit." }, { status: 400 });
      }
      const token = createPaymentLinkToken();
      const { data, error: depositError } = await supabase.rpc("create_booking_guest_deposit_link_atomic", {
        p_booking_reference: booking.booking_reference,
        p_expected_updated_at: booking.updated_at,
        p_guest_count: body.depositGuests,
        p_token_hash: hashPaymentLinkToken(token),
        p_metadata: { tokenEnvelope: sealPaymentLinkToken(token), createdByStaffName: staffProfile.full_name, recipient },
        p_expires_at: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        p_actor_staff_profile_id: staffProfile.id,
        p_actor_auth_user_id: user?.id,
      });
      if (depositError) {
        const messages: Record<string, string> = {
          SAVED_DEPOSIT_RATE_REQUIRED: "This booking has no saved deposit rate. Confirm its agreed deposit terms before creating a link.",
          DEPOSIT_LINK_NOT_ALLOWED: "Deposits are not available under this booking's current status or full-payment agreement.",
          DEPOSIT_LINK_PERMISSION_REQUIRED: "You do not have permission to create this booking's deposit link.",
          BOOKING_REVISION_CHANGED: "This booking changed. Reopen it before creating a deposit link.",
          ACTIVE_DEPOSIT_LINK_EXISTS: "A current deposit link already exists. View, copy or resend that link.",
          NO_OUTSTANDING_BALANCE: "This booking has no outstanding balance.",
          DEPOSIT_GUEST_COUNT_INVALID: "Enter a guest count within this booking's current party size.",
        };
        const code = Object.keys(messages).find(key => depositError.message.includes(key));
        if (code) return Response.json({ code, error: messages[code] }, { status: code === "DEPOSIT_LINK_PERMISSION_REQUIRED" ? 403 : 409 });
        throw depositError;
      }
      const result = data as { link_id?: string; amount?: number } | null;
      if (!result?.link_id || !(Number(result.amount) > 0)) throw new Error("Deposit link creation returned an invalid result.");
      return Response.json({ linkId: result.link_id, amount: result.amount, paymentUrl: getPaymentLinkUrl(request, token), token, canSend: Boolean(recipient) });
    }

    async function sendLink(input: {
      amount: number;
      linkId: string | null;
      paymentUrl: string;
      revokeOnFailure: boolean;
    }) {
      if (!recipient) {
        return Response.json(
          { error: "This booking does not have a customer email address." },
          { status: 409 },
        );
      }

      const subject = `Secure payment link for ${authoritativeBookingReference}`;
      const message = createPaymentLinkMessage({
        amount: input.amount,
        bookingReference: authoritativeBookingReference,
        customerName,
        paymentUrl: input.paymentUrl,
        paymentNotices: getGuestPaymentDisclosures({
          booking: { ...parseBookingMetadata(authoritativeBooking.notes), amountPaid: Number(authoritativeBooking.amount_paid), paymentPolicy: authoritativeBooking.payment_policy_snapshot ?? undefined,
            paymentStatus: authoritativeBooking.payment_status.replaceAll("_", "-") as import("@/lib/zingaraDemo").PaymentStatus },
          standardBooking: isStandardPaymentDisclosure({ ...parseBookingMetadata(authoritativeBooking.notes), source: authoritativeBooking.booking_source as import("@/lib/zingaraDemo").DemoBooking["source"], bookingOrigin: authoritativeBooking.booking_origin as import("@/lib/zingaraDemo").DemoBooking["bookingOrigin"], corporateRequestId: authoritativeBooking.corporate_request_id ?? undefined }),
          balanceOutstanding: getOutstandingAmount(authoritativeBooking), serviceFeeAmount: Number(authoritativeBooking.service_fee ?? 0),
        }),
      });
      const duplicate = await findDuplicateSentCommunication(supabase, {
        booking_id: authoritativeBooking.id,
        channel: "email",
        customer_id: authoritativeBooking.customer_id,
        message,
        sent_at: now.toISOString(),
        show_id: authoritativeBooking.show_id,
        status: "sent",
        subject,
        type: "custom_message",
      });

      if (duplicate) {
        return Response.json({
          deduped: true,
          linkId: input.linkId,
          paymentUrl: input.paymentUrl,
          row: duplicate,
        });
      }

      const sendResult = await sendOperationalCustomerEmail({
        customerId: authoritativeBooking.customer_id,
        kind: "payment_link",
        message,
        subject,
        to: recipient,
      });

      if (sendResult.ok && input.linkId) {
        await supabase
          .from("booking_payment_links")
          .update({
            sent_at: now.toISOString(),
            updated_at: now.toISOString(),
          })
          .eq("id", input.linkId);
      }

      const communication = await insertCommunicationPayload(supabase, {
        booking_id: authoritativeBooking.id,
        channel: "email",
        customer_id: authoritativeBooking.customer_id,
        message,
        sent_at: sendResult.ok ? now.toISOString() : null,
        show_id: authoritativeBooking.show_id,
        status: sendResult.ok
          ? "sent"
          : sendResult.suppressed
            ? "suppressed"
            : "failed",
        subject,
        type: "custom_message",
      });

      if (!sendResult.ok) {
        if (input.revokeOnFailure && input.linkId) {
          await supabase
            .from("booking_payment_links")
            .update({
              revoked_at: new Date().toISOString(),
              status: "revoked",
              updated_at: new Date().toISOString(),
            })
            .eq("id", input.linkId)
            .eq("status", "active");
        }

        return Response.json(
          {
            error: "Payment link email could not be sent.",
            linkId: input.linkId,
            row: communication,
          },
          { status: 502 },
        );
      }

      return Response.json({
        linkId: input.linkId,
        paymentUrl: input.paymentUrl,
        row: communication,
      });
    }

    if (
      action === "send-existing" ||
      action === "send-existing-outstanding"
    ) {
      const requestedLink = body.linkId
        ? await loadPaymentLinkById(supabase, body.linkId)
        : null;
      const token =
        body.token?.trim() ??
        getManagedLinkToken(requestedLink, authoritativeBooking.notes);

      if (!token) {
        return Response.json(
          { error: "This payment link cannot be reopened. Create a replacement link." },
          { status: 409 },
        );
      }

      const link = requestedLink ?? (await loadActivePaymentLink(supabase, token));

      if (
        !link ||
        link.status !== "active" ||
        link.booking_id !== authoritativeBooking.id ||
        link.booking_reference !== bookingReference ||
        new Date(link.expires_at).getTime() <= now.getTime()
      ) {
        return Response.json(
          { error: "This payment link is no longer active." },
          { status: 409 },
        );
      }

      if (getManagedPaymentLinkStatus(link, authoritativeBooking) !== "active") {
        return Response.json(
          { error: "This payment link no longer matches the current outstanding balance. Create a current balance link." },
          { status: 409 },
        );
      }

      return sendLink({
        amount: getPaymentLinkCheckoutAmount(link, authoritativeBooking),
        linkId: link.id,
        paymentUrl: getPaymentLinkUrl(request, token),
        revokeOnFailure: false,
      });
    }

    if (action !== "create" && action !== "create-outstanding" && !recipient) {
      return Response.json(
        { error: "This booking does not have a customer email address." },
        { status: 409 },
      );
    }

    if (action !== "create" && action !== "create-outstanding") {
      const { data: recentActiveLink, error: recentActiveLinkError } =
        await supabase
          .from("booking_payment_links")
          .select("id,sent_at,created_at")
          .eq("booking_id", authoritativeBooking.id)
          .eq("status", "active")
          .gt("expires_at", now.toISOString())
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();

      if (recentActiveLinkError) {
        throw recentActiveLinkError;
      }

      const recentSentAt = new Date(
        (recentActiveLink as { created_at?: string; sent_at?: string } | null)
          ?.sent_at ??
          (recentActiveLink as { created_at?: string; sent_at?: string } | null)
            ?.created_at ??
          0,
      ).getTime();

      if (
        recentActiveLink &&
        Number.isFinite(recentSentAt) &&
        now.getTime() - recentSentAt < 60_000
      ) {
        return Response.json(
          {
            error:
              "A payment link was already sent for this booking. Please wait before sending another.",
          },
          { status: 409 },
        );
      }
    }

    const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 7);
    const token = createPaymentLinkToken();
    const paymentUrl = getPaymentLinkUrl(request, token);
    const amount = action === "create"
      ? getSelectedBookingPaymentAmount(authoritativeBooking)
      : getOutstandingAmount(authoritativeBooking);

    if (action !== "create") {
      const { data: result, error: createError } = await supabase.rpc(
        "create_booking_balance_payment_link_fee_aware_atomic",
        {
          p_booking_fee_amount: includedBookingFeeAmount,
          p_booking_reference: bookingReference,
          p_created_by: user?.id ?? null,
          p_expires_at: expiresAt.toISOString(),
          p_metadata: {
            createdByStaffName: staffProfile?.full_name ?? null,
            recipient,
            tokenEnvelope: sealPaymentLinkToken(token),
          },
          p_token_hash: hashPaymentLinkToken(token),
        },
      );

      if (createError) {
        if (createError.message?.includes("ACTIVE_BALANCE_LINK_EXISTS")) {
          return Response.json(
            { error: "A current balance payment link already exists. View, copy or resend that link." },
            { status: 409 },
          );
        }
        if (createError.message?.includes("NO_OUTSTANDING_BALANCE")) {
          return Response.json(
            { error: "This booking does not have an outstanding balance." },
            { status: 409 },
          );
        }
        if (createError.message?.includes("PAYMENT_LINK_NOT_ALLOWED")) {
          return Response.json(
            { error: "This booking is not awaiting customer payment." },
            { status: 409 },
          );
        }
        throw createError;
      }

      const created = result as { amount?: number; link_id?: string } | null;
      const authoritativeAmount = Number(created?.amount);
      const linkId = created?.link_id ?? null;

      if (!Number.isFinite(authoritativeAmount) || authoritativeAmount <= 0 || !linkId) {
        throw new Error("Balance payment link creation returned an invalid result.");
      }

      if (action === "create-outstanding") {
        return Response.json({
          canSend: Boolean(recipient),
          linkId,
          paymentUrl,
          token,
        });
      }

      return sendLink({
        amount: authoritativeAmount,
        linkId,
        paymentUrl,
        revokeOnFailure: true,
      });
    }

    await supabase
      .from("booking_payment_links")
      .update({
        revoked_at: now.toISOString(),
        status: "revoked",
        updated_at: now.toISOString(),
      })
      .eq("booking_id", authoritativeBooking.id)
      .eq("status", "active");

    const { data: linkRow, error: linkError } = await supabase
      .from("booking_payment_links")
      .insert({
        booking_id: authoritativeBooking.id,
        booking_reference: bookingReference,
        created_by: user?.id ?? null,
        expires_at: expiresAt.toISOString(),
        metadata: {
          checkoutAmount: amount,
          amountPaidSnapshot: Math.max(Number(authoritativeBooking.amount_paid) || 0, 0),
          createdByStaffName: staffProfile?.full_name ?? null,
          manualCheckout: action === "create",
          outstandingReconciliation: false,
          recipient,
          tokenEnvelope: sealPaymentLinkToken(token),
          totalAmountSnapshot: Math.max(Number(authoritativeBooking.total_amount) || 0, 0),
        },
        token_hash: hashPaymentLinkToken(token),
      })
      .select("id")
      .maybeSingle();

    if (linkError) {
      throw linkError;
    }

    if (action === "create") {
      return Response.json({
        canSend: Boolean(recipient),
        linkId: linkRow?.id ?? null,
        paymentUrl,
        token,
      });
    }

    throw new Error("Unsupported payment-link action.");
  } catch (sendError) {
    console.error("[Zingara Payment Link] Failed to send link", sendError);

    if (isMissingPaymentLinkTable(sendError)) {
      return Response.json(
        { error: "Payment links are not configured yet." },
        { status: 503 },
      );
    }

    return Response.json(
      { error: "Payment link could not be sent." },
      { status: 500 },
    );
  }
}

export async function GET(request: Request) {
  const { error, serviceClient, staffProfile } = await requireActiveStaff(request);

  if (error || !serviceClient || !staffProfile) {
    return error ?? Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { canManage, canReconcile } = getPaymentLinkPermissions(staffProfile);

  if (!canManage || !canReconcile) {
    return Response.json(
      { error: "Booking reconciliation access is required to view payment links." },
      { status: 403 },
    );
  }

  try {
    const bookingReference = new URL(request.url).searchParams
      .get("bookingReference")
      ?.trim()
      .toUpperCase();

    if (!bookingReference) {
      return Response.json({ error: "Booking reference is required." }, { status: 400 });
    }

    const booking = await loadBookingForPaymentLink(serviceClient, bookingReference);

    if (!booking) {
      return Response.json({ error: "Booking could not be found." }, { status: 404 });
    }

    const link = await loadLatestPaymentLinkForBooking(serviceClient, booking.id);

    if (!link) {
      return Response.json({ link: null }, { headers: { "Cache-Control": "no-store" } });
    }

    const status = getManagedPaymentLinkStatus(link, booking);
    const token =
      status === "active"
        ? getManagedLinkToken(link, booking.notes)
        : null;

    return Response.json(
      {
        link: {
          amount: getPaymentLinkCheckoutAmount(link, booking),
          createdAt: link.created_at,
          createdBy: link.metadata?.createdByStaffName ?? null,
          expiresAt: link.expires_at,
          id: link.id,
          paymentUrl: token ? getPaymentLinkUrl(request, token) : null,
          sentAt: link.sent_at,
          status,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (loadError) {
    console.error("[Zingara Payment Link] Failed to load link", loadError);

    if (isMissingPaymentLinkTable(loadError)) {
      return Response.json({ error: "Payment links are not configured yet." }, { status: 503 });
    }

    return Response.json({ error: "Payment link could not be loaded." }, { status: 500 });
  }
}
