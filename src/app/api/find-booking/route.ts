import {
  type DemoBooking,
  type GuestTicket,
  defaultVenueSettings,
  getGuestTicketsForBooking,
  normalizeShowLocation,
} from "@/lib/zingaraDemo";
import { resolveGuestVisibleTable } from "@/lib/guestTicketDisplay";
import {
  checkRateLimit,
  rateLimitResponse,
} from "@/lib/rateLimit";
import {
  recordPlatformFailureEventBestEffort,
  recoverPlatformIncidentBestEffort,
} from "@/lib/platformTelemetry";
import { getServiceClient } from "@/lib/supabase/serverAdmin";
import { normalizePhoneForComparison } from "@/lib/phone";
import { isGuestManageableStandardBooking } from "@/lib/bookingManagementPolicy";
import { getGuestPaymentDisclosures, isStandardPaymentDisclosure } from "@/lib/guestDisclosures";
import { getPublicStandardDepositDue } from "@/lib/standardPaymentPolicy";
import { createBookingDocumentToken } from "@/lib/bookingDocumentAccess";
import { bookingFinancialDocumentsEnabled } from "@/lib/bookingFinancialDocumentFeature";

export const dynamic = "force-dynamic";

const bookingMetadataPrefix = "__zingara_booking_meta__:";
const genericNotFoundMessage =
  "We couldn't locate a booking matching those details.";

type FindBookingRequest = {
  bookingReference?: string;
  emailAddress?: string;
  location?: "cape-town" | "johannesburg";
  mobileNumber?: string;
  verificationType?: "email" | "mobile";
};

type SupabaseBookingRow = {
  amount_paid: number;
  archived_at: string | null;
  balance_outstanding: number;
  booking_origin: string | null;
  booking_reference: string;
  booking_source: string;
  booking_status: string;
  corporate_request_id: string | null;
  created_at: string;
  customer_id: string | null;
  guest_count: number;
  id: string;
  notes: string | null;
  payment_status: string;
  section: string | null;
  service_fee: number | null;
  show_id: string | null;
  table_id: string | null;
  total_amount: number;
  updated_at: string;
};

type SupabaseCustomerRow = {
  email: string | null;
  first_name: string | null;
  mobile: string | null;
  surname: string | null;
};

type SupabaseShowRow = {
  date: string;
  id: string;
  name: string | null;
  notes?: string | null;
  time: string;
  venue?: string | null;
};

type SupabaseTicketRow = {
  ticket_code: string;
  ticket_status: string;
};

type VerifiedTicket = Omit<GuestTicket, "id">;

function normalizeEmail(value: string | null | undefined) {
  return value?.trim().toLowerCase() ?? "";
}

function normalizePhoneForLookup(value: string | null | undefined) {
  return normalizePhoneForComparison(value);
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

function toDisplayStatus(value: string | undefined) {
  return (value ?? "")
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizeEntryLocation(value: string | null | undefined) {
  const normalisedValue = value?.trim().toLowerCase();

  if (
    normalisedValue === "johannesburg" ||
    normalisedValue === "joburg"
  ) {
    return "johannesburg";
  }

  if (normalisedValue === "cape-town" || normalisedValue === "cape town") {
    return "cape-town";
  }

  return null;
}

function getShowLocation(show: SupabaseShowRow | null) {
  return normalizeShowLocation(show?.venue);
}

function getLocationLabel(location: string | null) {
  if (location === "johannesburg") {
    return "Johannesburg";
  }

  if (location === "cape-town") {
    return "Cape Town";
  }

  return defaultVenueSettings.venueName;
}

function getCustomerName(
  booking: DemoBooking | undefined,
  customer: SupabaseCustomerRow | null,
) {
  const customerName = booking?.customer.name?.trim();

  if (customerName) {
    return customerName;
  }

  return [customer?.first_name, customer?.surname].filter(Boolean).join(" ") || "Guest";
}

function getCustomerEmail(
  booking: DemoBooking | undefined,
  customer: SupabaseCustomerRow | null,
) {
  return booking?.customer.email?.trim() || customer?.email || "";
}

function getCustomerPhone(
  booking: DemoBooking | undefined,
  customer: SupabaseCustomerRow | null,
) {
  return booking?.customer.phone?.trim() || customer?.mobile || "";
}

function toTicketStatus(ticket: GuestTicket, row: SupabaseTicketRow | undefined) {
  if (row?.ticket_status === "checked_in") {
    return "checked-in";
  }

  if (row?.ticket_status === "void") {
    return "void";
  }

  return ticket.status;
}

function getVerifiedTickets(
  booking: DemoBooking | undefined,
  ticketRows: SupabaseTicketRow[],
): VerifiedTicket[] {
  if (!booking) {
    return ticketRows.map((ticketRow, index) => ({
      email: "",
      fullName: `Guest ${index + 1}`,
      index: index + 1,
      mobile: "",
      status:
        ticketRow.ticket_status === "checked_in"
          ? "checked-in"
          : ticketRow.ticket_status === "void"
            ? "void"
            : "valid",
      ticketCode: ticketRow.ticket_code,
      total: ticketRows.length,
    }));
  }

  return getGuestTicketsForBooking(booking).map((ticket) => {
    const row = ticketRows.find(
      (ticketRow) => ticketRow.ticket_code === ticket.ticketCode,
    );

    return {
      ...ticket,
      status: toTicketStatus(ticket, row),
    };
  });
}

function isVerified(
  body: FindBookingRequest,
  booking: DemoBooking | undefined,
  customer: SupabaseCustomerRow | null,
) {
  if (body.verificationType === "email") {
    return (
      normalizeEmail(body.emailAddress) !== "" &&
      normalizeEmail(body.emailAddress) ===
        normalizeEmail(getCustomerEmail(booking, customer))
    );
  }

  if (body.verificationType === "mobile") {
    return (
      normalizePhoneForLookup(body.mobileNumber) !== "" &&
      normalizePhoneForLookup(body.mobileNumber) ===
        normalizePhoneForLookup(getCustomerPhone(booking, customer))
    );
  }

  return false;
}

export async function POST(request: Request) {
  const supabase = getServiceClient();

  if (!supabase) {
    return Response.json(
      { error: "Booking lookup is temporarily unavailable." },
      { status: 503 },
    );
  }

  try {
    const body = (await request.json()) as FindBookingRequest;
    const bookingReference = body.bookingReference?.trim().toUpperCase();

    if (!bookingReference) {
      return Response.json(
        { error: genericNotFoundMessage },
        { status: 404 },
      );
    }

    const ipLimit = await checkRateLimit(
      request,
      {
        limit: 30,
        scope: "find_booking_ip",
        windowSeconds: 300,
      },
      [],
      supabase,
    );

    if (!ipLimit.allowed) {
      return rateLimitResponse(
        ipLimit.retryAfterSeconds,
        {
          bookingReference,
          operation: "find_booking",
          route: "/api/find-booking",
          safeFingerprint: "find_booking_rate_limited_ip",
        },
        supabase,
      );
    }

    const referenceLimit = await checkRateLimit(
      request,
      {
        limit: 8,
        scope: "find_booking_reference",
        windowSeconds: 300,
      },
      [bookingReference],
      supabase,
    );

    if (!referenceLimit.allowed) {
      return rateLimitResponse(
        referenceLimit.retryAfterSeconds,
        {
          bookingReference,
          operation: "find_booking",
          route: "/api/find-booking",
          safeFingerprint: "find_booking_rate_limited_reference",
        },
        supabase,
      );
    }

    const { data: bookingRow, error: bookingError } = await supabase
      .from("bookings")
      .select(
        "id,customer_id,show_id,table_id,booking_reference,booking_source,booking_origin,corporate_request_id,guest_count,booking_status,payment_status,section,service_fee,total_amount,amount_paid,balance_outstanding,notes,archived_at,created_at,updated_at",
      )
      .eq("booking_reference", bookingReference)
      .maybeSingle();

    if (bookingError) {
      throw bookingError;
    }

    if (!bookingRow) {
      return Response.json(
        { error: genericNotFoundMessage },
        { status: 404 },
      );
    }

    const booking = bookingRow as SupabaseBookingRow;
    const [{ data: customer }, { data: show }, { data: ticketRows }] =
      await Promise.all([
        booking.customer_id
          ? supabase
              .from("customers")
              .select("first_name,surname,email,mobile")
              .eq("id", booking.customer_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        booking.show_id
          ? supabase
              .from("shows")
              .select("id,name,date,time,notes,venue")
              .eq("id", booking.show_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        supabase
          .from("tickets")
          .select("ticket_code,ticket_status")
          .eq("booking_id", booking.id)
          .order("ticket_code", { ascending: true }),
      ]);
    const metadataBooking = parseBookingNotes(booking.notes);
    const customerRow = customer as SupabaseCustomerRow | null;

    if (!isVerified(body, metadataBooking, customerRow)) {
      return Response.json(
        { error: genericNotFoundMessage },
        { status: 404 },
      );
    }

    const showRow = show as SupabaseShowRow | null;
    const preferredLocation = normalizeEntryLocation(body.location);
    const bookingLocation = getShowLocation(showRow);

    if (preferredLocation && bookingLocation !== preferredLocation) {
      return Response.json(
        { error: genericNotFoundMessage },
        { status: 404 },
      );
    }

    const tickets = getVerifiedTickets(
      metadataBooking,
      (ticketRows ?? []) as SupabaseTicketRow[],
    );
    const ticketStatus =
      tickets.length === 0
        ? "Not Issued"
        : tickets.every((ticket) => ticket.status === "checked-in")
          ? "Checked In"
          : tickets.some((ticket) => ticket.status === "void")
            ? "Reissued"
            : "Issued";
    const venueName = getLocationLabel(bookingLocation);
    const customerName = getCustomerName(metadataBooking, customerRow);
    const customerEmail = getCustomerEmail(metadataBooking, customerRow);
    const customerPhone = getCustomerPhone(metadataBooking, customerRow);
    const guestVisibleTable = resolveGuestVisibleTable(
      {
        status:
          metadataBooking?.status ??
          (booking.booking_status === "checked_in"
            ? "checked-in"
            : "confirmed"),
        tableNumber: metadataBooking?.tableNumber ?? "",
      },
      tickets.find((ticket) => ticket.status === "checked-in") ?? tickets[0],
    );

    recoverPlatformIncidentBestEffort(
      {
        fingerprint: "find_booking_unavailable",
        service: "BOOKING API",
        summary: "Find My Booking recovered.",
      },
      supabase,
    );

    const paymentBooking = { ...metadataBooking, partySize: booking.guest_count, totalPrice: Number(booking.total_amount), amountPaid: Number(booking.amount_paid),
      source: booking.booking_source as DemoBooking["source"], bookingOrigin: booking.booking_origin as DemoBooking["bookingOrigin"],
      corporateRequestId: booking.corporate_request_id ?? undefined, paymentStatus: booking.payment_status.replaceAll("_", "-") as DemoBooking["paymentStatus"] };
    return Response.json({
      documentToken: bookingFinancialDocumentsEnabled && customerEmail ? createBookingDocumentToken(booking.booking_reference, customerEmail) : null,
      booking: {
        publicDepositDue: getPublicStandardDepositDue(paymentBooking),
        paymentNotices: getGuestPaymentDisclosures({ booking: paymentBooking, standardBooking: isStandardPaymentDisclosure(paymentBooking), showDate: showRow?.date,
          balanceOutstanding: Number(booking.balance_outstanding), serviceFeeAmount: Math.max(Number(booking.service_fee ?? 0), metadataBooking?.serviceFeeAmount ?? 0), gratuityPolicy: metadataBooking?.gratuityPolicy }),
        balanceDue:
          metadataBooking?.balanceDue ?? Number(booking.balance_outstanding ?? 0),
        bookingReference: booking.booking_reference,
        bookingStatus:
          metadataBooking?.status ?? booking.booking_status.replaceAll("_", "-"),
        customer: {
          email: customerEmail,
          name: customerName,
          phone: customerPhone,
        },
        date: showRow?.date ?? "",
        partySize: metadataBooking?.partySize ?? booking.guest_count,
        paymentStatus:
          metadataBooking?.paymentStatus ??
          booking.payment_status.replaceAll("_", "-"),
        paymentStatusLabel:
          booking.archived_at || booking.booking_status === "cancelled"
            ? "Cancelled"
            : toDisplayStatus(
                metadataBooking?.paymentStatus ?? booking.payment_status,
              ),
        isArchived: Boolean(booking.archived_at),
        seatingZone: metadataBooking?.zoneTitle ?? booking.section ?? "Seating",
        gratuityPolicy: metadataBooking?.gratuityPolicy ?? null,
        standardBooking: isStandardPaymentDisclosure({
          ...metadataBooking,
          source: booking.booking_source as DemoBooking["source"],
          bookingOrigin: booking.booking_origin as DemoBooking["bookingOrigin"],
          corporateRequestId: booking.corporate_request_id ?? undefined,
          paymentStatus: booking.payment_status.replaceAll("_", "-") as DemoBooking["paymentStatus"],
        }),
        serviceFeeAmount:
          Math.max(Number(booking.service_fee ?? 0), metadataBooking?.serviceFeeAmount ?? 0, metadataBooking?.gratuityCollectedAmount ?? 0),
        show: showRow?.name ?? "The Royal Countess Zingara",
        table: guestVisibleTable || "TBC",
        ticketStatus,
        time: showRow?.time?.slice(0, 5) ?? "",
        totalAmount: metadataBooking?.totalPrice ?? Number(booking.total_amount ?? 0),
        venue: venueName,
        canSelfManage: Boolean(
          showRow &&
          isGuestManageableStandardBooking({
            archivedAt: booking.archived_at,
            bookingOrigin: booking.booking_origin,
            bookingSource: booking.booking_source,
            bookingStatus: booking.booking_status,
            corporateRequestId: booking.corporate_request_id,
            now: new Date(),
            paymentStatus: booking.payment_status,
            performanceDate: showRow.date,
            performanceTime: showRow.time,
          }),
        ),
      },
      tickets,
    });
  } catch (error) {
    console.error("[Zingara API] Failed to find booking", error);
    recordPlatformFailureEventBestEffort(
      {
        operation: "find_booking",
        route: "/api/find-booking",
        safeFingerprint: "find_booking_unavailable",
        service: "BOOKING API",
        statusCode: 500,
        summary: "Find My Booking lookup failures are recurring.",
      },
      supabase,
    );

    return Response.json(
      { error: "Booking lookup is temporarily unavailable." },
      { status: 500 },
    );
  }
}
