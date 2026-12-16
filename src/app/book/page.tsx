"use client";
import { getSeatingBookingLimit } from "@/lib/seatingBookingLimits";

import Link from "next/link";
import dynamic from "next/dynamic";
const BookingFinancialDocuments = dynamic(() => import("../components/BookingFinancialDocuments"), { ssr: false });
import AttendingGuestField from "../components/AttendingGuestField";
import {
  type ReactNode,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import PaymentBrandMarks from "../components/PaymentBrandMarks";
import ScannableQrCode from "../components/ScannableQrCode";
import YourEvening from "../components/YourEvening";
const InternalBookingAddonsEditor = dynamic(() => import("../components/InternalBookingAddonsEditor"));
const BoxOfficePaymentNotice = dynamic(() => import("../components/BoxOfficePaymentNotice"));
import GuestAllocationEditor from "../components/GuestAllocationEditor";
import AgeRestrictionNotice from "../components/AgeRestrictionNotice";
import CancellationPolicyNotice from "../components/CancellationPolicyNotice";
import GuestBookingDisclosures from "../components/GuestBookingDisclosures";
import InternationalPhoneInput from "../components/InternationalPhoneInput";
import {
  formatSeatingPreviewRecommendation,
  formatSeatingPreviewSeatAvailability,
  getSeatingPreviewTicketInclusion,
} from "../../lib/guestDisclosures";
import PublicMaintenanceBoundary from "./PublicMaintenanceBoundary";
import SecretGuestListPanel from "./SecretGuestListPanel";
import {
  registerZingaraPushSubscription,
} from "../../lib/browserNotifications";
import {
  ageRestrictionPolicy,
  createAgePolicyAcknowledgement,
} from "../../lib/ageRestrictionPolicy";
import {
  getRemainingVenueSeatsForZone,
  normalizePromoCode,
  serviceFeeGuestThreshold,
  serviceFeeRate,
} from "../../lib/pricing";
import { getAuthoritativePublicPricePerPerson } from "../../lib/authoritativePublicPrice";
import {
  corporatePartySizeThreshold,
  getConfiguredVenueGuestCapacity,
  isCorporatePartySize,
} from "../../lib/bookingClassification";
import {
  type BookingCreateFieldErrors,
  getFirstBookingCreateError,
  getPublicBookingGuidance,
  validateBookingCreate,
} from "../../lib/bookingCreateValidation";
import {
  getBookingJourneyId,
  trackPlatformEvent,
  upsertPlatformPresence,
} from "../../lib/browserPlatformTelemetry";
import {
  createDownloadableTicketPdf,
  resolveDownloadableTicketPdfInput,
  TicketPdfDataError,
} from "../../lib/ticketPdf";
import {
  createAdminBooking,
  createBooking,
} from "../../lib/supabase/bookings";
import {
  fetchSupabaseApi,
  SupabaseApiError,
} from "../../lib/supabase/apiClient";
import {
  getTwoSeaterAlternativeContinuation,
  TWO_SEATER_LIMIT_ERROR_CODE,
  type TwoSeaterAlternativeShow,
  type TwoSeaterLimitErrorPayload,
} from "../../lib/twoSeaterBookingLimit";
import { getPublicShows } from "../../lib/supabase/shows";
import {
  type CustomPricedTemporaryTable,
  getCustomPricedTemporaryTables,
} from "../../lib/supabase/shows";
import { getPublicBookingSettings, getVenueSettings } from "../../lib/supabase/venueSettings";
import {
  type BookingAddon,
  type CustomerInfo,
  type DemoBooking,
  type DemoVenueSettings,
  type GuestTicket,
  type PaymentOption,
  type PromoDiscountType,
  type DemoShow,
  type SeatingZone,
  isShortBookingReference,
  createTicketCode,
  calculateConfiguredDeposit,
  defaultVenueSettings,
  getConfiguredZoneDepositAmount,
  getConfiguredZonePrice,
  getEnabledSeatingZones,
  getCompactShowDateTime,
  getSouthAfricaShowTime,
  getTicketUrl,
  normalizeShowLocation,
  seatingZones,
} from "../../lib/zingaraDemo";
import { calculatePayFastTransactionAmounts } from "../../lib/payfast/transactionFee";
import { getTemporaryTablePricePerPerson } from "../../lib/temporaryTablePricing";
import {
  getShowSpecificZonePrice,
  isFullPaymentOnlyPolicy,
  resolveShowZonePrice,
} from "../../lib/showSpecificPricing";
import {
  buildAlternativeCalendarBookingContext,
  buildCalendarBookingHref,
  hasValidCalendarBookingContext,
  type CalendarBookingLockContext,
} from "../../lib/showBookingCreation";
import {
  heartbeatShowEditLock,
  releaseShowEditLock,
} from "../../lib/supabase/showLocks";
import {
  formatPublicBookingOpeningDate,
  getPublicBookingSalesStatus,
} from "../../lib/publicBookingSales";
import { getPublicBookingCutoff } from "../../lib/bookingDeadlines";
import { getComplimentarySubmissionEligibility } from "../../lib/complimentarySubmission";
import {
  getPublicDietaryAddonCatalogue,
  restrictedDietaryAddonIds,
} from "../../lib/bookingAddons";
import {
  dietaryAddonCutoffMessage,
  getDietaryAddonOrderingState,
} from "../../lib/dietaryAddonOrdering";
import {
  getComplimentaryBookingRate,
  complimentaryCategoryRate,
  type ComplimentaryBookingCategory,
} from "../../lib/internalComplimentaryBooking";
import {
  calculateGuestAllocationFinancials,
  deriveZoneEntitlements,
  formatGuestAllocationSummary,
  getGuestAllocationTotals,
  parseBookingGuestAllocations,
  validateBookingGuestAllocations,
  type BookingGuestAllocationDraft,
} from "../../lib/bookingGuestAllocations";
import {
  calculateCurrencyPercentage,
  toCurrencyAmount,
} from "../../lib/currencyMath";
import {
  type CorporateInvoicePaymentBasis,
  validateCorporateInvoiceFinancials,
} from "../../lib/corporateInvoicePayments";
import {
  getBookingSeatingEligibility,
  supportsMultiTableBookingFulfilment,
} from "../../lib/bookingSeatingAvailability";
import { getCustomerExperienceTimes } from "../../lib/experienceTimes";
import {
  isShowPubliclyBookable,
  isShowPubliclyVisible,
  isShowStaffBookable,
} from "../../lib/publicShowSales";
import {
  getInternalShowBookingDecision,
  isInternalShowApprovalReasonValid,
} from "../../lib/internalShowBookingPolicy";
import {
  getStaffAvailabilityPresentation,
  staffBookingExtraSeatingHelp,
  staffBookingJourneyLabels,
} from "../../lib/staffBookingCreationPresentation";
import {
  createGuidedTrainingReference,
  guidedTrainingSyntheticShow,
  guidedTrainingVenueSettings,
  isGuidedTrainingModuleId,
  type GuidedTrainingModuleId,
} from "../../lib/guidedTraining";

const GuidedTrainingOverlay = dynamic(
  () => import("../admin/GuidedTrainingOverlay"),
  { ssr: false },
);

type SeatingOption = SeatingZone;

type CustomerLookupRow = {
  email: string | null;
  first_name: string;
  id: string;
  mobile: string | null;
  surname: string | null;
};

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type PayFastCheckoutResponse = {
  actionUrl?: string;
  code?: string;
  error?: string;
  fields?: Record<string, boolean | number | string | null | undefined>;
  mode?: "live" | "sandbox";
};

function getCheckoutFailureTelemetry(error: unknown) {
  if (error instanceof SupabaseApiError) {
    if (error.status === 429) {
      return { failureKind: "rate-limited", statusCode: error.status };
    }
    if (error.status === 409) {
      return { failureKind: "business-conflict", statusCode: error.status };
    }
    if (error.status >= 400 && error.status < 500) {
      return { failureKind: "request-rejected", statusCode: error.status };
    }
    return { failureKind: "server-error", statusCode: error.status };
  }

  return { failureKind: "network-or-client-error", statusCode: null };
}

function getTwoSeaterLimitPayload(error: unknown) {
  if (
    !(error instanceof SupabaseApiError) ||
    error.code !== TWO_SEATER_LIMIT_ERROR_CODE
  ) {
    return null;
  }

  return error.details as TwoSeaterLimitErrorPayload;
}

type ZeroValueCompletionResponse = {
  booking?: DemoBooking;
  error?: string;
  status?: "already_confirmed" | "confirmed" | string;
  ticketCode?: string;
};

type PromoValidationPreview = {
  code: string | null;
  description: string | null;
  discountAmount: number;
  status: string;
};

type ManualCheckoutStaffResponse = {
  staff?: {
    operationalAuthority?: boolean;
    name: string;
    permissions?: string[];
    role: string;
  };
};

type ManualPaymentLinkResult = {
  bookingReference: string;
  canSend: boolean;
  paymentUrl: string;
  token: string;
};

type ManualPaymentLinkApiResponse = {
  canSend?: boolean;
  error?: string;
  paymentUrl?: string;
  token?: string;
};

type TicketPayload = {
  activeTicket: GuestTicket;
  booking: DemoBooking;
  show: DemoShow | null;
  tableColour: {
    background: string;
    border: string;
    label: string;
  };
  venueSettings: DemoVenueSettings;
};

type EntryLocationKey = "cape-town" | "johannesburg";

type PostPaymentStatus =
  | "idle"
  | "confirming"
  | "timeout"
  | "cancelled"
  | "failed";

type BookingStatusLookupRow = {
  amount_paid?: number;
  balance_outstanding?: number;
  booking_reference: string;
  booking_status: string;
  guest_count?: number;
  notes?: string | null;
  payment_status: string;
  total_amount?: number;
};

const bookingMetadataPrefix = "__zingara_booking_meta__:";

function parseReturnedBooking(
  row: BookingStatusLookupRow,
): DemoBooking | null {
  if (!row.notes?.startsWith(bookingMetadataPrefix)) {
    return null;
  }

  try {
    return JSON.parse(
      row.notes.slice(bookingMetadataPrefix.length),
    ) as DemoBooking;
  } catch {
    return null;
  }
}

function getPlatformTicketUrl(reference: string) {
  const ticketUrl = getTicketUrl(reference);

  if (typeof window === "undefined") {
    return ticketUrl;
  }

  const returnTo =
    `${window.location.pathname}${window.location.search}${window.location.hash}` ||
    "/book";
  const contextualTicketUrl = new URL(ticketUrl, window.location.origin);

  contextualTicketUrl.searchParams.set("returnTo", returnTo);

  return `${contextualTicketUrl.pathname}${contextualTicketUrl.search}`;
}

function submitPayFastCheckoutForm(
  actionUrl: string,
  fields: NonNullable<PayFastCheckoutResponse["fields"]>,
) {
  const form = document.createElement("form");

  form.action = actionUrl;
  form.method = "POST";
  form.style.display = "none";

  for (const [name, value] of Object.entries(fields)) {
    if (value === null || value === undefined || value === "") {
      continue;
    }

    const input = document.createElement("input");

    input.name = name;
    input.type = "hidden";
    input.value = String(value);
    form.appendChild(input);
  }

  document.body.appendChild(form);
  form.submit();
}

const calendarWeekdays = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const calendarMonths = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function getCurrentCalendarMonth() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    month: "2-digit",
    timeZone: "Africa/Johannesburg",
    year: "numeric",
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;

  return year && month
    ? `${year}-${month}`
    : new Date().toISOString().slice(0, 7);
}
const bookingCalendarStatusOrder = [
  "special-event",
  "full-show-buyout",
  "active",
  "sold-out",
  "blackout",
  "venue-closure",
  "unavailable",
] as const;
type BookingCalendarStatus =
  (typeof bookingCalendarStatusOrder)[number];
const bookingCalendarStatusLabels: Record<
  BookingCalendarStatus,
  string
> = {
  active: "Available",
  blackout: "Buyout",
  "sold-out": "Sold Out",
  "special-event": "Unavailable",
  "full-show-buyout": "Buyout",
  unavailable: "Unavailable",
  "venue-closure": "Venue Closed",
};
const bookingCalendarStatusClasses: Record<
  BookingCalendarStatus,
  string
> = {
  active:
    "border-[#D8C36A]/45 bg-[#1A1208] text-[#F2D66C] hover:scale-[1.03] hover:border-[#F2D66C]",
  blackout:
    "border-sky-300/35 bg-sky-950/25 text-sky-200",
  "sold-out":
    "border-red-300/35 bg-red-950/25 text-red-200",
  "special-event":
    "cursor-not-allowed border-white/10 bg-zinc-900/60 text-zinc-500",
  "full-show-buyout":
    "border-sky-300/35 bg-sky-950/25 text-sky-200",
  unavailable:
    "cursor-not-allowed border-white/10 bg-zinc-900/60 text-zinc-500",
  "venue-closure":
    "border-zinc-500/35 bg-zinc-900/65 text-zinc-400",
};
const bookingCalendarLegend = ([
  "active",
  "sold-out",
  "full-show-buyout",
  "venue-closure",
] as const).map(
  (status) => ({
    label:
      status === "venue-closure"
        ? "Venue Closure"
        : bookingCalendarStatusLabels[status],
    status,
  }),
);
const boothsHotspotPath =
  "M198.92 0a198.92 198.92 0 1 0 0 397.84a198.92 198.92 0 1 0 0 -397.84ZM198.06 34.72a164.17 164.17 0 1 0 0 328.34a164.17 164.17 0 1 0 0 -328.34Z";
const middleRingHotspotPath =
  "M198.06 34.72a164.17 164.17 0 1 0 0 328.34a164.17 164.17 0 1 0 0 -328.34ZM306.52,199.47c0,60.04-48.67,108.71-108.71,108.71-56.45,0-102.86-43.03-108.2-98.09h83.19c.04.1.09.21.13.31,4.21,9.56,13.76,16.23,24.87,16.23,15,0,27.17-12.16,27.17-27.17s-12.16-27.17-27.17-27.17c-11,0-20.48,6.54-24.74,15.94h-83.4c5.62-54.77,51.89-97.49,108.14-97.49,60.04,0,108.71,48.67,108.71,108.71Z";
const elevatedStageHotspotPath =
  "M13.85,271.31l-.63-1.53C1.52,238.98-2.65,204.94,2.45,170.35c2.14-14.52,5.81-28.48,10.84-41.73l.56-1.16,84.1,32.31,72.38,14.46,25.97-14.57,36.11,12.67,5.07,30.41-4.43,26.61-43.98,7.47-19.18-25.54L13.85,271.31l84.1-32.31";
const goldenCircleHotspotPath =
  "M306.52,199.47c0,60.04-48.67,108.71-108.71,108.71-56.45,0-102.86-43.03-108.2-98.09h83.19c.04.1.09.21.13.31,4.21,9.56,13.76,16.23,24.87,16.23,15,0,27.17-12.16,27.17-27.17s-12.16-27.17-27.17-27.17c-11,0-20.48,6.54-24.74,15.94h-83.4c5.62-54.77,51.89-97.49,108.14-97.49,60.04,0,108.71,48.67,108.71,108.71Z";
const royalBalconyUpperHotspotPath =
  "M333.81,52.73c33.78,31.18,56.73,73.92,62.56,121.95h77.59V52.73h-140.15Z";
const royalBalconyLowerHotspotPath =
  "M390.95,250.95c-13.84,51.19-47.58,94.2-92.43,120.19h175.44v-120.19h-83Z";

function getRemainingSeats(
  option: SeatingOption,
  occupiedSeats: number,
  settings: DemoVenueSettings = defaultVenueSettings,
  authoritativeRemainingSeats?: number,
) {
  if (Number.isFinite(authoritativeRemainingSeats)) {
    return Math.max(Math.trunc(authoritativeRemainingSeats ?? 0), 0);
  }
  return getRemainingVenueSeatsForZone(option, occupiedSeats, settings);
}

function isAvailableForBooking(
  option: SeatingOption,
  guests: number,
  occupiedSeats = 0,
  settings: DemoVenueSettings = defaultVenueSettings,
  isInternalCorporate = false,
  isPublicSalesOpen = true,
  authoritativeRemainingSeats?: number,
  venue?: string | null,
  operationalAuthority = false,
) {
  const guestLimits = isInternalCorporate
    ? option
    : getSeatingBookingLimit(settings, venue, option.id);

  return getBookingSeatingEligibility({
    isInternalCorporate,
    isPublicSalesOpen: isInternalCorporate || isPublicSalesOpen,
    maxGuests: operationalAuthority ? 19 : guestLimits.maxGuests,
    minGuests: operationalAuthority ? 1 : guestLimits.minGuests,
    partySize: guests,
    remainingSeats: getRemainingSeats(
      option,
      occupiedSeats,
      settings,
      authoritativeRemainingSeats,
    ),
    supportsMultiTableFulfilment: isInternalCorporate && supportsMultiTableBookingFulfilment(option.id),
  }).isAvailable;
}

function getAvailabilityState(
  option: SeatingOption,
  guests: number,
  occupiedSeats: number,
  settings: DemoVenueSettings = defaultVenueSettings,
  isInternalCorporate = false,
  hasExplicitTableAssignment = false,
  isPublicSalesOpen = true,
  authoritativeRemainingSeats?: number,
  venue?: string | null,
  operationalAuthority = false,
) {
  const remainingSeats = getRemainingSeats(
    option,
    occupiedSeats,
    settings,
    authoritativeRemainingSeats,
  );
  const guestLimits = isInternalCorporate
    ? option
    : getSeatingBookingLimit(settings, venue, option.id);
  const baseEligibility = getBookingSeatingEligibility({
    hasExplicitTableAssignment,
    isInternalCorporate,
    isPublicSalesOpen: isInternalCorporate || isPublicSalesOpen,
    maxGuests: operationalAuthority ? 19 : guestLimits.maxGuests,
    minGuests: operationalAuthority ? 1 : guestLimits.minGuests,
    partySize: guests,
    remainingSeats,
    supportsMultiTableFulfilment: isInternalCorporate && supportsMultiTableBookingFulfilment(option.id),
  });
  const isLimited =
    baseEligibility.isAvailable && remainingSeats <= Math.max(guests * 2, 6);
  const eligibility = getBookingSeatingEligibility({
    hasExplicitTableAssignment,
    isInternalCorporate,
    isPublicSalesOpen: isInternalCorporate || isPublicSalesOpen,
    isLimited,
    maxGuests: operationalAuthority ? 19 : guestLimits.maxGuests,
    minGuests: operationalAuthority ? 1 : guestLimits.minGuests,
    partySize: guests,
    remainingSeats,
    supportsMultiTableFulfilment: isInternalCorporate && supportsMultiTableBookingFulfilment(option.id),
  });

  return {
    ...eligibility,
    isLimited,
    remainingSeats,
  };
}

async function createBookingReference() {
  const response = await fetch("/api/bookings/reference", {
    cache: "no-store",
    headers: { Accept: "application/json" },
    method: "POST",
  });
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    reference?: string;
  };

  if (
    !response.ok ||
    !payload.reference ||
    !isShortBookingReference(payload.reference)
  ) {
    throw new Error(
      payload.error ?? "Booking reference could not be generated.",
    );
  }

  return payload.reference;
}

function getCurrencyCents(value: number) {
  return Math.round(Math.max(Number(value) || 0, 0) * 100);
}

function formatCurrency(amount: number) {
  const normalized = toCurrencyAmount(amount);
  return `R${normalized.toLocaleString("en-US", {
    maximumFractionDigits: 2,
    minimumFractionDigits: Number.isInteger(normalized) ? 0 : 2,
  })}`;
}

function getMonthKey(dateValue: string) {
  const [year = "2026", month = "01"] = dateValue.split("-");

  return `${year}-${month.padStart(2, "0")}`;
}

function getMonthParts(monthKey: string) {
  const [year, month] = monthKey.split("-").map(Number);

  return {
    monthIndex: month - 1,
    year,
  };
}

function getCalendarMonthLabel(monthKey: string) {
  const { monthIndex, year } = getMonthParts(monthKey);

  return `${calendarMonths[monthIndex] ?? "Show Month"} ${year}`;
}

function shiftMonth(monthKey: string, offset: number) {
  const { monthIndex, year } = getMonthParts(monthKey);
  const date = new Date(Date.UTC(year, monthIndex + offset, 1));

  return `${date.getUTCFullYear()}-${String(
    date.getUTCMonth() + 1,
  ).padStart(2, "0")}`;
}

function getCalendarDays(monthKey: string) {
  const { monthIndex, year } = getMonthParts(monthKey);
  const firstDay = new Date(Date.UTC(year, monthIndex, 1));
  const daysInMonth = new Date(
    Date.UTC(year, monthIndex + 1, 0),
  ).getUTCDate();
  const leadingBlankDays = firstDay.getUTCDay();

  return [
    ...Array.from({ length: leadingBlankDays }, () => ""),
    ...Array.from({ length: daysInMonth }, (_, index) => {
      const day = index + 1;

      return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(
        day,
      ).padStart(2, "0")}`;
    }),
  ];
}

function getDateDisplay(dateValue: string) {
  if (!dateValue) {
    return "Select a show date";
  }

  const [year, month, day] = dateValue.split("-");
  const monthName = calendarMonths[Number(month) - 1] ?? month;

  return `${monthName} ${Number(day)}, ${year}`;
}

function getGuestShowStatus(
  show: DemoShow,
  exposeOperationalStatus = false,
): BookingCalendarStatus {
  if (show.fullShowBuyout) return "full-show-buyout";
  const status = show.operationalStatus ?? "active";

  if (status === "blackout" || status === "special-event") {
    return exposeOperationalStatus ? status : "unavailable";
  }

  if (
    status === "sold-out" ||
    status === "venue-closure"
  ) {
    return status;
  }

  return "active";
}

function isGuestVisibleShow(show: DemoShow) {
  const status = show.operationalStatus ?? "active";

  return (
    !show.archivedAt &&
    isShowPubliclyVisible(status)
  );
}

function isGuestBookableShow(show: DemoShow | undefined) {
  if (!show || !isGuestVisibleShow(show) || show.fullShowBuyout) {
    return false;
  }

  const status = show.operationalStatus ?? "active";

  return isShowPubliclyBookable(status);
}

function isStaffBookableShow(show: DemoShow | undefined) {
  return Boolean(
    show &&
      !show.archivedAt &&
      isShowStaffBookable(show.operationalStatus ?? "active"),
  );
}

function getEntryLocationLabel(location: EntryLocationKey | null) {
  return location === "johannesburg" ? "Johannesburg" : "Cape Town";
}

function getShowVenueKey(show: DemoShow | undefined): EntryLocationKey | null {
  return normalizeShowLocation(show?.location ?? show?.venueName);
}

function getShowTimeValue(show: DemoShow) {
  return new Date(
    `${show.date}T${getSouthAfricaShowTime(show) || show.time || "00:00"}`,
  ).getTime();
}

function getDateCalendarStatus(
  showsForDate: DemoShow[],
  exposeOperationalStatuses = false,
): BookingCalendarStatus | undefined {
  const visibleShows = showsForDate.filter(isGuestVisibleShow);

  return bookingCalendarStatusOrder.find((status) =>
    visibleShows.some(
      (show) =>
        getGuestShowStatus(show, exposeOperationalStatuses) === status,
    ),
  );
}

function getCompactDateDisplay(dateValue: string) {
  if (!dateValue) {
    return "";
  }

  const [year, month, day] = dateValue.split("-");

  return `${day}/${month}/${year.slice(-2)}`;
}

function getCompactCustomerName(name: string) {
  const nameParts = name.trim().split(/\s+/).filter(Boolean);

  if (nameParts.length <= 1) {
    return nameParts[0] ?? "";
  }

  return `${nameParts[0]} ${nameParts[nameParts.length - 1][0]}.`;
}

function getBookingInstallState() {
  if (typeof window === "undefined") {
    return {
      isAndroid: false,
      isIOS: false,
      isStandalone: false,
    };
  }

  const navigatorWithStandalone = window.navigator as Navigator & {
    standalone?: boolean;
  };
  const userAgent = window.navigator.userAgent;
  const isIOS =
    /iPad|iPhone|iPod/.test(userAgent) ||
    (window.navigator.platform === "MacIntel" &&
      window.navigator.maxTouchPoints > 1);

  return {
    isAndroid: /Android/i.test(userAgent),
    isIOS,
    isStandalone:
      window.matchMedia("(display-mode: standalone)").matches ||
      navigatorWithStandalone.standalone === true,
  };
}

export default function BookingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolvedSearchParams = use(searchParams);
  const guidedTrainingParam = resolvedSearchParams.guidedTraining;
  const guidedTrainingModuleId =
    typeof guidedTrainingParam === "string" &&
    isGuidedTrainingModuleId(guidedTrainingParam)
      ? guidedTrainingParam
      : null;
  const [shows, setShows] = useState<DemoShow[]>([]);
  const [showLoadStatus, setShowLoadStatus] = useState<
    "loading" | "success" | "error"
  >("loading");
  const [showLoadRetryToken, setShowLoadRetryToken] = useState(0);
  const [venueSettings, setVenueSettings] = useState(
    guidedTrainingModuleId ? guidedTrainingVenueSettings : defaultVenueSettings,
  );
  const [selectedEntryLocation, setSelectedEntryLocation] =
    useState<EntryLocationKey | null>(null);
  const [selectedShowId, setSelectedShowId] = useState("");
  const [selectedShowDate, setSelectedShowDate] = useState("");
  const [calendarMonth, setCalendarMonth] = useState(getCurrentCalendarMonth);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [isBackToTopVisible, setIsBackToTopVisible] = useState(false);
  const [activeBookingStep, setActiveBookingStep] = useState(0);
  const [partySize, setPartySize] = useState(2);
  const [selectedZone, setSelectedZone] =
    useState<SeatingOption | null>(null);
  const [previewSeatingZone, setPreviewSeatingZone] =
    useState<SeatingOption | null>(null);
  const [isConfirmationOpen, setIsConfirmationOpen] =
    useState(false);
  const [customerInfo, setCustomerInfo] =
    useState<CustomerInfo>({
      name: "",
      email: "",
      phone: "",
    });
  const [attendingGuestName, setAttendingGuestName] = useState<string | undefined>();
  const [customerNotes, setCustomerNotes] = useState("");
  const [operationalAuthority, setOperationalAuthority] = useState(false);
  const [secretGuestListShowId, setSecretGuestListShowId] = useState("");
  const [secretGuestListEnabled, setSecretGuestListEnabled] = useState(false);
  const [bookingReference, setBookingReference] =
    useState<string | null>(null);
  const [allocatedTableNumber, setAllocatedTableNumber] =
    useState<string | null>(null);
  const [ticketDownloadStatus, setTicketDownloadStatus] = useState("");
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isIOSDevice, setIsIOSDevice] = useState(false);
  const [isStandaloneApp, setIsStandaloneApp] = useState(false);
  const [showTicketReadyPrompt, setShowTicketReadyPrompt] =
    useState(true);
  const [installPromptStatus, setInstallPromptStatus] = useState("");
  const [bookingUpdatesStatus, setBookingUpdatesStatus] = useState("");
  const [paymentOption, setPaymentOption] =
    useState<PaymentOption>("full");
  const [paymentRedirectStatus, setPaymentRedirectStatus] = useState("");
  const [twoSeaterLimitNotice, setTwoSeaterLimitNotice] = useState<{
    alternatives: TwoSeaterAlternativeShow[];
    canOverride: boolean;
    message: string;
    retryAction: "checkout" | "corporate-invoice" | "payment-link";
  } | null>(null);
  const [twoSeaterOverrideReason, setTwoSeaterOverrideReason] = useState("");
  const [restrictedShowApprovalReason, setRestrictedShowApprovalReason] =
    useState("");
  const [customerValidationErrors, setCustomerValidationErrors] =
    useState<BookingCreateFieldErrors>({});
  const [postPaymentStatus, setPostPaymentStatus] =
    useState<PostPaymentStatus>("idle");
  const [postPaymentBookingReference, setPostPaymentBookingReference] =
    useState("");
  const [isPayFastRedirecting, setIsPayFastRedirecting] =
    useState(false);
  const [manualCheckoutRole, setManualCheckoutRole] = useState<
    "box-office-manager" | "none" | "staff" | "super-admin"
  >(guidedTrainingModuleId ? "box-office-manager" : "none");
  const [staffPricingMode, setStaffPricingMode] = useState<
    "complimentary" | "friends-family" | "standard"
  >("standard");
  const [complimentaryCategory, setComplimentaryCategory] =
    useState<ComplimentaryBookingCategory | null>(null);
  const [guestAllocationMode, setGuestAllocationMode] = useState(false);
  const [guestAllocationDraft, setGuestAllocationDraft] = useState<
    BookingGuestAllocationDraft[]
  >([]);
  const initialCalendarBookingContext = useMemo(() => {
    const candidate: CalendarBookingLockContext = {
      expectedDate:
        typeof resolvedSearchParams.expectedDate === "string"
          ? resolvedSearchParams.expectedDate
          : "",
      expectedLocation:
        typeof resolvedSearchParams.expectedLocation === "string"
          ? resolvedSearchParams.expectedLocation
          : "",
      expectedTime:
        typeof resolvedSearchParams.expectedTime === "string"
          ? resolvedSearchParams.expectedTime
          : "",
      lockId:
        typeof resolvedSearchParams.showLockId === "string"
          ? resolvedSearchParams.showLockId
          : "",
      sessionId:
        typeof resolvedSearchParams.showLockSession === "string"
          ? resolvedSearchParams.showLockSession
          : "",
      showReference:
        typeof resolvedSearchParams.showId === "string"
          ? resolvedSearchParams.showId
          : "",
    };

    return hasValidCalendarBookingContext(candidate) ? candidate : null;
  }, [
    resolvedSearchParams.expectedDate,
    resolvedSearchParams.expectedLocation,
    resolvedSearchParams.expectedTime,
    resolvedSearchParams.showId,
    resolvedSearchParams.showLockId,
    resolvedSearchParams.showLockSession,
  ]);
  const [alternativeCalendarBookingContext, setAlternativeCalendarBookingContext] =
    useState<CalendarBookingLockContext | null>(null);
  const calendarBookingContext =
    alternativeCalendarBookingContext ?? initialCalendarBookingContext;
  const calendarBookingType: "corporate" | "standard" =
    resolvedSearchParams.bookingType === "corporate" ? "corporate" : "standard";
  const [calendarLockStatus, setCalendarLockStatus] = useState("");
  const [corporateCompany, setCorporateCompany] = useState("");
  const [corporatePaymentBasis, setCorporatePaymentBasis] = useState<
    "online" | CorporateInvoicePaymentBasis
  >("online");
  const [corporateOutstandingAmount, setCorporateOutstandingAmount] =
    useState("");
  const [customerMatches, setCustomerMatches] = useState<CustomerLookupRow[]>([]);
  const [selectedExistingCustomerId, setSelectedExistingCustomerId] =
    useState<string | null>(null);
  const [isManualPaymentLinkCreating, setIsManualPaymentLinkCreating] =
    useState(false);
  const [isManualPaymentLinkSending, setIsManualPaymentLinkSending] =
    useState(false);
  const [manualPaymentLinkResult, setManualPaymentLinkResult] =
    useState<ManualPaymentLinkResult | null>(null);
  const [manualPaymentLinkStatus, setManualPaymentLinkStatus] = useState("");
  const [manualPaymentLinkBookingReference, setManualPaymentLinkBookingReference] =
    useState("");
  const [customPricedTemporaryTables, setCustomPricedTemporaryTables] =
    useState<CustomPricedTemporaryTable[]>([]);
  const [selectedTemporaryTableId, setSelectedTemporaryTableId] = useState("");
  const [temporaryTablePricingStatus, setTemporaryTablePricingStatus] =
    useState("");
  const [hasAcceptedBookingTerms, setHasAcceptedBookingTerms] =
    useState(false);
  const [hasAcknowledgedAgePolicy, setHasAcknowledgedAgePolicy] =
    useState(false);
  const [promoCodeInput, setPromoCodeInput] = useState("");
  const [promoValidationPreview, setPromoValidationPreview] =
    useState<PromoValidationPreview | null>(null);
  const [isPromoValidationLoading, setIsPromoValidationLoading] =
    useState(false);
  const [addonCatalogue, setAddonCatalogue] = useState<BookingAddon[]>([]);
  const [selectedAddons, setSelectedAddons] = useState<BookingAddon[]>([]);
  const [canCustomPriceAddons, setCanCustomPriceAddons] = useState(false);
  const [canSetCorporateBarTab, setCanSetCorporateBarTab] = useState(false);
  const [occupiedSeatsByZone, setOccupiedSeatsByZone] = useState<
    Partial<Record<SeatingZone["id"], number>>
  >({});
  const [publicSalesOpenByZone, setPublicSalesOpenByZone] = useState<
    Partial<Record<SeatingZone["id"], boolean>>
  >({});
  const [remainingSeatsByZone, setRemainingSeatsByZone] = useState<
    Partial<Record<SeatingZone["id"], number>>
  >({});
  const confirmedSectionRef = useRef<HTMLElement | null>(null);
  const trackedTelemetryEventsRef = useRef<Set<string>>(new Set());
  const showLoadRequestRef = useRef(0);
  const hasScrolledToConfirmedRef = useRef(false);
  const trainingWorkflowRestoredRef = useRef(false);
  const venueConfig = venueSettings;
  const enabledSeatingZones = getEnabledSeatingZones(venueConfig);
  const enabledSeatingZoneIds = enabledSeatingZones.map((zone) => zone.id).join(",");
  const maximumCorporateGuestCount = getConfiguredVenueGuestCapacity(venueConfig);
  const isLockedCalendarCheckout = Boolean(calendarBookingContext);
  const isCorporateCalendarCheckout =
    isLockedCalendarCheckout && calendarBookingType === "corporate";
  const isCorporateInvoiceOutstanding =
    isCorporateCalendarCheckout &&
    corporatePaymentBasis === "invoice-outstanding";
  const isCorporateInvoicePaid =
    isCorporateCalendarCheckout && corporatePaymentBasis === "invoice-paid";
  const isCorporateInvoice =
    isCorporateInvoiceOutstanding || isCorporateInvoicePaid;

  useEffect(() => {
    if (!guidedTrainingModuleId || trainingWorkflowRestoredRef.current || showLoadStatus !== "success") {
      return;
    }
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(`zingara-guided-training:booking:${guidedTrainingModuleId}`) ?? "null",
      ) as {
        activeBookingStep?: number;
        corporateCompany?: string;
        corporatePaymentBasis?: "online" | CorporateInvoicePaymentBasis;
        customerInfo?: CustomerInfo;
        isConfirmationOpen?: boolean;
        partySize?: number;
        paymentOption?: PaymentOption;
        selectedZoneId?: string;
        staffPricingMode?: "complimentary" | "friends-family" | "standard";
      } | null;
      if (!saved) {
        trainingWorkflowRestoredRef.current = true;
        return;
      }
      const restoredZone = enabledSeatingZones.find((zone) => zone.id === saved.selectedZoneId) ?? null;
      const frame = window.requestAnimationFrame(() => {
        setSelectedShowDate(guidedTrainingSyntheticShow.date);
        setSelectedShowId(guidedTrainingSyntheticShow.id);
        setSelectedEntryLocation("johannesburg");
        setPartySize(saved.partySize ?? 2);
        setSelectedZone(restoredZone);
        setPreviewSeatingZone(null);
        setCustomerInfo(saved.customerInfo ?? { name: "", email: "", phone: "" });
        setCorporateCompany(saved.corporateCompany ?? "");
        setCorporatePaymentBasis(saved.corporatePaymentBasis ?? "online");
        setPaymentOption(saved.paymentOption ?? "full");
        setStaffPricingMode(saved.staffPricingMode ?? "standard");
        setIsConfirmationOpen(Boolean(saved.isConfirmationOpen));
        setActiveBookingStep(Math.min(4, Math.max(1, saved.activeBookingStep ?? 1)));
        trainingWorkflowRestoredRef.current = true;
      });
      return () => window.cancelAnimationFrame(frame);
    } catch {
      sessionStorage.removeItem(`zingara-guided-training:booking:${guidedTrainingModuleId}`);
    }
  // enabledSeatingZoneIds is the stable signature for the derived zone list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabledSeatingZoneIds, guidedTrainingModuleId, showLoadStatus]);

  useEffect(() => {
    if (!guidedTrainingModuleId || !trainingWorkflowRestoredRef.current) return;
    sessionStorage.setItem(
      `zingara-guided-training:booking:${guidedTrainingModuleId}`,
      JSON.stringify({
        activeBookingStep,
        corporateCompany,
        corporatePaymentBasis,
        customerInfo,
        isConfirmationOpen,
        partySize,
        paymentOption,
        selectedZoneId: selectedZone?.id ?? "",
        staffPricingMode,
      }),
    );
  }, [activeBookingStep, corporateCompany, corporatePaymentBasis, customerInfo, guidedTrainingModuleId, isConfirmationOpen, partySize, paymentOption, selectedZone?.id, staffPricingMode]);

  useEffect(() => {
    if (!guidedTrainingModuleId) return;
    const navigate = (event: Event) => {
      const detail = (event as CustomEvent<{ controlId?: string; restart?: boolean }>).detail;
      const controlId = detail?.controlId ?? "";
      if (detail?.restart) {
        sessionStorage.removeItem(`zingara-guided-training:booking:${guidedTrainingModuleId}`);
        return;
      }
      setIsConfirmationOpen(controlId === "training-booking-terms" || controlId === "training-booking-confirm");
      if (controlId === "training-booking-guests") {
        setActiveBookingStep(1);
        setPreviewSeatingZone(null);
      } else if (controlId.startsWith("training-booking-zone")) {
        setActiveBookingStep(2);
        setPreviewSeatingZone(
          controlId === "training-booking-zone-confirm" ? selectedZone : null,
        );
      } else if (controlId === "training-booking-details-open") {
        setActiveBookingStep(2);
        setPreviewSeatingZone(null);
      } else if (controlId === "training-booking-details") {
        setActiveBookingStep(3);
        setPreviewSeatingZone(null);
      } else if (
        controlId === "training-booking-rate" ||
        controlId === "training-booking-payment-option" ||
        controlId === "training-booking-review" ||
        controlId === "training-booking-terms" ||
        controlId === "training-booking-confirm"
      ) {
        setActiveBookingStep(4);
        setPreviewSeatingZone(null);
      }
    };
    window.addEventListener("zingara-guided-training-navigate", navigate);
    return () => window.removeEventListener("zingara-guided-training-navigate", navigate);
  }, [guidedTrainingModuleId, selectedZone]);

  useEffect(() => {
    if (selectedZone && !enabledSeatingZones.some((zone) => zone.id === selectedZone.id)) {
      setSelectedZone(null);
    }
    if (
      previewSeatingZone &&
      !enabledSeatingZones.some((zone) => zone.id === previewSeatingZone.id)
    ) {
      setPreviewSeatingZone(null);
    }
  }, [enabledSeatingZoneIds, previewSeatingZone, selectedZone]);

  const selectedShow = shows.find(
    (show) => show.id === selectedShowId,
  );
  const secretGuestListShow = shows.find(
    (show) => show.id === secretGuestListShowId,
  );
  const dietaryOrderingState = selectedShow
    ? getDietaryAddonOrderingState({
        date: selectedShow.date,
        time: selectedShow.time,
      })
    : null;
  const unavailableDietaryReasonById =
    dietaryOrderingState && !dietaryOrderingState.isOrderable
      ? Object.fromEntries(
          restrictedDietaryAddonIds.map((id) => [id, dietaryAddonCutoffMessage]),
        )
      : {};
  const dietaryAddonsUnavailable = Boolean(
    dietaryOrderingState && !dietaryOrderingState.isOrderable,
  );
  const internalShowDecision = getInternalShowBookingDecision({
    hasActiveBuyout: Boolean(selectedShow?.fullShowBuyout),
    status: selectedShow?.operationalStatus,
  });
  const canApproveRestrictedShow =
    manualCheckoutRole === "box-office-manager" ||
    manualCheckoutRole === "super-admin";
  const restrictedShowApprovalReady =
    operationalAuthority || !internalShowDecision.requiresManagementApproval ||
    (canApproveRestrictedShow &&
      isInternalShowApprovalReasonValid(restrictedShowApprovalReason));
  const requiresFullPayment = isFullPaymentOnlyPolicy(
    selectedShow?.customPricing,
  );
  const publicDepositOnly = manualCheckoutRole === "none" && !isCorporateCalendarCheckout && !bookingReference && !requiresFullPayment;
  const effectivePaymentOption = publicDepositOnly ? "deposit" : paymentOption;
  useEffect(() => {
    if (!requiresFullPayment) return;
    setPaymentOption("full");
    setStaffPricingMode((current) =>
      current === "complimentary" ? "standard" : current,
    );
    setComplimentaryCategory(null);
  }, [requiresFullPayment]);
  const getDisplayedZonePrice = (zone: SeatingZone) =>
    resolveShowZonePrice({
      defaultPrice: getConfiguredZonePrice(venueConfig, zone),
      show: selectedShow,
      zoneId: zone.id,
    });
  const configuredZonePrice = selectedZone
    ? getDisplayedZonePrice(selectedZone)
    : 0;
  const selectedTemporaryTable = customPricedTemporaryTables.find(
    (table) => table.id === selectedTemporaryTableId,
  );
  const friendsAndFamilyConfiguration = selectedEntryLocation
    ? venueConfig.operationalSettings.friendsAndFamily[selectedEntryLocation]
    : null;
  const canUseFriendsAndFamily =
    (manualCheckoutRole === "box-office-manager" ||
      manualCheckoutRole === "super-admin") &&
    Boolean(friendsAndFamilyConfiguration?.enabled) &&
    Number(friendsAndFamilyConfiguration?.ratePerPerson) > 0;
  const isFriendsAndFamily =
    canUseFriendsAndFamily && staffPricingMode === "friends-family";
  const isComplimentary =
    !requiresFullPayment &&
    manualCheckoutRole !== "none" &&
    staffPricingMode === "complimentary";
  const parsedGuestAllocations = guestAllocationMode
    ? parseBookingGuestAllocations(guestAllocationDraft, partySize)
    : null;
  const guestAllocationError = guestAllocationMode
    ? validateBookingGuestAllocations(guestAllocationDraft, partySize)
    : "";
  const guestAllocationTotals = parsedGuestAllocations
    ? getGuestAllocationTotals(parsedGuestAllocations)
    : { allocatedPax: 0, complimentaryPax: 0, paidPax: 0 };
  const isMixedAllComplimentary = Boolean(
    guestAllocationMode &&
      parsedGuestAllocations &&
      guestAllocationTotals.paidPax === 0,
  );
  const resolvedComplimentaryCategory = isComplimentary
    ? complimentaryCategory ??
      (isCorporateCalendarCheckout || guidedTrainingModuleId
        ? "standard"
        : null)
    : null;
  const isSettledComplimentary = isComplimentary || isMixedAllComplimentary;
  const selectedZonePricePerPerson = selectedZone
    ? isSettledComplimentary
      ? resolvedComplimentaryCategory
        ? getComplimentaryBookingRate()
        : 0
      : isFriendsAndFamily
      ? Number(friendsAndFamilyConfiguration?.ratePerPerson)
      : getTemporaryTablePricePerPerson({
        configuredZonePrice: getAuthoritativePublicPricePerPerson({
          configuredPrice: configuredZonePrice,
          partySize,
          remainingSeats: selectedShowId
            ? getRemainingSeats(
                selectedZone,
                occupiedSeatsByZone[selectedZone.id] ?? 0,
                venueConfig,
              )
            : undefined,
        }),
        customPricePerPerson:
          manualCheckoutRole !== "none"
            ? selectedTemporaryTable?.customPricePerPerson
            : null,
      })
    : 0;
  const rawAddonsTotal = selectedAddons.reduce(
    (sum, addon) => sum + addon.price,
    0,
  );
  const mixedAllocationFinancials = parsedGuestAllocations
    ? calculateGuestAllocationFinancials({
        addonsTotal: rawAddonsTotal,
        allocations: parsedGuestAllocations,
        depositForZone: (zoneId, allocatedTotal, paidPax) => {
          const zone = seatingZones.find((candidate) => candidate.id === zoneId);
          return zone
            ? calculateConfiguredDeposit(
                venueConfig,
                zone,
                allocatedTotal,
                paidPax,
              )
            : 0;
        },
        discountAmount:
          promoValidationPreview?.status === "valid"
            ? promoValidationPreview.discountAmount
            : 0,
        includeBookingFee: !isCorporateInvoice,
        includeGratuity: isCorporateCalendarCheckout,
        serviceFeeGuestThreshold,
        serviceFeeRate,
        totalPax: partySize,
        zonePrice: (zoneId) => {
          const zone = seatingZones.find((candidate) => candidate.id === zoneId);
          const allocation = parsedGuestAllocations.find(
            (candidate) => candidate.zoneId === zoneId,
          );
          return zone
            ? getAuthoritativePublicPricePerPerson({
                configuredPrice: getDisplayedZonePrice(zone),
                partySize:
                  (allocation?.paidPax ?? 0) +
                  (allocation?.complimentaryPax ?? 0),
                remainingSeats: selectedShowId
                  ? getRemainingSeats(
                      zone,
                      occupiedSeatsByZone[zone.id] ?? 0,
                      venueConfig,
                    )
                  : undefined,
              })
            : 0;
        },
      })
    : null;
  const pricePerPerson =
    mixedAllocationFinancials?.effectivePaidPricePerPerson ??
    selectedZonePricePerPerson;
  const addonsTotal =
    mixedAllocationFinancials?.addonsTotal ??
    (isComplimentary ? 0 : rawAddonsTotal);
  const complimentaryAddonError =
    (isComplimentary || isMixedAllComplimentary) &&
    selectedAddons.some((addon) => addon.price > 0)
      ? "Priced add-ons cannot be included in a complimentary booking. Remove them or choose another pricing mode."
      : "";
  const addonValidationError = selectedAddons.some(
    (addon) =>
      !addon.name.trim() ||
      !Number.isInteger(addon.quantity ?? 1) ||
      (addon.quantity ?? 1) < 1 ||
      !Number.isFinite(addon.unitPrice ?? addon.price) ||
      (addon.unitPrice ?? addon.price) < 0,
  )
    ? "Complete every add-on item name, quantity and unit price before continuing."
    : "";
  const seatingSubtotal =
    mixedAllocationFinancials?.seatingSubtotal ??
    (selectedZone ? pricePerPerson * partySize : 0);
  const subtotal =
    mixedAllocationFinancials?.subtotal ??
    toCurrencyAmount(seatingSubtotal + addonsTotal);
  const appliedPromoCode =
    promoValidationPreview?.status === "valid"
      ? {
          code: promoValidationPreview.code ?? normalizePromoCode(promoCodeInput),
          description:
            promoValidationPreview.description ?? "Promo code accepted",
          discountType: "fixed" as const,
          value: promoValidationPreview.discountAmount,
        }
      : null;
  const discountAmount =
    mixedAllocationFinancials?.discountAmount ??
    (isComplimentary
      ? 0
      : promoValidationPreview?.status === "valid"
        ? promoValidationPreview.discountAmount
        : 0);
  const discountedSubtotal =
    mixedAllocationFinancials?.discountedSubtotal ??
    toCurrencyAmount(Math.max(subtotal - discountAmount, 0));
  const serviceFeeAmount =
    mixedAllocationFinancials?.serviceFeeAmount ??
    (isComplimentary
      ? 0
      : isCorporateCalendarCheckout && partySize >= serviceFeeGuestThreshold
        ? calculateCurrencyPercentage(discountedSubtotal, serviceFeeRate)
        : 0);
  const total =
    mixedAllocationFinancials?.total ??
    toCurrencyAmount(discountedSubtotal + serviceFeeAmount);
  const depositPerPerson = selectedZone
    ? getConfiguredZoneDepositAmount(venueConfig, selectedZone)
    : (venueConfig.operationalSettings.defaultDepositAmount ?? 0);
  const depositAmount =
    mixedAllocationFinancials?.depositAmount ??
    (isComplimentary
      ? 0
      : selectedZone
        ? calculateConfiguredDeposit(
            venueConfig,
            selectedZone,
            total,
            partySize,
          )
        : Math.min(total, depositPerPerson * partySize));
  const depositPercentage =
    mixedAllocationFinancials?.depositPercentage ??
    (total > 0 ? (depositAmount / total) * 100 : 100);
  const amountDueNow = isSettledComplimentary || isCorporateInvoice
    ? 0
    : effectivePaymentOption === "deposit" ? depositAmount : total;
  const payFastTransaction =
    calculatePayFastTransactionAmounts(amountDueNow);
  const invoiceOutstandingAmount = corporateOutstandingAmount.trim()
    ? Number(corporateOutstandingAmount)
    : total;
  const balanceDue = isCorporateInvoiceOutstanding
    ? invoiceOutstandingAmount
    : isCorporateInvoicePaid
      ? 0
      : Math.max(total - amountDueNow, 0);
  useEffect(() => {
    if (!selectedShow) {
      setOccupiedSeatsByZone({});
      setPublicSalesOpenByZone({});
      setRemainingSeatsByZone({});
      return;
    }

    if (guidedTrainingModuleId) {
      const capacity = Object.fromEntries(
        enabledSeatingZones.map((zone) => [zone.id, 120]),
      );
      const empty = Object.fromEntries(
        enabledSeatingZones.map((zone) => [zone.id, 0]),
      );
      const open = Object.fromEntries(
        enabledSeatingZones.map((zone) => [zone.id, true]),
      );
      setOccupiedSeatsByZone(empty);
      setPublicSalesOpenByZone(open);
      setRemainingSeatsByZone(capacity);
      return;
    }

    const controller = new AbortController();
    const authoritativeShowId = selectedShow.supabaseId ?? selectedShow.id;

    setOccupiedSeatsByZone({});
    setPublicSalesOpenByZone({});
    setRemainingSeatsByZone({});
    const capacityScope = manualCheckoutRole !== "none"
      ? "operational"
      : "base";
    fetchSupabaseApi<{
      occupiedSeatsByZone?: Partial<Record<SeatingZone["id"], number>>;
      publicSalesOpenByZone?: Partial<Record<SeatingZone["id"], boolean>>;
      remainingSeatsByZone?: Partial<Record<SeatingZone["id"], number>>;
    }>(
      `/api/shows/availability?showId=${encodeURIComponent(authoritativeShowId)}&capacityScope=${capacityScope}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then((payload) => {
        setOccupiedSeatsByZone(payload.occupiedSeatsByZone ?? {});
        setPublicSalesOpenByZone(payload.publicSalesOpenByZone ?? {});
        setRemainingSeatsByZone(payload.remainingSeatsByZone ?? {});
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          console.warn("[Zingara booking] Show availability unavailable", error);
        }
      });

    return () => controller.abort();
  }, [enabledSeatingZoneIds, guidedTrainingModuleId, isCorporateCalendarCheckout, manualCheckoutRole, selectedShow]);

  useEffect(() => {
    const code = normalizePromoCode(promoCodeInput);

    if (!code || !selectedShow || subtotal <= 0) {
      setPromoValidationPreview(null);
      setIsPromoValidationLoading(false);
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      setIsPromoValidationLoading(true);
      fetch("/api/promo-codes/validate", {
        body: JSON.stringify({
          code,
          location: selectedEntryLocation,
          showId: selectedShow.id,
          subtotal,
        }),
        headers: {
          "Content-Type": "application/json",
        },
        method: "POST",
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) {
            throw new Error("Promo validation failed.");
          }

          return (await response.json()) as PromoValidationPreview;
        })
        .then((preview) => {
          setPromoValidationPreview(preview);
        })
        .catch((error) => {
          if (!controller.signal.aborted) {
            console.warn("[Zingara Booking] Promo validation unavailable", error);
            setPromoValidationPreview(null);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setIsPromoValidationLoading(false);
          }
        });
    }, 300);

    return () => {
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, [promoCodeInput, selectedEntryLocation, selectedShow, subtotal]);

  const guestVisibleShows = shows.filter(
    isLockedCalendarCheckout ? isStaffBookableShow : isGuestVisibleShow,
  );
  const locationVisibleShows = selectedEntryLocation
    ? guestVisibleShows.filter(
        (show) => getShowVenueKey(show) === selectedEntryLocation,
      )
    : guestVisibleShows;
  const showDateSet = new Set(
    locationVisibleShows.map((show) => show.date),
  );
  const calendarDays = getCalendarDays(calendarMonth);
  const selectedDateShows = locationVisibleShows.filter(
    (show) => show.date === selectedShowDate,
  );
  const isShowPastPublicCutoff = (show: DemoShow | undefined) => {
    if (!show) return false;
    const location = getShowVenueKey(show);
    if (!location) return false;
    return getPublicBookingCutoff({
      date: show.date,
      location,
      settings: venueConfig,
    }).closed;
  };
  const selectedShowIsBookable = isLockedCalendarCheckout
    ? isStaffBookableShow(selectedShow)
    : isGuestBookableShow(selectedShow) && !isShowPastPublicCutoff(selectedShow);
  const hasBookableSeatingOption =
    selectedShowId &&
    selectedShowIsBookable &&
    seatingZones.some((zone) =>
      isAvailableForBooking(
        zone,
        partySize,
        occupiedSeatsByZone[zone.id] ?? 0,
        venueConfig,
        isCorporateCalendarCheckout,
        manualCheckoutRole !== "none" || publicSalesOpenByZone[zone.id] !== false,
        remainingSeatsByZone[zone.id],
        selectedEntryLocation,
        operationalAuthority,
      ),
    );
  const canJoinWaitlist =
    Boolean(selectedShowId) &&
    selectedShowIsBookable &&
    !hasBookableSeatingOption;
  const selectedShowTimeValue = selectedShow
    ? getShowTimeValue(selectedShow)
    : 0;
  function getRecommendedFutureShow() {
    if (!selectedShow) {
      return undefined;
    }

    return locationVisibleShows
      .filter(
        (show) =>
          show.id !== selectedShow.id &&
          getShowVenueKey(show) === getShowVenueKey(selectedShow) &&
          isGuestBookableShow(show) &&
          getShowTimeValue(show) > selectedShowTimeValue,
      )
      .sort((firstShow, secondShow) => {
        return getShowTimeValue(firstShow) - getShowTimeValue(secondShow);
      })[0];
  }
  const isTrustedManualCheckout = manualCheckoutRole !== "none";
  const isStaffBookingJourney = isTrustedManualCheckout;
  const requiresPublicAgeAcknowledgement = !isTrustedManualCheckout;
  const currentCustomerValidationErrors = validateBookingCreate({
    attendingGuestName,
    bookingSource: isCorporateCalendarCheckout
      ? "corporate-direct"
      : isTrustedManualCheckout
        ? "admin"
        : "online",
    customer: customerInfo,
    isCreate: true,
    isTrustedStaff: isTrustedManualCheckout,
    partySize,
  });
  const customerDetailsComplete =
    Object.keys(currentCustomerValidationErrors).length === 0;
  const selectedZoneHasCapacity = Boolean(
    parsedGuestAllocations
      ? parsedGuestAllocations.every((allocation) => {
          const zone = seatingZones.find(
            (candidate) => candidate.id === allocation.zoneId,
          );
          return Boolean(
            zone &&
              isAvailableForBooking(
                zone,
                allocation.paidPax + allocation.complimentaryPax,
                occupiedSeatsByZone[zone.id] ?? 0,
                venueConfig,
                isCorporateCalendarCheckout,
                true,
                remainingSeatsByZone[zone.id],
                selectedEntryLocation,
                operationalAuthority,
              ),
          );
        })
      : selectedZone &&
          isAvailableForBooking(
            selectedZone,
            partySize,
            occupiedSeatsByZone[selectedZone.id] ?? 0,
            venueConfig,
            isCorporateCalendarCheckout,
            manualCheckoutRole !== "none" ||
              publicSalesOpenByZone[selectedZone.id] !== false,
            remainingSeatsByZone[selectedZone.id],
            selectedEntryLocation,
            operationalAuthority,
          ),
  );
  const complimentarySubmissionEligibility =
    getComplimentarySubmissionEligibility({
      customerDetailsComplete,
      hasAcceptedTerms: hasAcceptedBookingTerms,
      hasAvailableCapacity: selectedZoneHasCapacity,
      hasSelectedCategory: Boolean(resolvedComplimentaryCategory),
      hasSelectedShow: Boolean(selectedShow),
      hasSelectedZone: Boolean(selectedZone),
      isBookingSubmitting: isPayFastRedirecting,
      isShowLockReady:
        !isLockedCalendarCheckout || calendarLockStatus === "SHOW READY ✓",
      isTrustedStaff: isTrustedManualCheckout,
      requiresCategory: isComplimentary,
    });
  const corporateInvoiceFinancialError = isCorporateInvoice
    ? validateCorporateInvoiceFinancials({
        amountPaid: isCorporateInvoicePaid ? total : 0,
        balanceDue,
        corporateInvoiceOutstandingAmount: isCorporateInvoicePaid
          ? 0
          : invoiceOutstandingAmount,
        corporatePaymentBasis,
        paymentStatus: isCorporateInvoicePaid
          ? "fully-paid"
          : "pending-payment",
        source: "corporate-direct",
        status: isCorporateInvoicePaid ? "confirmed" : "pending-payment",
        totalPrice: total,
      })
    : null;
  const corporateInvoiceSubmissionAllowed =
    isCorporateInvoice &&
    complimentarySubmissionEligibility.allowed &&
    !corporateInvoiceFinancialError &&
    !addonValidationError &&
    !guestAllocationError;

  const publicBookingGuidance = getPublicBookingGuidance(
    currentCustomerValidationErrors,
  );

  function getCustomerFieldError(
    field: "email" | "name" | "phone",
    customer: CustomerInfo,
  ) {
    return validateBookingCreate({
      bookingSource: isCorporateCalendarCheckout
        ? "corporate-direct"
        : isTrustedManualCheckout
          ? "admin"
          : "online",
      customer,
      isCreate: true,
      isTrustedStaff: isTrustedManualCheckout,
      partySize,
    })[field];
  }

  function updateCustomerField(
    field: "email" | "name" | "phone",
    value: string,
  ) {
    const nextCustomer = { ...customerInfo, [field]: value };
    setCustomerInfo(nextCustomer);
    setSelectedExistingCustomerId(null);

    if (!customerValidationErrors[field]) {
      return;
    }

    const nextError = getCustomerFieldError(field, nextCustomer);
    setCustomerValidationErrors((currentErrors) => {
      const nextErrors = { ...currentErrors };

      if (nextError) {
        nextErrors[field] = nextError;
      } else {
        delete nextErrors[field];
      }

      return nextErrors;
    });
  }

  function validateCustomerField(field: "email" | "name" | "phone") {
    const fieldError = getCustomerFieldError(field, customerInfo);

    setCustomerValidationErrors((currentErrors) => {
      const nextErrors = { ...currentErrors };

      if (fieldError) {
        nextErrors[field] = fieldError;
      } else {
        delete nextErrors[field];
      }

      return nextErrors;
    });
  }

  function validateCheckoutCustomerDetails() {
    const errors = validateBookingCreate({
      attendingGuestName,
      bookingSource: isCorporateCalendarCheckout
        ? "corporate-direct"
        : isTrustedManualCheckout
          ? "admin"
          : "online",
      customer: customerInfo,
      isCreate: true,
      isTrustedStaff: isTrustedManualCheckout,
      partySize,
    });
    const firstError = getFirstBookingCreateError(errors);

    setCustomerValidationErrors(errors);

    if (!firstError) {
      return true;
    }

    setPaymentRedirectStatus(firstError);
    window.requestAnimationFrame(() => {
      const firstInvalidField = (["name", "phone", "email", "attendingGuestName"] as const).find(
        (field) => errors[field],
      );
      const visibleInput = Array.from(
        document.querySelectorAll<HTMLInputElement>(
          `[data-booking-field="${firstInvalidField}"]`,
        ),
      ).find((input) => input.offsetParent !== null);

      visibleInput?.focus();
      visibleInput?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
    return false;
  }
  const showStepSummary = selectedShow
    ? getCompactDateDisplay(selectedShowDate)
    : "";
  const seatingStepSummary = selectedZone ? selectedZone.title : "";
  const mobileSeatingStepSummary = selectedZone ? selectedZone.title : "";
  const paymentStepSummary = bookingReference
    ? isSettledComplimentary
      ? "Complimentary"
      : isCorporateInvoiceOutstanding
        ? `${formatCurrency(invoiceOutstandingAmount)} Awaiting EFT`
        : isCorporateInvoicePaid
          ? "Paid By EFT"
      : effectivePaymentOption === "deposit"
      ? balanceDue > 0
        ? `Deposit Paid · ${formatCurrency(balanceDue)} Outstanding`
        : "Deposit Paid"
      : "Paid"
    : customerDetailsComplete
      ? isCorporateInvoiceOutstanding
        ? `${formatCurrency(invoiceOutstandingAmount)} Outstanding`
        : isCorporateInvoicePaid
          ? "Paid By EFT"
          : `${formatCurrency(amountDueNow)} Due`
      : "";
  const shouldShowInstallOpportunity =
    !isStandaloneApp && (Boolean(installPrompt) || isIOSDevice);
  const activeProgressIndex = bookingReference ? 5 : activeBookingStep;

  function trackTelemetryEventOnce(
    key: string,
    input: Parameters<typeof trackPlatformEvent>[0],
  ) {
    if (guidedTrainingModuleId) {
      return;
    }
    if (trackedTelemetryEventsRef.current.has(key)) {
      return;
    }

    trackedTelemetryEventsRef.current.add(key);
    trackPlatformEvent(input);
  }

  function getTelemetryStage() {
    if (postPaymentStatus === "confirming") {
      return "Awaiting Payment Confirmation";
    }

    if (postPaymentStatus === "cancelled" || postPaymentStatus === "failed") {
      return "PayFast Return";
    }

    if (bookingReference) {
      return "Booking Complete";
    }

    if (isPayFastRedirecting) {
      return "Redirecting to PayFast";
    }

    if (activeBookingStep === 4) {
      return "Checkout";
    }

    if (activeBookingStep === 3) {
      return "Booking Details";
    }

    if (activeBookingStep === 2) {
      return "Selecting Seating";
    }

    if (activeBookingStep === 1) {
      return "Selecting Party Size";
    }

    return selectedEntryLocation ? "Selecting Date" : "Selecting Location";
  }

  const telemetryStage = getTelemetryStage();
  const staffJourneyLabels = isCorporateCalendarCheckout
    ? staffBookingJourneyLabels.corporate
    : staffBookingJourneyLabels.standard;
  const bookingProgressSteps = [
    {
      isActive: activeProgressIndex === 0,
      isComplete: Boolean(selectedShowId),
      label: isStaffBookingJourney ? staffJourneyLabels[0] : "Show",
      summary: showStepSummary,
    },
    {
      isActive: activeProgressIndex === 1,
      isComplete: Boolean(selectedShowId && partySize),
      label: isStaffBookingJourney ? staffJourneyLabels[1] : "Guests",
      summary: selectedShowId
        ? `${partySize} ${partySize === 1 ? "Guest" : "Guests"}`
        : "",
    },
    {
      isActive: activeProgressIndex === 2,
      isComplete: Boolean(selectedZone),
      label: isStaffBookingJourney ? staffJourneyLabels[2] : "Seating",
      mobileSummary: mobileSeatingStepSummary,
      summary: seatingStepSummary,
    },
    {
      isActive: activeProgressIndex === 3,
      isComplete: customerDetailsComplete,
      label: isStaffBookingJourney ? staffJourneyLabels[3] : "Details",
      summary: getCompactCustomerName(customerInfo.name),
    },
    {
      isActive: activeProgressIndex === 4,
      isComplete: Boolean(bookingReference),
      label: isStaffBookingJourney ? staffJourneyLabels[4] : "Payment",
      summary: paymentStepSummary,
    },
    {
      isActive: activeProgressIndex === 5,
      isComplete: Boolean(bookingReference),
      isSuccessSummary: Boolean(bookingReference),
      label: isStaffBookingJourney ? staffJourneyLabels[5] : "Complete",
      summary: bookingReference ?? "",
    },
  ];
  const mobileTimelineOrderClasses = [
    "order-1",
    "order-2",
    "order-3",
    "order-6",
    "order-5",
    "order-4",
  ];
  const staffMobileTimelineOrderClasses = [
    "order-1",
    "order-2",
    "order-3",
    "order-4",
    "order-5",
    "order-6",
  ];

  function canNavigateBookingStep(stepIndex: number) {
    if (stepIndex === 0) {
      return !isLockedCalendarCheckout;
    }

    if (stepIndex === 1) {
      return Boolean(selectedShowId);
    }

    if (stepIndex === 2) {
      return Boolean(selectedShowId && partySize);
    }

    if (stepIndex === 3) {
      return Boolean(selectedZone);
    }

    if (stepIndex === 4) {
      return Boolean(selectedZone && customerDetailsComplete);
    }

    return Boolean(bookingReference);
  }

  function resetBookingProgress() {
    setSelectedZone(null);
    setPreviewSeatingZone(null);
    setIsConfirmationOpen(false);
    setBookingReference(null);
    setAllocatedTableNumber(null);
  }

  function selectShowDate(dateValue: string) {
    if (isLockedCalendarCheckout) return;
    if (!showDateSet.has(dateValue)) {
      return;
    }

    setSelectedShowDate(dateValue);
    setSelectedShowId("");
    setActiveBookingStep(0);
    setIsCalendarOpen(false);
    resetBookingProgress();
  }

  function selectShowTime(showId: string) {
    if (isLockedCalendarCheckout) return;
    const show = shows.find((currentShow) => currentShow.id === showId);

    if (!isGuestBookableShow(show)) {
      return;
    }

    setSelectedShowId(showId);
    setActiveBookingStep(1);
    resetBookingProgress();
  }

  function selectRecommendedShow(show: DemoShow) {
    if (isLockedCalendarCheckout) return;
    setSelectedShowDate(show.date);
    setSelectedShowId(show.id);
    setCalendarMonth(getMonthKey(show.date));
    setActiveBookingStep(2);
    setPreviewSeatingZone(null);
    setIsConfirmationOpen(false);
    setBookingReference(null);
    setAllocatedTableNumber(null);
  }

  function selectTwoSeaterAlternative(alternative: TwoSeaterAlternativeShow) {
    const show = shows.find(
      (candidate) =>
        candidate.id === alternative.id ||
        candidate.supabaseId === alternative.id,
    );

    if (!show) {
      setPaymentRedirectStatus(
        "That performance is no longer available. Refresh the dates and try again.",
      );
      setTwoSeaterLimitNotice(null);
      return;
    }

    setTwoSeaterLimitNotice(null);
    setTwoSeaterOverrideReason("");
    setPaymentRedirectStatus("");

    if (calendarBookingContext) {
      const nextContext = buildAlternativeCalendarBookingContext({
        date: show.date,
        location: alternative.location,
        showReference: show.id,
        time: show.time,
      });

      if (calendarBookingContext.lockId && calendarBookingContext.sessionId) {
        void releaseShowEditLock({
          lockId: calendarBookingContext.lockId,
          reason: "alternative-performance-selected",
          sessionId: calendarBookingContext.sessionId,
        }).catch(() => undefined);
      }

      setAlternativeCalendarBookingContext(nextContext);
      window.history.replaceState(
        window.history.state,
        "",
        buildCalendarBookingHref({
          bookingType: calendarBookingType,
          context: nextContext,
        }),
      );
    }

    const continuation = getTwoSeaterAlternativeContinuation({
      customerDetailsComplete,
      hasSelectedZone: Boolean(selectedZone),
    });
    setSelectedShowDate(show.date);
    setSelectedShowId(show.id);
    setCalendarMonth(getMonthKey(show.date));
    setActiveBookingStep(continuation.activeBookingStep);
    setIsConfirmationOpen(continuation.isConfirmationOpen);
    setBookingReference(null);
    setAllocatedTableNumber(null);
  }

  function selectPartySize(nextPartySize: number) {
    if (!isCorporateCalendarCheckout && isCorporatePartySize(nextPartySize)) {
      window.location.assign(
        `/corporate?guests=${Math.trunc(nextPartySize)}`,
      );
      return;
    }

    setPartySize(nextPartySize);
    setActiveBookingStep((currentStep) =>
      currentStep <= 1 ? 1 : currentStep,
    );
    setIsConfirmationOpen(false);
    setBookingReference(null);
    setAllocatedTableNumber(null);
    setSelectedZone((currentZone) =>
      currentZone &&
      !isAvailableForBooking(
        currentZone,
        nextPartySize,
        occupiedSeatsByZone[currentZone.id] ?? 0,
        venueConfig,
        isCorporateCalendarCheckout,
        manualCheckoutRole !== "none" || publicSalesOpenByZone[currentZone.id] !== false,
        remainingSeatsByZone[currentZone.id],
        selectedEntryLocation,
        operationalAuthority,
      )
        ? null
        : currentZone,
    );
    setPreviewSeatingZone((currentZone) =>
      currentZone &&
      !isAvailableForBooking(
        currentZone,
        nextPartySize,
        occupiedSeatsByZone[currentZone.id] ?? 0,
        venueConfig,
        isCorporateCalendarCheckout,
        manualCheckoutRole !== "none" || publicSalesOpenByZone[currentZone.id] !== false,
        remainingSeatsByZone[currentZone.id],
        selectedEntryLocation,
        operationalAuthority,
      )
        ? null
        : currentZone,
    );
  }

  useEffect(() => {
    let isMounted = true;

    async function loadShowInventory() {
      const requestId = showLoadRequestRef.current + 1;
      showLoadRequestRef.current = requestId;
      setShowLoadStatus("loading");

      try {
        const [nextShows, bookingSettings] = guidedTrainingModuleId
          ? [
              [guidedTrainingSyntheticShow],
              {
                features: { secretGuestList: false },
                settings: guidedTrainingVenueSettings,
              },
            ]
          : await Promise.all([
              getPublicShows({ operational: Boolean(calendarBookingContext) }),
              getPublicBookingSettings(),
            ]);
        const nextVenueSettings = bookingSettings.settings;

        if (!isMounted || requestId !== showLoadRequestRef.current) {
          return;
        }

        const nextGuestVisibleShows = nextShows.filter(
          calendarBookingContext ? isStaffBookableShow : isGuestVisibleShow,
        );

        setShows(nextShows);
        setVenueSettings(nextVenueSettings);
        setSecretGuestListEnabled(bookingSettings.features.secretGuestList);
        if (!bookingSettings.features.secretGuestList) {
          setSecretGuestListShowId("");
        }
        setSelectedShowId((currentShowId) =>
          nextGuestVisibleShows.some(
            (show) =>
              show.id === currentShowId &&
              (calendarBookingContext
                ? isStaffBookableShow(show)
                : isGuestBookableShow(show)),
          )
            ? currentShowId
            : "",
        );
        setSelectedShowDate((currentDate) =>
          nextGuestVisibleShows.some((show) => show.date === currentDate)
            ? currentDate
            : "",
        );
        setShowLoadStatus("success");
      } catch (error) {
        if (!isMounted || requestId !== showLoadRequestRef.current) {
          return;
        }

        console.warn("[Zingara booking] Show calendar unavailable", error);
        setShowLoadStatus("error");
      }
    }

    const hydrationTimer = window.setTimeout(loadShowInventory, 0);

    window.addEventListener("storage", loadShowInventory);
    window.addEventListener(
      "zingara-demo-shows-updated",
      loadShowInventory,
    );
    window.addEventListener(
      "zingara-demo-venue-settings-updated",
      loadShowInventory,
    );
    window.addEventListener(
      "zingara-demo-communication-templates-updated",
      loadShowInventory,
    );

    return () => {
      isMounted = false;
      showLoadRequestRef.current += 1;
      window.removeEventListener("storage", loadShowInventory);
      window.removeEventListener(
        "zingara-demo-shows-updated",
        loadShowInventory,
      );
      window.removeEventListener(
        "zingara-demo-venue-settings-updated",
        loadShowInventory,
      );
      window.removeEventListener(
        "zingara-demo-communication-templates-updated",
        loadShowInventory,
      );
      window.clearTimeout(hydrationTimer);
    };
  }, [calendarBookingContext, guidedTrainingModuleId, showLoadRetryToken]);

  useEffect(() => {
    const mobilePortraitQuery = window.matchMedia(
      "(max-width: 767px) and (orientation: portrait)",
    );

    function updateBackToTopVisibility() {
      setIsBackToTopVisible(
        mobilePortraitQuery.matches && window.scrollY > 320,
      );
    }

    updateBackToTopVisibility();
    window.addEventListener("scroll", updateBackToTopVisibility, {
      passive: true,
    });
    mobilePortraitQuery.addEventListener(
      "change",
      updateBackToTopVisibility,
    );

    return () => {
      window.removeEventListener("scroll", updateBackToTopVisibility);
      mobilePortraitQuery.removeEventListener(
        "change",
        updateBackToTopVisibility,
      );
    };
  }, []);

  useEffect(() => {
    if (!calendarBookingContext || showLoadStatus !== "success") return;

    const lockContext = calendarBookingContext;

    const lockedShow = shows.find(
      (show) => show.id === lockContext.showReference,
    );
    const lockedLocation = lockedShow ? getShowVenueKey(lockedShow) : null;

    if (
      !lockedShow ||
      !isStaffBookableShow(lockedShow) ||
      lockedShow.date !== lockContext.expectedDate ||
      lockedShow.time !== lockContext.expectedTime ||
      lockedLocation !== lockContext.expectedLocation
    ) {
      setCalendarLockStatus(
        "This performance changed after booking creation began. Cancel and reopen it from the Admin calendar.",
      );
      return;
    }

    setSelectedEntryLocation(lockedLocation);
    setSelectedShowDate(lockedShow.date);
    setSelectedShowId(lockedShow.id);
    setCalendarMonth(getMonthKey(lockedShow.date));
    setActiveBookingStep((currentStep) =>
      currentStep === 0 ? 1 : currentStep,
    );
    setIsCalendarOpen(false);
    setCalendarLockStatus("SHOW READY ✓");
  }, [calendarBookingContext, showLoadStatus, shows]);

  useEffect(() => {
    const lockId = calendarBookingContext?.lockId;
    const lockSessionId = calendarBookingContext?.sessionId;

    if (!lockId || !lockSessionId || manualCheckoutRole === "none") return;

    const activeLockId = lockId;
    const activeLockSessionId = lockSessionId;
    let active = true;

    async function heartbeat() {
      try {
        const result = await heartbeatShowEditLock({
          lockId: activeLockId,
          sessionId: activeLockSessionId,
        });

        if (!active) return;
        setCalendarLockStatus((currentStatus) =>
          result.status === "acquired"
            ? currentStatus
            : "Your booking-creation lock is no longer active. Cancel and reopen this show from the Admin calendar.",
        );
      } catch {
        if (active) {
          setCalendarLockStatus(
            "The show lock could not be refreshed. Check your connection before continuing.",
          );
        }
      }
    }

    void heartbeat();
    const timer = window.setInterval(() => void heartbeat(), 30_000);

    function releaseOnUnload() {
      void releaseShowEditLock({
        lockId: activeLockId,
        keepalive: true,
        reason: "tab-closed",
        sessionId: activeLockSessionId,
      }).catch(() => undefined);
    }

    window.addEventListener("beforeunload", releaseOnUnload);
    window.addEventListener("pagehide", releaseOnUnload);

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("beforeunload", releaseOnUnload);
      window.removeEventListener("pagehide", releaseOnUnload);
    };
  }, [calendarBookingContext, manualCheckoutRole]);

  useEffect(() => {
    if (guidedTrainingModuleId) {
      return;
    }
    if (manualCheckoutRole === "none") {
      setCustomerMatches([]);
      return;
    }

    const lookup =
      customerInfo.email.trim() ||
      customerInfo.phone.trim() ||
      customerInfo.name.trim();
    const phoneDigits = lookup.replace(/\D/g, "");

    if (
      !lookup.includes("@") &&
      phoneDigits.length < 7 &&
      lookup.trim().length < 2
    ) {
      setCustomerMatches([]);
      return;
    }

    const timer = window.setTimeout(() => {
      fetchSupabaseApi<{ rows: CustomerLookupRow[] }>(
        `/api/admin/customers?lookup=${encodeURIComponent(lookup)}`,
      )
        .then((payload) => setCustomerMatches(payload.rows ?? []))
        .catch(() => setCustomerMatches([]));
    }, 300);

    return () => window.clearTimeout(timer);
  }, [customerInfo.email, customerInfo.name, customerInfo.phone, guidedTrainingModuleId, manualCheckoutRole]);

  useEffect(() => {
    if (guidedTrainingModuleId) {
      return;
    }
    if (manualCheckoutRole === "none") {
      const catalogue = getPublicDietaryAddonCatalogue(selectedEntryLocation);
      const timer = window.setTimeout(() => {
        setAddonCatalogue(catalogue);
        setCanCustomPriceAddons(false);
        setCanSetCorporateBarTab(false);
        setSelectedAddons((current) =>
          current.filter((addon) =>
            catalogue.some((catalogueAddon) => catalogueAddon.id === addon.id),
          ),
        );
      }, 0);
      return () => window.clearTimeout(timer);
    }

    let active = true;
    fetchSupabaseApi<{
      canSetCorporateBarTab: boolean;
      canCustomPrice: boolean;
      catalogue: BookingAddon[];
    }>(
      `/api/admin/booking-addons?${new URLSearchParams({
        ...(selectedEntryLocation ? { location: selectedEntryLocation } : {}),
        ...(isCorporateCalendarCheckout ? { bookingType: "corporate" } : {}),
      }).toString()}`,
    )
      .then((payload) => {
        if (!active) return;
        setAddonCatalogue(payload.catalogue ?? []);
        setSelectedAddons((current) =>
          current.filter(
            (addon) =>
              addon.kind === "custom" ||
              (payload.catalogue ?? []).some(
                (catalogueAddon) => catalogueAddon.id === addon.id,
              ),
          ),
        );
        setCanCustomPriceAddons(Boolean(payload.canCustomPrice));
        setCanSetCorporateBarTab(Boolean(payload.canSetCorporateBarTab));
      })
      .catch(() => {
        if (!active) return;
        setAddonCatalogue([]);
        setCanCustomPriceAddons(false);
        setCanSetCorporateBarTab(false);
      });

    return () => {
      active = false;
    };
  }, [guidedTrainingModuleId, isCorporateCalendarCheckout, manualCheckoutRole, selectedEntryLocation]);

  useEffect(() => {
    if (
      !isSettledComplimentary &&
      !dietaryAddonsUnavailable
    ) return;
    const timer = window.setTimeout(() => {
      setSelectedAddons((current) =>
        current.filter(
          (addon) =>
            !restrictedDietaryAddonIds.includes(
              addon.id as (typeof restrictedDietaryAddonIds)[number],
            ),
        ),
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [dietaryAddonsUnavailable, isSettledComplimentary]);

  useEffect(() => {
    if (guidedTrainingModuleId) {
      return;
    }
    if (
      manualCheckoutRole === "none" ||
      !selectedShowId ||
      !selectedZone
    ) {
      setCustomPricedTemporaryTables([]);
      setSelectedTemporaryTableId("");
      setTemporaryTablePricingStatus("");
      return;
    }

    let isMounted = true;
    setTemporaryTablePricingStatus("Loading temporary table pricing...");

    getCustomPricedTemporaryTables({
      partySize,
      showReference: selectedShowId,
      zoneId: selectedZone.id,
    })
      .then(({ tables }) => {
        if (!isMounted) return;

        setCustomPricedTemporaryTables(tables);
        setSelectedTemporaryTableId((currentId) =>
          tables.some((table) => table.id === currentId) ? currentId : "",
        );
        setTemporaryTablePricingStatus("");
      })
      .catch(() => {
        if (!isMounted) return;

        setCustomPricedTemporaryTables([]);
        setSelectedTemporaryTableId("");
        setTemporaryTablePricingStatus(
          "Temporary table pricing is unavailable. Standard zone pricing remains selected.",
        );
      });

    return () => {
      isMounted = false;
    };
  }, [guidedTrainingModuleId, manualCheckoutRole, partySize, selectedShowId, selectedZone]);

  useEffect(() => {
    const installState = getBookingInstallState();

    setIsIOSDevice(installState.isIOS);
    setIsStandaloneApp(installState.isStandalone);

    function handleBeforeInstallPrompt(event: Event) {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    }

    function handleAppInstalled() {
      setInstallPrompt(null);
      setIsStandaloneApp(true);
      setInstallPromptStatus("App installed. Enable notifications next.");
    }

    window.addEventListener(
      "beforeinstallprompt",
      handleBeforeInstallPrompt,
    );
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt,
      );
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);

    if (guidedTrainingModuleId) {
      return;
    }

    if (searchParams.get("staffCheckout") !== "1") {
      return;
    }

    let isMounted = true;

    fetchSupabaseApi<ManualCheckoutStaffResponse>("/api/admin/quick-start")
      .then((payload) => {
        if (
          !isMounted ||
          !payload.staff ||
          !payload.staff.permissions?.includes("bookings:manage")
        ) {
          return;
        }

        setManualCheckoutRole(
          payload.staff.role === "super-admin"
            ? "super-admin"
            : payload.staff.role === "box-office-manager"
              ? "box-office-manager"
              : "staff",
        );
        setOperationalAuthority(payload.staff.operationalAuthority === true);
        return getVenueSettings();
      })
      .then((settings) => {
        if (isMounted && settings) setVenueSettings(settings);
      })
      .catch(() => {
        if (isMounted) {
          setManualCheckoutRole("none");
        }
      });

    return () => {
      isMounted = false;
    };
  }, [guidedTrainingModuleId]);

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const nextLocation =
      normalizeShowLocation(searchParams.get("expectedLocation")) ??
      normalizeShowLocation(searchParams.get("location")) ??
      normalizeShowLocation(
        window.localStorage.getItem("zingara-selected-location"),
      );
    const paymentState = searchParams.get("payment");
    const booking = searchParams.get("booking");

    if (nextLocation) {
      setSelectedEntryLocation(nextLocation);
      window.localStorage.setItem(
        "zingara-selected-location",
        nextLocation,
      );
    }

    if (paymentState === "cancelled") {
      setPostPaymentBookingReference(booking ?? "");
      setPostPaymentStatus("cancelled");
      setPaymentRedirectStatus("");
      trackPlatformEvent({
        bookingReference: booking,
        eventType: "payfast_returned",
        metadata: {
          paymentState,
          stage: "PayFast Return",
        },
      });
    }

    if (paymentState === "failed") {
      setPostPaymentBookingReference(booking ?? "");
      setPostPaymentStatus("failed");
      setPaymentRedirectStatus("");
      trackPlatformEvent({
        bookingReference: booking,
        eventType: "payfast_returned",
        metadata: {
          paymentState,
          stage: "PayFast Return",
        },
      });
    }

    if (paymentState === "return") {
      setPostPaymentBookingReference(booking ?? "");
      setPostPaymentStatus(booking ? "confirming" : "timeout");
      setPaymentRedirectStatus("");
      trackPlatformEvent({
        bookingReference: booking,
        eventType: "payfast_returned",
        metadata: {
          paymentState,
          stage: "Awaiting Payment Confirmation",
        },
      });
    }
  }, []);

  useEffect(() => {
    trackTelemetryEventOnce("journey-started", {
      eventType: "journey_started",
      metadata: {
        source: "public-booking",
        stage: "Browsing Shows",
      },
    });
  }, []);

  useEffect(() => {
    if (guidedTrainingModuleId) return;
    upsertPlatformPresence({
      currentArea: "Book",
      currentStage: telemetryStage,
      metadata: {
        location: selectedEntryLocation,
        stage: telemetryStage,
      },
    });
  }, [
    guidedTrainingModuleId,
    selectedEntryLocation,
    telemetryStage,
  ]);

  useEffect(() => {
    if (!selectedEntryLocation) {
      return;
    }

    trackTelemetryEventOnce(`location:${selectedEntryLocation}`, {
      eventType: "location_selected",
      metadata: {
        location: selectedEntryLocation,
      },
    });
  }, [selectedEntryLocation]);

  useEffect(() => {
    if (!selectedShowId || !selectedShow) {
      return;
    }

    trackTelemetryEventOnce(`show:${selectedShowId}`, {
      eventType: "show_selected",
      metadata: {
        location: getShowVenueKey(selectedShow),
      },
    });
  }, [selectedShow, selectedShowId]);

  useEffect(() => {
    if (!selectedZone) {
      return;
    }

    trackTelemetryEventOnce(`seating:${selectedZone.id}`, {
      eventType: "seating_selected",
      metadata: {
        section: selectedZone.title,
      },
    });
  }, [selectedZone]);

  useEffect(() => {
    if (!customerDetailsComplete) {
      return;
    }

    trackTelemetryEventOnce("guest-details-completed", {
      eventType: "guest_details_completed",
      metadata: {
        stage: "Booking Details",
      },
    });
  }, [customerDetailsComplete]);

  useEffect(() => {
    if (activeBookingStep !== 3 || !selectedZone || manualCheckoutRole !== "none") {
      return;
    }

    trackTelemetryEventOnce(`guest-details-opened:${selectedZone.id}`, {
      eventType: "guest_details_opened",
      metadata: {
        section: selectedZone.title,
        stage: "Booking Details",
      },
    });
  }, [activeBookingStep, manualCheckoutRole, selectedZone]);

  useEffect(() => {
    if (activeBookingStep !== 4 || !isConfirmationOpen) {
      return;
    }

    trackTelemetryEventOnce("checkout-viewed", {
      eventType: "checkout_viewed",
      metadata: {
        stage: "Checkout",
      },
    });
  }, [activeBookingStep, isConfirmationOpen]);

  useEffect(() => {
    if (!selectedEntryLocation) {
      return;
    }

    if (selectedShowId) {
      const selectedShowForLocation = shows.find(
        (show) => show.id === selectedShowId,
      );

      if (
        selectedShowForLocation &&
        getShowVenueKey(selectedShowForLocation) !== selectedEntryLocation
      ) {
        setSelectedShowId("");
        setSelectedZone(null);
        setPreviewSeatingZone(null);
      }
    }

    if (selectedShowDate && !showDateSet.has(selectedShowDate)) {
      setSelectedShowDate("");
    }
  }, [selectedEntryLocation, selectedShowDate, selectedShowId, showDateSet, shows]);

  useEffect(() => {
    if (
      postPaymentStatus !== "confirming" ||
      !postPaymentBookingReference
    ) {
      return;
    }

    let isActive = true;
    let elapsedMs = 0;

    async function checkBookingStatus() {
      try {
        const response = await fetch(
          `/api/admin/bookings?reference=${encodeURIComponent(
            postPaymentBookingReference,
          )}`,
          { cache: "no-store" },
        );

        if (!response.ok) {
          return;
        }

        const payload = (await response.json()) as {
          rows?: BookingStatusLookupRow[];
        };
        const row = payload.rows?.[0];

        if (!row) {
          return;
        }

        if (
          row.booking_status === "cancelled" ||
          row.payment_status === "failed" ||
          row.payment_status === "cancelled"
        ) {
          setPostPaymentStatus("failed");
          return;
        }

        const isConfirmed =
          row.booking_status === "confirmed" ||
          row.payment_status === "fully_paid" ||
          row.payment_status === "deposit_paid";

        if (!isConfirmed) {
          return;
        }

        const returnedBooking = parseReturnedBooking(row);

        if (returnedBooking) {
          const returnedShow = shows.find(
            (show) => show.id === returnedBooking.showId,
          );
          const returnedZone =
            seatingZones.find(
              (zone) => zone.id === returnedBooking.zoneId,
            ) ??
            seatingZones.find(
              (zone) => zone.title === returnedBooking.zoneTitle,
            ) ??
            null;

          if (returnedBooking.showId) {
            setSelectedShowId(returnedBooking.showId);
          }
          if (returnedShow) {
            setSelectedShowDate(returnedShow.date);
            setCalendarMonth(getMonthKey(returnedShow.date));
            setSelectedEntryLocation(getShowVenueKey(returnedShow));
          }
          setPartySize(returnedBooking.partySize);
          setSelectedZone(returnedZone);
          setPreviewSeatingZone(returnedZone);
          if (returnedBooking.customer) {
            setCustomerInfo(returnedBooking.customer);
          }
          setAttendingGuestName(returnedBooking.attendingGuestName);
          setCustomerNotes(returnedBooking.operationalNotes ?? "");
          setPaymentOption(returnedBooking.paymentOption ?? "full");
          setAllocatedTableNumber(returnedBooking.tableNumber);
        } else {
          setPartySize(row.guest_count ?? partySize);
        }

        setBookingReference(row.booking_reference);
        setShowTicketReadyPrompt(true);
        setPostPaymentStatus("idle");
        setPaymentRedirectStatus("");
        setActiveBookingStep(4);
        setIsConfirmationOpen(true);
      } catch {
        // Stay in the reassuring state; timeout covers slow confirmation.
      }
    }

    void checkBookingStatus();

    const intervalId = window.setInterval(() => {
      if (!isActive) {
        return;
      }

      elapsedMs += 2000;

      if (elapsedMs >= 30000) {
        setPostPaymentStatus("timeout");
        window.clearInterval(intervalId);
        return;
      }

      void checkBookingStatus();
    }, 2000);

    return () => {
      isActive = false;
      window.clearInterval(intervalId);
    };
  }, [partySize, postPaymentBookingReference, postPaymentStatus, shows]);

  useEffect(() => {
    if (!bookingReference || !isConfirmationOpen) {
      hasScrolledToConfirmedRef.current = false;
      return;
    }

    if (hasScrolledToConfirmedRef.current) {
      return;
    }

    hasScrolledToConfirmedRef.current = true;
    window.requestAnimationFrame(() => {
      confirmedSectionRef.current?.scrollIntoView({
        block: "start",
        behavior: "smooth",
      });
    });
  }, [bookingReference, isConfirmationOpen]);

  function handleContinueBooking() {
    if (
      !selectedZone ||
      !selectedShowId ||
      !isAvailableForBooking(
        selectedZone,
        partySize,
        occupiedSeatsByZone[selectedZone.id] ?? 0,
        venueConfig,
        isCorporateCalendarCheckout,
        manualCheckoutRole !== "none" || publicSalesOpenByZone[selectedZone.id] !== false,
        remainingSeatsByZone[selectedZone.id],
        selectedEntryLocation,
        operationalAuthority,
      )
    ) {
      return;
    }

    if (!validateCheckoutCustomerDetails()) {
      if (manualCheckoutRole === "none") {
        trackPlatformEvent({
          eventType: "guest_details_validation_failed",
          metadata: {
            stage: "Booking Details",
            status: "review-details-invalid",
          },
        });
      }
      return;
    }

    if (manualCheckoutRole === "none") {
      trackTelemetryEventOnce("checkout-initiated", {
        eventType: "checkout_initiated",
        metadata: {
          section: selectedZone.title,
          stage: "Checkout",
        },
      });
    }

    setBookingReference(null);
    setAllocatedTableNumber(null);
    setHasAcceptedBookingTerms(false);
    setHasAcknowledgedAgePolicy(false);
    setIsConfirmationOpen(true);
  }

  function handleSeatingContinue() {
    if (!selectedZone) {
      return;
    }

    if (manualCheckoutRole === "none") {
      trackPlatformEvent({
        eventType: "seating_continue_clicked",
        metadata: {
          section: selectedZone.title,
          stage: "Selecting Seating",
        },
      });
    }

    setActiveBookingStep(3);
  }

  function handleGuestDetailsContinue() {
    if (manualCheckoutRole === "none") {
      trackPlatformEvent({
        eventType: "guest_details_continue_clicked",
        metadata: {
          stage: "Booking Details",
        },
      });
    }

    const detailsAreValid = validateCheckoutCustomerDetails();

    if (manualCheckoutRole === "none") {
      if (detailsAreValid) {
        trackTelemetryEventOnce("guest-details-validation-succeeded", {
          eventType: "guest_details_validation_succeeded",
          metadata: {
            stage: "Booking Details",
            status: "valid",
          },
        });
      } else {
        trackPlatformEvent({
          eventType: "guest_details_validation_failed",
          metadata: {
            stage: "Booking Details",
            status: "invalid",
          },
        });
      }
    }

    if (detailsAreValid) {
      setActiveBookingStep(4);
    }
  }

  function buildPendingCheckoutBooking(reference: string) {
    if (!selectedShow || !selectedZone) {
      throw new Error("A show and seating section are required.");
    }

    const createdAt = new Date().toISOString();
    const primaryAllocation = parsedGuestAllocations?.[0];
    const primaryZone = primaryAllocation
      ? seatingZones.find((zone) => zone.id === primaryAllocation.zoneId)
      : selectedZone;
    if (!primaryZone) {
      throw new Error("A valid primary seating section is required.");
    }
    const source =
      manualCheckoutRole === "none"
        ? "online"
        : isCorporateCalendarCheckout
          ? "corporate-direct"
          : "admin";
    const operationalNotes = [
      isCorporateCalendarCheckout && corporateCompany.trim()
        ? `Company: ${corporateCompany.trim()}`
        : "",
      customerNotes.trim(),
    ]
      .filter(Boolean)
      .join("\n");

    return {
      reference,
      showId: selectedShow.id,
      zoneId: primaryZone.id,
      zoneTitle: primaryZone.title,
      tableId: guestAllocationMode ? "" : selectedTemporaryTable?.id ?? "",
      tableNumber: guestAllocationMode
        ? ""
        : selectedTemporaryTable?.tableCode ?? "",
      partySize,
      bookingDate: `${selectedShow.date} ${getSouthAfricaShowTime(selectedShow)}`,
      addons: selectedAddons,
      addonsTotal,
      subtotalPrice: subtotal,
      discountAmount,
      serviceFeeAmount,
      gratuityPolicy:
        manualCheckoutRole === "none" ? ("pay-at-venue" as const) : undefined,
      totalPrice: total,
      pricePerPerson,
      complimentaryCategory:
        resolvedComplimentaryCategory ??
        (isMixedAllComplimentary ? "standard" : undefined),
      guestAllocations: parsedGuestAllocations ?? undefined,
      zoneEntitlements: parsedGuestAllocations
        ? deriveZoneEntitlements(parsedGuestAllocations)
        : undefined,
      agreedPriceSource: isSettledComplimentary
        ? ("complimentary" as const)
        : selectedTemporaryTable
        ? ("temporary-table" as const)
        : isFriendsAndFamily
          ? ("friends-family" as const)
          : getShowSpecificZonePrice(selectedShow, selectedZone.id) !== null
            ? ("show-specific" as const)
          : ("standard-zone" as const),
      reservationTableClaims: !guestAllocationMode && selectedTemporaryTable
        ? [
            {
              capacity: selectedTemporaryTable.capacity,
              primary: true,
              section: selectedZone.id,
              tableCode: selectedTemporaryTable.tableCode,
            },
          ]
        : [],
      paymentOption: effectivePaymentOption,
      paymentPolicy: requiresFullPayment
        ? ("full-payment-only" as const)
        : ("standard" as const),
      corporatePaymentBasis: isCorporateInvoice
        ? corporatePaymentBasis
        : undefined,
      corporateInvoiceOutstandingAmount: isCorporateInvoice
        ? isCorporateInvoicePaid
          ? 0
          : invoiceOutstandingAmount
        : undefined,
      paymentStatus: isSettledComplimentary
        ? ("comp-vip" as const)
        : isCorporateInvoicePaid
          ? ("fully-paid" as const)
          : ("pending-payment" as const),
      journeyId: getBookingJourneyId(),
      depositPercentage,
      amountPaid: isCorporateInvoicePaid ? total : 0,
      balanceDue,
      promoCode: appliedPromoCode?.code,
      promoLabel: appliedPromoCode?.description,
      source: source as "admin" | "corporate-direct" | "online",
      customerId:
        manualCheckoutRole === "none"
          ? undefined
          : selectedExistingCustomerId ?? undefined,
      customer: customerInfo,
      status: isSettledComplimentary || isCorporateInvoicePaid
        ? ("confirmed" as const)
        : ("pending-payment" as const),
      attendingGuestName: attendingGuestName?.trim() || undefined,
      lifecycleHistory: isSettledComplimentary ? [] : [
        {
          id: `${reference}-created`,
          toStatus: "new" as const,
          note:
            source === "admin"
              ? "Manual booking created"
              : isCorporateInvoice
                ? "Corporate invoice booking created"
                : "Online booking created",
          createdAt,
        },
        {
          id: `${reference}-payment`,
          fromStatus: "new" as const,
          toStatus: isCorporateInvoicePaid
            ? ("confirmed" as const)
            : ("pending-payment" as const),
          note: isCorporateInvoicePaid
            ? "Invoice settled in full by manual EFT"
            : isCorporateInvoiceOutstanding
              ? "Awaiting payment by invoice / EFT"
              : "Awaiting PayFast payment",
          createdAt,
        },
      ],
      operationalNotes,
      cancellationReason: "",
      refundNotes: "",
      communicationHistory: [],
      agePolicyAcknowledgement: requiresPublicAgeAcknowledgement
        ? createAgePolicyAcknowledgement(createdAt)
        : undefined,
      createdAt,
    };
  }

  async function persistPendingCheckoutBooking(
    reference: string,
    twoSeaterOverrideReason?: string,
  ) {
    const booking = buildPendingCheckoutBooking(reference);
    if (guidedTrainingModuleId) {
      const bookingReference = createGuidedTrainingReference();
      return {
        ...booking,
        id: bookingReference,
        reference: bookingReference,
      };
    }
    if (manualCheckoutRole === "none") {
      return createBooking(booking, booking.journeyId);
    }

    try {
      return await createAdminBooking(
        booking,
        booking.journeyId,
        calendarBookingContext,
        false,
        twoSeaterOverrideReason,
        restrictedShowApprovalReason,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!message.startsWith("POTENTIAL_DUPLICATE_BOOKING:")) throw error;

      const detail = message.slice("POTENTIAL_DUPLICATE_BOOKING:".length).trim();
      const approved = window.confirm(
        `Potential duplicate booking found.\n\n${detail}\n\nReview the existing booking before continuing. Select OK only if this is a legitimate separate booking.`,
      );
      if (!approved) {
        throw new Error("Booking creation stopped for duplicate review.");
      }

      return createAdminBooking(
        booking,
        booking.journeyId,
        calendarBookingContext,
        true,
        twoSeaterOverrideReason,
        restrictedShowApprovalReason,
      );
    }
  }

  async function refreshShowPricingAfterConflict(error: unknown) {
    const message = error instanceof Error ? error.message : "";
    if (!message.toLowerCase().includes("price changed")) {
      return false;
    }

    try {
      const refreshedShows = await getPublicShows({
        operational: Boolean(calendarBookingContext),
      });
      setShows(refreshedShows);
    } catch (refreshError) {
      console.error("[Zingara Booking] Failed to refresh changed pricing", refreshError);
    }

    return true;
  }

  async function handlePayFastCheckout(twoSeaterOverrideReason?: string) {
    if (manualCheckoutRole !== "none" && !restrictedShowApprovalReady) {
      setPaymentRedirectStatus(
        canApproveRestrictedShow
          ? "Enter the management approval reason before continuing."
          : "Authorised management approval is required for this performance.",
      );
      return;
    }
    if (isPayFastRedirecting) {
      return;
    }

    if (isLockedCalendarCheckout && calendarLockStatus !== "SHOW READY ✓") {
      setPaymentRedirectStatus(
        "This performance changed. Cancel and reopen it from Admin.",
      );
      return;
    }

    if (
      !selectedZone ||
      !selectedShow ||
      !isAvailableForBooking(
        selectedZone,
        partySize,
        occupiedSeatsByZone[selectedZone.id] ?? 0,
        venueConfig,
        isCorporateCalendarCheckout,
        manualCheckoutRole !== "none" || publicSalesOpenByZone[selectedZone.id] !== false,
        remainingSeatsByZone[selectedZone.id],
        selectedEntryLocation,
        operationalAuthority,
      )
    ) {
      return;
    }

    if (!validateCheckoutCustomerDetails()) {
      return;
    }

    if (!hasAcceptedBookingTerms) {
      setPaymentRedirectStatus(
        "Please agree to the Royal Decrees before continuing.",
      );
      return;
    }

    if (requiresPublicAgeAcknowledgement && !hasAcknowledgedAgePolicy) {
      setPaymentRedirectStatus(
        "Please acknowledge the age restriction before continuing.",
      );
      return;
    }

    setIsPayFastRedirecting(true);
    setPaymentRedirectStatus(
      getCurrencyCents(amountDueNow) === 0
        ? "Completing your booking..."
        : "PREPARING PAYMENT...",
    );

    const journeyId = getBookingJourneyId();
    let reference = "";
    let checkoutOperation: "create_booking" | "prepare_payfast_checkout" =
      "create_booking";

    try {
      reference = guidedTrainingModuleId
        ? "ZNG-PENDING"
        : await createBookingReference();
    } catch (error) {
      console.error("[Zingara Booking] Failed to generate booking reference", error);
      setIsPayFastRedirecting(false);
      setPaymentRedirectStatus(
        "We could not start your payment securely. Please try again.",
      );
      if (manualCheckoutRole === "none") {
        trackPlatformEvent({
          eventType: "booking_creation_failed",
          journeyId,
          metadata: {
            failureKind: "reference-generation",
            stage: "Checkout",
            status: "booking-reference-failed",
          },
          operation: "create_booking_reference",
          safeFingerprint: "public_booking_reference_failed",
        });
      }
      return;
    }

    try {
      const persistedBooking = await persistPendingCheckoutBooking(
        reference,
        twoSeaterOverrideReason,
      );

      setAllocatedTableNumber(persistedBooking.tableNumber ?? null);

      if (guidedTrainingModuleId) {
        setBookingReference(persistedBooking.reference);
        setPaymentRedirectStatus("");
        setShowTicketReadyPrompt(false);
        setActiveBookingStep(4);
        setIsConfirmationOpen(true);
        setIsPayFastRedirecting(false);
        window.dispatchEvent(new Event("zingara-guided-training-completed"));
        return;
      }

      if (isComplimentary) {
        setBookingReference(persistedBooking.reference);
        setPaymentRedirectStatus("");
        setShowTicketReadyPrompt(true);
        setActiveBookingStep(4);
        setIsConfirmationOpen(true);
        setIsPayFastRedirecting(false);
        return;
      }

      if (isMixedAllComplimentary) {
        setBookingReference(persistedBooking.reference);
        setPaymentRedirectStatus("");
        setShowTicketReadyPrompt(true);
        setActiveBookingStep(4);
        setIsConfirmationOpen(true);
        setIsPayFastRedirecting(false);
        return;
      }

      if (getCurrencyCents(amountDueNow) === 0) {
        const response = await fetch("/api/bookings/complete-zero-value", {
          body: JSON.stringify({
            bookingReference: reference,
            journeyId,
          }),
          headers: {
            "Content-Type": "application/json",
          },
          method: "POST",
        });
        const completion = (await response.json()) as ZeroValueCompletionResponse;

        if (!response.ok || !completion.booking) {
          throw new SupabaseApiError({
            message: completion.error ?? "Booking could not be completed.",
            status: response.status,
          });
        }

        const confirmedBooking = completion.booking;

        setBookingReference(confirmedBooking.reference);
        setCustomerInfo(confirmedBooking.customer ?? customerInfo);
        setCustomerNotes(confirmedBooking.operationalNotes ?? customerNotes);
        setPaymentOption(confirmedBooking.paymentOption ?? paymentOption);
        setAllocatedTableNumber(
          confirmedBooking.tableNumber ??
            persistedBooking.tableNumber ??
            null,
        );
        setPaymentRedirectStatus("");
        setShowTicketReadyPrompt(true);
        setActiveBookingStep(4);
        setIsConfirmationOpen(true);
        setIsPayFastRedirecting(false);
        return;
      }

      checkoutOperation = "prepare_payfast_checkout";
      const response = await fetch("/api/payfast/checkout", {
        body: JSON.stringify({
          amount: amountDueNow,
          bookingReference: reference,
          customer: customerInfo,
          itemDescription: `${selectedShow.label} · ${selectedZone.title} · ${partySize} ${partySize === 1 ? "guest" : "guests"}`,
          itemName: "The Royal Countess Zingara Booking",
          journeyId,
          section: selectedZone.title,
        }),
        headers: {
          "Content-Type": "application/json",
        },
        method: "POST",
      });
      const checkout = (await response.json()) as PayFastCheckoutResponse;

      if (!response.ok || !checkout.actionUrl || !checkout.fields) {
        throw new SupabaseApiError({
          code: checkout.code,
          message: checkout.error ?? "PayFast checkout could not be prepared.",
          status: response.status,
        });
      }

      setPaymentRedirectStatus("Redirecting to secure PayFast checkout...");
      trackPlatformEvent({
        bookingReference: reference,
        eventType: "payment_initiated",
        journeyId,
        metadata: {
          section: selectedZone.title,
          stage: "Redirecting to PayFast",
        },
      });
      submitPayFastCheckoutForm(checkout.actionUrl, checkout.fields);
    } catch (error) {
      const twoSeaterLimit = getTwoSeaterLimitPayload(error);
      if (twoSeaterLimit) {
        setTwoSeaterLimitNotice({
          alternatives: twoSeaterLimit.alternatives ?? [],
          canOverride: Boolean(twoSeaterLimit.canOverride && isStaffBookingJourney),
          message:
            twoSeaterLimit.error ??
            "This performance has reached its limit for two-guest table requests.",
          retryAction: "checkout",
        });
        setPaymentRedirectStatus("");
      }
      const message =
        error instanceof Error
          ? error.message
          : "PayFast checkout could not be prepared.";
      const isAvailabilityConflict = message
        .toLowerCase()
        .includes("reserved by another guest");
      const isPriceConflict = await refreshShowPricingAfterConflict(error);
      const failure = getCheckoutFailureTelemetry(error);

      if (!twoSeaterLimit) {
        setPaymentRedirectStatus(
          isAvailabilityConflict || isPriceConflict
            ? message
            : checkoutOperation === "create_booking"
              ? `Booking could not be created. ${message}`
              : `Payment could not be started. Reservation ${reference} is saved. Use Find My Booking to retry payment. ${message}`,
        );
      }
      trackPlatformEvent({
        bookingReference: reference || null,
        eventType:
          checkoutOperation === "create_booking"
            ? "booking_creation_failed"
            : "journey_failed",
        journeyId,
        metadata: {
          failureKind: failure.failureKind,
          stage: "Checkout",
          status: isAvailabilityConflict ? "availability-conflict" : "checkout-failed",
        },
        operation: checkoutOperation,
        safeFingerprint: isAvailabilityConflict
          ? "public_booking_availability_conflict"
          : checkoutOperation === "create_booking"
            ? "public_booking_create_failed"
            : "public_booking_checkout_failed",
        statusCode: failure.statusCode,
      });
      setIsPayFastRedirecting(false);
    }
  }

  async function handleCreateCorporateInvoiceBooking(
    twoSeaterOverrideReason?: string,
  ) {
    if (
      !isCorporateInvoice ||
      !corporateInvoiceSubmissionAllowed ||
      isPayFastRedirecting
    ) {
      setPaymentRedirectStatus(
        corporateInvoiceFinancialError ||
          complimentarySubmissionEligibility.reason ||
          "Complete the required Corporate booking details.",
      );
      return;
    }

    if (!validateCheckoutCustomerDetails()) {
      return;
    }

    setIsPayFastRedirecting(true);
    setPaymentRedirectStatus(
      isCorporateInvoicePaid
        ? "Recording paid Corporate invoice..."
        : "Creating Corporate invoice booking...",
    );

    try {
      const reference = guidedTrainingModuleId
        ? "ZNG-PENDING"
        : await createBookingReference();
      const persistedBooking = await persistPendingCheckoutBooking(
        reference,
        twoSeaterOverrideReason,
      );

      setAllocatedTableNumber(persistedBooking.tableNumber ?? null);
      setBookingReference(persistedBooking.reference);
      setPaymentRedirectStatus("");
      setShowTicketReadyPrompt(isCorporateInvoicePaid);
      setIsConfirmationOpen(true);
      setActiveBookingStep(4);
      if (guidedTrainingModuleId) {
        window.dispatchEvent(new Event("zingara-guided-training-completed"));
      }
    } catch (error) {
      const twoSeaterLimit = getTwoSeaterLimitPayload(error);
      if (twoSeaterLimit) {
        setTwoSeaterLimitNotice({
          alternatives: twoSeaterLimit.alternatives ?? [],
          canOverride: Boolean(twoSeaterLimit.canOverride && isStaffBookingJourney),
          message:
            twoSeaterLimit.error ??
            "This performance has reached its limit for two-guest table requests.",
          retryAction: "corporate-invoice",
        });
        setPaymentRedirectStatus("");
        setIsPayFastRedirecting(false);
        return;
      }
      await refreshShowPricingAfterConflict(error);
      setPaymentRedirectStatus(
        error instanceof Error
          ? error.message
          : "The Corporate invoice booking could not be created.",
      );
    } finally {
      setIsPayFastRedirecting(false);
    }
  }

  async function handleCreateManualPaymentLink(
    twoSeaterOverrideReason?: string,
  ) {
    if (
      manualCheckoutRole !== "super-admin" ||
      isManualPaymentLinkCreating ||
      manualPaymentLinkResult ||
      getCurrencyCents(amountDueNow) === 0
    ) {
      return;
    }

    if (isLockedCalendarCheckout && calendarLockStatus !== "SHOW READY ✓") {
      setManualPaymentLinkStatus(
        "This performance changed. Cancel and reopen it from Admin.",
      );
      return;
    }

    if (
      !selectedZone ||
      !selectedShow ||
      !isAvailableForBooking(
        selectedZone,
        partySize,
        occupiedSeatsByZone[selectedZone.id] ?? 0,
        venueConfig,
        isCorporateCalendarCheckout,
        true,
        remainingSeatsByZone[selectedZone.id],
        selectedEntryLocation,
        operationalAuthority,
      )
    ) {
      return;
    }

    if (!validateCheckoutCustomerDetails()) {
      return;
    }

    if (!hasAcceptedBookingTerms) {
      setManualPaymentLinkStatus(
        "Please agree to the Royal Decrees before continuing.",
      );
      return;
    }

    setIsManualPaymentLinkCreating(true);
    setManualPaymentLinkStatus("CREATING PAYMENT LINK...");

    try {
      const reference =
        manualPaymentLinkBookingReference || (await createBookingReference());

      if (!manualPaymentLinkBookingReference) {
        setManualPaymentLinkBookingReference(reference);
      }

      const persistedBooking = await persistPendingCheckoutBooking(
        reference,
        twoSeaterOverrideReason,
      );
      const result = await fetchSupabaseApi<ManualPaymentLinkApiResponse>(
        "/api/admin/bookings/payment-link",
        {
          body: {
            action: "create",
            bookingReference: reference,
          },
          method: "POST",
        },
      );

      if (!result.paymentUrl || !result.token) {
        throw new Error(result.error ?? "Payment link could not be created.");
      }

      setAllocatedTableNumber(persistedBooking.tableNumber ?? null);
      setManualPaymentLinkResult({
        bookingReference: reference,
        canSend: Boolean(result.canSend),
        paymentUrl: result.paymentUrl,
        token: result.token,
      });
      setManualPaymentLinkStatus("PAYMENT LINK CREATED ✓");
    } catch (error) {
      const twoSeaterLimit = getTwoSeaterLimitPayload(error);
      if (twoSeaterLimit) {
        setTwoSeaterLimitNotice({
          alternatives: twoSeaterLimit.alternatives ?? [],
          canOverride: Boolean(twoSeaterLimit.canOverride && isStaffBookingJourney),
          message:
            twoSeaterLimit.error ??
            "This performance has reached its limit for two-guest table requests.",
          retryAction: "payment-link",
        });
        setManualPaymentLinkStatus("");
        return;
      }
      await refreshShowPricingAfterConflict(error);
      setManualPaymentLinkStatus(
        error instanceof Error
          ? error.message
          : "Payment link could not be created.",
      );
    } finally {
      setIsManualPaymentLinkCreating(false);
    }
  }

  function submitTwoSeaterOverride() {
    if (!twoSeaterLimitNotice?.canOverride) return;

    const reason = twoSeaterOverrideReason.trim();
    if (reason.length < 3) {
      setPaymentRedirectStatus("Enter a reason for overriding the limit.");
      return;
    }

    const retryAction = twoSeaterLimitNotice.retryAction;
    setTwoSeaterLimitNotice(null);
    setTwoSeaterOverrideReason("");

    if (retryAction === "corporate-invoice") {
      void handleCreateCorporateInvoiceBooking(reason);
      return;
    }
    if (retryAction === "payment-link") {
      void handleCreateManualPaymentLink(reason);
      return;
    }
    void handlePayFastCheckout(reason);
  }

  async function handleSendManualPaymentLink() {
    if (
      !manualPaymentLinkResult?.canSend ||
      isManualPaymentLinkSending
    ) {
      return;
    }

    setIsManualPaymentLinkSending(true);
    setManualPaymentLinkStatus("Sending payment link to guest...");

    try {
      await fetchSupabaseApi("/api/admin/bookings/payment-link", {
        body: {
          action: "send-existing",
          bookingReference: manualPaymentLinkResult.bookingReference,
          token: manualPaymentLinkResult.token,
        },
        method: "POST",
      });
      setManualPaymentLinkStatus("PAYMENT LINK SENT ✓");
    } catch (error) {
      setManualPaymentLinkStatus(
        error instanceof Error
          ? error.message
          : "Payment link could not be sent.",
      );
    } finally {
      setIsManualPaymentLinkSending(false);
    }
  }

  async function handleCopyManualPaymentLink() {
    if (!manualPaymentLinkResult) {
      return;
    }

    try {
      await navigator.clipboard.writeText(manualPaymentLinkResult.paymentUrl);
      setManualPaymentLinkStatus("PAYMENT LINK COPIED ✓");
    } catch {
      setManualPaymentLinkStatus(
        "Copy was unavailable. Open the link and copy it from the address bar.",
      );
    }
  }

  async function installZingaraApp() {
    if (!installPrompt) {
      setInstallPromptStatus(
        isIOSDevice
          ? "Use Share, then Add to Home Screen to install."
          : "Use your browser menu to install the app.",
      );
      return;
    }

    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;

    setInstallPrompt(null);

    if (choice.outcome === "accepted") {
      setInstallPromptStatus("App installed.");
    } else {
      setInstallPromptStatus("You can install the app later from this ticket.");
    }
  }

  async function enableBookingUpdates() {
    if (!bookingReference) {
      return;
    }

    setBookingUpdatesStatus("Preparing booking updates...");

    const result = await registerZingaraPushSubscription({
      bookingReference,
      customerEmail: customerInfo.email,
      customerName: customerInfo.name,
    });

    if (result.ok) {
      setBookingUpdatesStatus("Booking updates enabled on this device.");
      return;
    }

    setBookingUpdatesStatus(
      result.reason ??
        "Booking updates could not be enabled on this device.",
    );
  }

  function getZoneAvailability(option: SeatingOption) {
    const availability = getAvailabilityState(
      option,
      partySize,
      occupiedSeatsByZone[option.id] ?? 0,
      venueConfig,
      isCorporateCalendarCheckout,
      Boolean(selectedTemporaryTable),
      manualCheckoutRole !== "none" || publicSalesOpenByZone[option.id] !== false,
      remainingSeatsByZone[option.id],
      selectedEntryLocation,
      operationalAuthority,
    );

    return {
      ...availability,
      isSelected:
        selectedZone?.id === option.id ||
        previewSeatingZone?.id === option.id,
    };
  }

  function getStaffZoneAvailability(option: SeatingOption, operationalRemaining: number) {
    return getStaffAvailabilityPresentation({
      baseRemaining: getRemainingVenueSeatsForZone(
        option,
        occupiedSeatsByZone[option.id] ?? 0,
        venueConfig,
      ),
      isCorporate: isCorporateCalendarCheckout,
      operationalRemaining,
    });
  }

  function selectSeatingZone(option: SeatingOption) {
    setPreviewSeatingZone(option);
  }

  function confirmSeatingSelection() {
    if (!previewSeatingZone) {
      return;
    }

    setSelectedZone(previewSeatingZone);
    setPreviewSeatingZone(null);
    setIsConfirmationOpen(false);
    setBookingReference(null);
    setAllocatedTableNumber(null);
  }

  async function downloadTicketPdf() {
    if (!bookingReference) {
      return;
    }

    setTicketDownloadStatus("Preparing ticket...");
    const ticketWindow = window.open("", "_blank");

    if (!ticketWindow) {
      setTicketDownloadStatus("Please allow pop-ups to open ticket.");
      return;
    }

    ticketWindow.opener = null;

    try {
      const ticketCode = createTicketCode(bookingReference);
      const response = await fetch(
        `/api/tickets/${encodeURIComponent(ticketCode)}`,
        { cache: "no-store" },
      );
      const nextPayload = (await response.json()) as
        | TicketPayload
        | { error?: string };

      if (!response.ok || "error" in nextPayload) {
        throw new Error("Ticket data could not be loaded.");
      }

      const ticketPayload = nextPayload as TicketPayload;
      const pdfInput = resolveDownloadableTicketPdfInput({
        booking: ticketPayload.booking,
        show: ticketPayload.show,
        tableColour: ticketPayload.tableColour,
        ticket: ticketPayload.activeTicket,
        venueSettings: ticketPayload.venueSettings,
      });
      const pdfBlob = await createDownloadableTicketPdf(pdfInput);
      const ticketUrl = URL.createObjectURL(pdfBlob);

      ticketWindow.location.href = ticketUrl;
      window.setTimeout(() => URL.revokeObjectURL(ticketUrl), 30000);
      setTicketDownloadStatus("Ticket opened in a new tab.");
    } catch (error) {
      ticketWindow.close();
      if (error instanceof TicketPdfDataError) {
        console.error("[Zingara ticket PDF] Missing ticket data", {
          bookingReference,
          missingFields: error.missingFields,
        });
      } else {
        console.error("[Zingara ticket PDF] Ticket PDF generation failed", {
          bookingReference,
          error,
        });
      }
      setTicketDownloadStatus(
        "Ticket PDF could not be prepared. Please contact Guest Services.",
      );
    }
  }

  function renderVenueSvgHotspot({
    children,
    label,
    option,
    regionKey = label,
  }: {
    children: ReactNode;
    label: string;
    option: SeatingOption;
    regionKey?: string;
  }) {
    const {
      isAvailable,
      isLimited,
      isSelected,
    } = getZoneAvailability(option);
    const fill = isSelected
      ? "rgba(216,195,106,0.22)"
      : "rgba(0,0,0,0.001)";

    const hotspotTitle = `${label} · ${
      !isAvailable ? "Unavailable" : isLimited ? "Limited" : "Available"
    }`;

    return (
      <g
        key={`${option.id}-${regionKey}`}
        data-training-scope={
          guidedTrainingModuleId &&
          (option.id === "golden-circle" || option.id === "royal-booths")
            ? `training-booking-zone-${option.id}`
            : undefined
        }
        aria-label={hotspotTitle}
        role="button"
        tabIndex={isAvailable ? 0 : -1}
        onClick={() => {
          selectSeatingZone(option);
        }}
        onKeyDown={(event) => {
          if (
            (event.key === "Enter" || event.key === " ")
          ) {
            event.preventDefault();
            selectSeatingZone(option);
          }
        }}
        className="cursor-pointer"
        fill={fill}
        stroke="none"
        style={{
          opacity: 1,
          pointerEvents: "auto",
        }}
      >
        <title>{hotspotTitle}</title>
        {children}
      </g>
    );
  }

  const elevatedStageZone = enabledSeatingZones.find(
    (zone) => zone.id === "elevated-stage",
  );
  const goldenCircleZone = enabledSeatingZones.find(
    (zone) => zone.id === "golden-circle",
  );
  const middleRingZone = enabledSeatingZones.find(
    (zone) => zone.id === "middle-ring",
  );
  const boothsZone = enabledSeatingZones.find(
    (zone) => zone.id === "royal-booths",
  );
  const royalBalconyZone = enabledSeatingZones.find(
    (zone) => zone.id === "royal-balcony",
  );
  const paymentRecoveryHref = (() => {
    const params = new URLSearchParams();

    if (postPaymentBookingReference) {
      params.set("reference", postPaymentBookingReference);
    }

    if (selectedEntryLocation) {
      params.set("location", selectedEntryLocation);
    }

    const query = params.toString();
    return query ? `/find-booking?${query}` : "/find-booking";
  })();

  function renderPostPaymentExperience() {
    if (postPaymentStatus === "idle") {
      return null;
    }

    const isConfirming = postPaymentStatus === "confirming";
    const isTimeout = postPaymentStatus === "timeout";
    const isProblem =
      postPaymentStatus === "cancelled" || postPaymentStatus === "failed";
    const title = isConfirming
      ? "Confirming your payment..."
      : isTimeout
        ? "We're still confirming your payment."
        : postPaymentStatus === "cancelled"
          ? "Payment was cancelled."
          : "Payment could not be confirmed.";

    return (
      <div className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-black/95 px-4 py-8 text-white backdrop-blur-xl">
        <section className="w-full max-w-2xl rounded-[2rem] border border-[#D8C36A]/35 bg-[radial-gradient(circle_at_top,#231A0A_0%,#101010_46%,#050505_100%)] p-6 text-center shadow-[0_0_80px_rgba(216,195,106,0.18)] sm:p-10">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-full border border-[#D8C36A]/45 bg-[#D8C36A]/10 shadow-[0_0_34px_rgba(216,195,106,0.2)]">
            {isConfirming ? (
              <span
                aria-hidden="true"
                className="h-7 w-7 animate-spin rounded-full border-2 border-[#D8C36A]/30 border-t-[#F2D66C]"
              />
            ) : (
              <span className="text-2xl" aria-hidden="true">
                {isTimeout ? "✓" : "!"}
              </span>
            )}
          </div>

          <p className="mt-6 text-xs font-semibold uppercase tracking-[0.24em] text-[#D8C36A]">
            PayFast Payment
          </p>
          <h2 className="mt-3 text-3xl font-bold sm:text-5xl">
            {title}
          </h2>

          {postPaymentBookingReference && (
            <p className="mt-4 font-mono text-sm font-semibold text-[#F2D66C] sm:text-base">
              {postPaymentBookingReference}
            </p>
          )}

          {isConfirming && (
            <p className="mx-auto mt-6 max-w-xl text-base leading-7 text-zinc-300 sm:text-lg sm:leading-8">
              We&apos;re securely confirming your payment with PayFast. This
              usually takes only a few seconds. Please do not refresh or
              close this page.
            </p>
          )}

          {isTimeout && (
            <div className="mx-auto mt-6 max-w-xl space-y-4 text-base leading-7 text-zinc-300 sm:text-lg sm:leading-8">
              <p>Your payment has been received.</p>
              <p>
                There is no need to pay again. Your booking confirmation
                and tickets will be emailed to you automatically once
                confirmation has completed.
              </p>
            </div>
          )}

          {isProblem && (
            <p className="mx-auto mt-6 max-w-xl text-base leading-7 text-zinc-300 sm:text-lg sm:leading-8">
              Your booking has not been confirmed. You can try the secure
              payment again, or find your booking to check its latest
              status.
            </p>
          )}

          {(isTimeout || isProblem) && (
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
              {isProblem && (
                <Link
                  href={paymentRecoveryHref}
                  className="rounded-full bg-[#D8C36A] px-6 py-3 text-sm font-bold uppercase tracking-[0.12em] text-black transition hover:bg-[#F2D66C]"
                >
                  Check Reservation
                </Link>
              )}
              <Link
                href={paymentRecoveryHref}
                className="rounded-full border border-white/15 px-6 py-3 text-sm font-semibold uppercase tracking-[0.12em] text-zinc-200 transition hover:bg-white hover:text-black"
              >
                Find My Booking
              </Link>
            </div>
          )}
        </section>
      </div>
    );
  }

  function renderConfirmedBookingExperience() {
    if (!bookingReference || !selectedZone) {
      return null;
    }

    const ticketCode = createTicketCode(bookingReference);
    const venueLabel = getEntryLocationLabel(
      selectedEntryLocation ?? getShowVenueKey(selectedShow),
    );

    return (
      <section
        ref={confirmedSectionRef}
        className="relative z-10 mx-auto w-full max-w-3xl px-0 py-2 sm:py-6"
      >
        <div className="space-y-5 rounded-[1.5rem] border border-[#8D7A2F]/50 bg-[radial-gradient(circle_at_top,#2A1710_0%,#111_46%,#050505_100%)] p-3.5 shadow-[0_0_80px_rgba(216,195,106,0.18)] sm:space-y-6 sm:rounded-[2rem] sm:p-6">
          <div className="rounded-xl border border-emerald-400/40 bg-emerald-950/30 p-3.5 sm:rounded-2xl sm:p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-300 sm:text-sm">
              {isStaffBookingJourney ? "Created" : "Step 6 · Complete"}
            </p>
            <p className="mt-1 text-2xl font-bold text-white sm:text-3xl">
              {isStaffBookingJourney ? "Booking created" : "Booking Confirmed"}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-3">
              <div>
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-emerald-200/70 sm:text-xs">
                  Reference
                </p>
                <p className="mt-1 break-words font-mono text-sm font-bold sm:text-lg">
                  {bookingReference}
                </p>
              </div>
              <div>
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-emerald-200/70 sm:text-xs">
                  {isStaffBookingJourney ? "Guests" : "Party Size"}
                </p>
                <p className="mt-1 text-base font-bold sm:text-lg">
                  {partySize}
                </p>
              </div>
              <div>
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-emerald-200/70 sm:text-xs">
                  Status
                </p>
                <p className="mt-1 text-base font-bold sm:text-lg">
                  {isStaffBookingJourney
                    ? isCorporateInvoiceOutstanding
                      ? "Awaiting payment"
                      : "Confirmed"
                    : "Confirmed"}
                </p>
              </div>
              <div>
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-emerald-200/70 sm:text-xs">
                  Payment
                </p>
                <p className="mt-1 text-base font-bold sm:text-lg">
                  {isStaffBookingJourney
                    ? isSettledComplimentary
                      ? "Complimentary"
                      : isCorporateInvoiceOutstanding
                        ? "Unpaid"
                        : isCorporateInvoicePaid
                          ? "Paid"
                          : effectivePaymentOption === "deposit"
                            ? "Deposit paid"
                            : "Paid"
                    : "Confirmed"}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-[1.25rem] border border-[#D8C36A]/45 bg-black p-3 shadow-[0_0_45px_rgba(216,195,106,0.16)] sm:rounded-[1.5rem] sm:p-6">
            <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(12rem,14rem)] md:items-start">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#D8C36A] sm:text-sm sm:tracking-[0.24em]">
                  Digital Ticket
                </p>
                <div
                  aria-label={venueConfig.brandTitle}
                  className="mt-2 h-10 w-32 bg-contain bg-left bg-no-repeat sm:h-16 sm:w-44"
                  style={{
                    backgroundImage: `url("${venueConfig.ticketBranding.ticketLogoUrl || venueConfig.logoUrl}")`,
                  }}
                />
                <div className="mt-4 grid grid-cols-1 gap-2 text-xs leading-5 text-zinc-300 min-[390px]:grid-cols-2 sm:gap-3 sm:text-sm">
                  <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
                    <span className="block text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                      Guest Name
                    </span>
                    <span className="mt-1 block font-semibold text-white">
                      {customerInfo.name || "Guest"}
                    </span>
                  </p>
                  <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
                    <span className="block text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                      Ticket Number
                    </span>
                    <span className="mt-1 block font-semibold text-white">
                      Ticket 1 of {partySize}
                    </span>
                  </p>
                  <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
                    <span className="block text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                      Booking Reference
                    </span>
                    <span className="mt-1 block break-words font-mono font-semibold text-white">
                      {bookingReference}
                    </span>
                  </p>
                  <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
                    <span className="block text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                      Show Date
                    </span>
                    <span className="mt-1 block font-semibold text-white">
                      {selectedShow
                        ? getCompactDateDisplay(selectedShow.date)
                        : "Confirmed"}
                    </span>
                  </p>
                  <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
                    <span className="block text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                      Venue
                    </span>
                    <span className="mt-1 block font-semibold text-white">
                      {venueLabel}
                    </span>
                  </p>
                  <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
                    <span className="block text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                      Seating Zone
                    </span>
                    <span className="mt-1 block font-semibold text-white">
                      {selectedZone.title}
                    </span>
                  </p>
                  <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
                    <span className="block text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                      Table
                    </span>
                    <span className="mt-1 block font-semibold text-white">
                      {allocatedTableNumber ?? (isStaffBookingJourney ? "Table needed" : "Assigned")}
                    </span>
                  </p>
                  <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
                    <span className="block text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                      Table Colour
                    </span>
                    <span className="mt-1 flex items-center gap-2 font-semibold text-white">
                      <span
                        aria-hidden="true"
                        className={`h-3 w-3 rounded-full border ${selectedZone.colour}`}
                      />
                      {selectedZone.title}
                    </span>
                  </p>
                </div>
                {selectedShow && (
                  <YourEvening
                    settings={venueConfig}
                    location={selectedEntryLocation ?? getShowVenueKey(selectedShow)}
                    className="mt-4"
                  />
                )}
                <AgeRestrictionNotice className="mt-4" compact />
                <p className="mt-4 break-all rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 font-mono text-[0.65rem] text-zinc-400 sm:text-sm">
                  {ticketCode}
                </p>
              </div>

              <div className="mx-auto w-full max-w-[15rem] md:max-w-none">
                <ScannableQrCode
                  value={ticketCode}
                  label="Scannable live ticket QR code"
                  logoUrl={venueConfig.faviconUrl}
                  className="mx-auto w-full max-w-[15rem] p-4"
                />
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2 sm:gap-3">
              <a
                href={getPlatformTicketUrl(bookingReference)}
                className="inline-flex rounded-full border border-[#D8C36A]/40 px-4 py-2.5 text-xs font-semibold text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black sm:px-5 sm:py-3 sm:text-sm"
              >
                View Digital Ticket
              </a>
              {partySize > 1 && (
                <a
                  href={`${getPlatformTicketUrl(bookingReference)}&customise=1`}
                  className="inline-flex rounded-full border border-white/15 px-4 py-2.5 text-xs font-semibold text-zinc-300 transition hover:bg-white hover:text-black sm:px-5 sm:py-3 sm:text-sm"
                >
                  Customise Tickets
                </a>
              )}
              <button
                type="button"
                onClick={downloadTicketPdf}
                className="inline-flex items-center gap-2 rounded-full bg-[#D8C36A] px-4 py-2.5 text-xs font-bold text-black shadow-[0_0_24px_rgba(216,195,106,0.22)] transition hover:bg-[#F2D66C] sm:px-5 sm:py-3 sm:text-sm"
              >
                <span aria-hidden="true">↓</span>
                Download Ticket
              </button>
              {ticketDownloadStatus && (
                <span className="text-sm font-semibold text-emerald-300">
                  {ticketDownloadStatus}
                </span>
              )}
              <BookingFinancialDocuments verification={{ reference: bookingReference, email: customerInfo.email }} />
            </div>
          </div>
        </div>
      </section>
    );
  }

  const publicBookingLocation =
    selectedEntryLocation ??
    (selectedShow ? getShowVenueKey(selectedShow) : null);
  const publicBookingStatus = publicBookingLocation
    ? getPublicBookingSalesStatus(venueConfig, publicBookingLocation)
    : null;
  const isPublicBookingBlocked =
    manualCheckoutRole === "none" &&
    publicBookingStatus &&
    publicBookingStatus.state !== "open";

  if (
    publicBookingLocation &&
    isPublicBookingBlocked &&
    postPaymentStatus === "idle" &&
    !bookingReference
  ) {
    const openingLabel =
      publicBookingStatus.state === "scheduled"
        ? `Bookings Open ${formatPublicBookingOpeningDate(publicBookingStatus.opensAt)}`
        : "Bookings Closed";

    return (
      <main className="grid min-h-screen place-items-center overflow-x-hidden bg-black px-4 py-10 text-white sm:px-6">
        <section className="w-full max-w-2xl rounded-[1.5rem] border border-[#D8C36A]/40 bg-zinc-950 p-6 text-center shadow-[0_0_60px_rgba(216,195,106,0.15)] sm:p-10">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#D8C36A]">
            {getEntryLocationLabel(publicBookingLocation)}
          </p>
          <h1 className="mt-4 text-3xl font-bold uppercase leading-tight text-[#F2D66C] sm:text-5xl">
            {openingLabel}
          </h1>
          <p className="mx-auto mt-5 max-w-lg text-base leading-7 text-zinc-300 sm:text-lg">
            Cape Town remains visible while its public booking window is
            scheduled. Existing guests can still find and manage their
            bookings.
          </p>
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <Link
              href="/"
              className="inline-flex min-h-12 items-center justify-center rounded-full bg-[#D8C36A] px-6 py-3 text-sm font-bold uppercase tracking-[0.12em] text-black transition hover:bg-[#F2D66C]"
            >
              Back to Venues
            </Link>
            <Link
              href={`/find-booking?location=${publicBookingLocation}`}
              className="inline-flex min-h-12 items-center justify-center rounded-full border border-[#D8C36A]/40 px-6 py-3 text-sm font-bold uppercase tracking-[0.12em] text-[#F2D66C] transition hover:bg-[#D8C36A]/10"
            >
              Find My Booking
            </Link>
          </div>
        </section>
      </main>
    );
  }

  return (
    <PublicMaintenanceBoundary>
    <main className="relative isolate z-10 min-h-screen overflow-x-hidden bg-black px-3 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-6 text-white sm:px-6 sm:py-14 lg:py-16">
      {guidedTrainingModuleId && (
        <GuidedTrainingOverlay moduleId={guidedTrainingModuleId} />
      )}
      {renderPostPaymentExperience()}
      {bookingReference && isConfirmationOpen && selectedZone ? (
        renderConfirmedBookingExperience()
      ) : (
      <div className="relative z-10 mx-auto max-w-5xl">
        <h1 className="mb-3.5 text-left text-2xl font-bold min-[390px]:text-3xl sm:mb-4 sm:text-5xl lg:text-6xl">
          {isStaffBookingJourney
            ? `Create ${isCorporateCalendarCheckout ? "Corporate" : "Standard"} Booking`
            : "Book Your Experience"}
        </h1>

        <p className="mb-9 max-w-3xl text-left text-base leading-6 text-zinc-400 sm:mb-14 sm:text-2xl">
          {isStaffBookingJourney
            ? `Show · Guests · Seating · ${isCorporateCalendarCheckout ? "Company" : "Guest"} · Payment · Review`
            : venueConfig.subtitle}
        </p>

        {isLockedCalendarCheckout && (
          <div className="mb-7 rounded-2xl border border-[#D8C36A]/35 bg-[#D8C36A]/10 p-4 sm:mb-9">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#F2D66C]">
                  {isCorporateCalendarCheckout
                    ? "Corporate Booking"
                    : "Standard Booking"}
                </p>
                <p className="mt-1 text-sm font-semibold text-white">
                  {calendarLockStatus || "ACQUIRING SHOW..."}
                </p>
                <p className="mt-1 text-xs leading-5 text-zinc-400">
                  {isStaffBookingJourney
                    ? "Show fixed. Availability is checked again when you create the booking."
                    : "The performance is fixed from the Admin calendar. Live availability is checked again when the booking is created."}
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  if (
                    calendarBookingContext?.lockId &&
                    calendarBookingContext.sessionId
                  ) {
                    await releaseShowEditLock({
                      lockId: calendarBookingContext.lockId,
                      reason: "cancelled",
                      sessionId: calendarBookingContext.sessionId,
                    }).catch(() => undefined);
                  }
                  window.location.assign("/admin?section=shows");
                }}
                className="min-h-11 shrink-0 rounded-full border border-white/20 px-5 py-2.5 text-sm font-semibold text-zinc-200 transition hover:bg-white hover:text-black"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {selectedEntryLocation && (
          <div
            className={
              isLockedCalendarCheckout
                ? "mb-8 flex justify-start sm:mb-10"
                : "-mt-5 mb-8 flex justify-start sm:-mt-10 sm:mb-10"
            }
          >
            <span className="inline-flex rounded-full border border-[#D8C36A]/35 bg-[#D8C36A]/10 px-4 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#F2D66C]">
              {getEntryLocationLabel(selectedEntryLocation)}
            </span>
          </div>
        )}

		        {!isLockedCalendarCheckout && !isStaffBookingJourney && <section className="mb-8 sm:mb-10">
	          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.22em] text-[#D8C36A]">
	            Select your booking type
	          </p>
	          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
	            <button
	              type="button"
	              className="rounded-[1.25rem] border border-[#D8C36A]/45 bg-[#D8C36A]/10 px-5 py-4 text-left shadow-[0_0_24px_rgba(216,195,106,0.08)] transition hover:border-[#F2D66C]/70 sm:px-6"
	            >
	              <span className="block text-sm font-semibold uppercase tracking-[0.16em] text-[#F2D66C]">
	                Standard Booking
	              </span>
	              <span className="mt-1 block text-xs font-semibold uppercase tracking-[0.12em] text-zinc-300">
	                1–19 Guests
	              </span>
	              <span className="mt-2 block text-sm text-zinc-400">
	                Continue with the dinner show booking journey.
	              </span>
	            </button>
	            <Link
	              href="/corporate"
	              className="rounded-[1.25rem] border border-white/15 bg-black/35 px-5 py-4 text-left transition hover:border-[#D8C36A]/60 hover:bg-[#D8C36A]/10 sm:px-6"
	            >
	              <span className="block text-sm font-semibold uppercase tracking-[0.16em] text-white">
	                Corporate Booking
	              </span>
	              <span className="mt-1 block text-xs font-semibold uppercase tracking-[0.12em] text-zinc-300">
	                20+ Guests
	              </span>
	              <span className="mt-2 block text-sm text-zinc-400">
	                Create a business, group, or event enquiry.
	              </span>
	            </Link>
	          </div>
		        </section>}

        <div className="relative mb-6 sm:mb-12">
          <div className="pointer-events-none absolute left-[10%] right-[10%] top-7 hidden h-px bg-white/10 sm:block">
            <div
              className="h-full bg-[#D8C36A]/70 shadow-[0_0_18px_rgba(216,195,106,0.35)] transition-all duration-500"
              style={{
                width: `${Math.max(
                  0,
                  (activeProgressIndex /
                    (bookingProgressSteps.length - 1)) *
                    100,
                )}%`,
              }}
            />
          </div>
          <div className="grid grid-cols-3 gap-x-2 gap-y-4 sm:grid-cols-6 sm:gap-4">
            {bookingProgressSteps.map((step, index) => (
              <div
                key={step.label}
                className={`relative min-w-0 overflow-hidden rounded-2xl px-0.5 text-center transition sm:overflow-visible sm:px-2 ${
                  isStaffBookingJourney
                    ? staffMobileTimelineOrderClasses[index]
                    : mobileTimelineOrderClasses[index]
                } sm:order-none ${
                  step.isComplete || step.isActive
                    ? "text-[#F2D66C]"
                    : "text-zinc-500"
                }`}
              >
                {isStaffBookingJourney &&
                  (index === 0 ||
                    index === 1 ||
                    index === 3 ||
                    index === 4) && (
                    <span
                      className={`pointer-events-none absolute left-[calc(50%+1.25rem)] right-[calc(-50%-0.5rem+1.25rem)] top-5 h-px sm:hidden ${
                        index < activeProgressIndex
                          ? "bg-[#D8C36A]/70 shadow-[0_0_14px_rgba(216,195,106,0.35)]"
                          : "bg-white/10"
                      }`}
                    />
                  )}
                {!isStaffBookingJourney && (index === 0 || index === 1) && (
                  <span
                    className={`pointer-events-none absolute left-[calc(50%+1.25rem)] right-[calc(-50%-0.5rem+1.25rem)] top-5 h-px sm:hidden ${
                      index < activeProgressIndex
                        ? "bg-[#D8C36A]/70 shadow-[0_0_14px_rgba(216,195,106,0.35)]"
                        : "bg-white/10"
                    }`}
                  />
                )}
                {!isStaffBookingJourney && (index === 3 || index === 4) && (
                  <span
                    className={`pointer-events-none absolute left-[calc(-50%-0.5rem+1.25rem)] ${
                      index === 3
                        ? "right-[calc(50%+1rem)]"
                        : "right-[calc(50%+1.25rem)]"
                    } top-5 h-px sm:hidden ${
                      index < activeProgressIndex
                        ? "bg-[#D8C36A]/70 shadow-[0_0_14px_rgba(216,195,106,0.35)]"
                        : "bg-white/10"
                    }`}
                  />
                )}
                {!isStaffBookingJourney && index === 2 && (
                  <>
                    <span
                      className={`pointer-events-none absolute left-[calc(50%+1.25rem)] right-[-0.25rem] top-5 h-px sm:hidden ${
                        index < activeProgressIndex
                          ? "bg-[#D8C36A]/70 shadow-[0_0_14px_rgba(216,195,106,0.35)]"
                          : "bg-white/10"
                      }`}
                    />
                    <span
                      className={`pointer-events-none absolute right-[-0.25rem] top-5 h-[calc(100%+1rem)] w-px sm:hidden ${
                        index < activeProgressIndex
                          ? "bg-[#D8C36A]/70 shadow-[0_0_14px_rgba(216,195,106,0.35)]"
                          : "bg-white/10"
                      }`}
                    />
                  </>
                )}
                {!isStaffBookingJourney && index === 3 && (
                  <span
                    className={`pointer-events-none absolute left-[calc(50%+1rem)] right-[-0.25rem] top-5 h-px sm:hidden ${
                      index < activeProgressIndex
                        ? "bg-[#D8C36A]/70 shadow-[0_0_14px_rgba(216,195,106,0.35)]"
                        : "bg-white/10"
                    }`}
                  />
                )}
                <span className="pointer-events-none absolute left-1/2 top-0 z-[1] h-11 w-11 -translate-x-1/2 rounded-full bg-black sm:h-14 sm:w-14" />
                <button
                  type="button"
                  disabled={!canNavigateBookingStep(index)}
                  onClick={() => setActiveBookingStep(index)}
                  className={`relative z-10 mx-auto mb-2.5 grid h-11 w-11 place-items-center rounded-full border text-sm font-bold transition sm:mb-4 sm:h-14 sm:w-14 sm:text-xl ${
                    step.isComplete || step.isActive
                      ? "border-[#D8C36A]/70 bg-[#D8C36A]/15 text-[#F2D66C] shadow-[0_0_22px_rgba(216,195,106,0.24)]"
                      : "border-white/15 bg-zinc-950/80 text-zinc-500 shadow-[0_0_16px_rgba(0,0,0,0.35)]"
                  } ${
                    canNavigateBookingStep(index)
                      ? "cursor-pointer hover:scale-105 hover:border-[#F2D66C]"
                      : "cursor-not-allowed opacity-50"
                  }`}
                  aria-label={`Go to ${step.label} step`}
                >
                  {index + 1}
                </button>
                <span className="block text-[0.58rem] font-semibold uppercase tracking-[0.1em] sm:text-xs sm:tracking-[0.12em]">
                  {step.label}
                </span>
                {step.summary && (
                  <div className="mt-1 flex flex-col items-center gap-0.5 sm:mt-2 sm:gap-1.5">
                    {step.isSuccessSummary ? (
                      <>
                        <span
                          aria-hidden="true"
                          className="grid h-6 w-6 place-items-center rounded-full bg-emerald-400 text-sm font-black leading-none text-black shadow-[0_0_18px_rgba(52,211,153,0.55)] sm:hidden"
                        >
                          ✓
                        </span>
                        <span className="mx-auto hidden max-w-[12rem] truncate whitespace-nowrap text-lg font-semibold leading-6 text-white sm:block">
                          {step.summary}
                        </span>
                      </>
                    ) : (
                      <span className="mx-auto block max-w-full truncate whitespace-nowrap px-0.5 text-xs font-semibold leading-4 text-white min-[390px]:text-sm sm:max-w-[12rem] sm:px-0 sm:text-lg sm:leading-6">
                        {step.mobileSummary ?? step.summary}
                      </span>
                    )}
                    {canNavigateBookingStep(index) && (
                      <button
                        type="button"
                        onClick={() => setActiveBookingStep(index)}
                        className="grid h-11 w-11 place-items-center text-base font-semibold leading-none text-[#F2D66C] drop-shadow-[0_0_10px_rgba(216,195,106,0.35)] transition hover:scale-110 hover:text-white sm:h-auto sm:w-auto sm:text-xl"
                        aria-label={`Edit ${step.label}`}
                      >
                        ✎
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-6 sm:space-y-10">
          {activeBookingStep === 0 && (
          <div className="relative text-left">
            <p className="zingara-heading text-xl font-bold text-white min-[390px]:text-2xl sm:text-3xl">
              {isStaffBookingJourney ? "Show" : "Step 1 · Select Your Date"}
            </p>
            <p className="zingara-subheading mt-1.5 max-w-2xl text-sm leading-5 text-zinc-300 sm:mt-2 sm:text-lg sm:leading-6">
              {isStaffBookingJourney
                ? "Choose the performance."
                : "Choose your preferred experience date to view live seating availability."}
            </p>

            <button
              type="button"
              onClick={() =>
                setIsCalendarOpen((currentValue) => !currentValue)
              }
              className="group relative z-10 mt-4 flex w-full max-w-xs items-center justify-between gap-3 rounded-2xl border border-[#8D7A2F]/45 bg-zinc-950 px-4 py-2.5 text-left shadow-2xl shadow-black/20 transition hover:border-[#D8C36A]/70 sm:max-w-sm sm:py-3"
            >
              <span>
                <span className="block text-xs font-semibold uppercase tracking-[0.18em] text-[#D8C36A]">
                  Date
                </span>
                <span className="mt-1 block text-base font-bold text-white sm:text-lg">
                  {showLoadStatus === "loading"
                    ? "Loading shows..."
                    : getDateDisplay(selectedShowDate)}
                </span>
              </span>
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/15 text-[#F2D66C] transition group-hover:border-[#D8C36A] sm:h-10 sm:w-10">
                <span className="relative h-5 w-5 rounded-[0.25rem] border-2 border-current">
                  <span className="absolute left-0 right-0 top-1.5 border-t-2 border-current" />
                  <span className="absolute -top-1 left-1 h-2 w-0.5 rounded-full bg-current" />
                  <span className="absolute -top-1 right-1 h-2 w-0.5 rounded-full bg-current" />
                </span>
              </span>
            </button>

            {isCalendarOpen && (
              <div className="absolute left-0 z-40 mt-2 w-full max-w-[17rem] rounded-[1.25rem] border border-[#D8C36A]/30 bg-[#070505] p-2.5 shadow-2xl shadow-[#8D7A2F]/20 sm:mt-3 sm:w-80 sm:max-w-xs sm:rounded-[1.5rem] sm:p-3">
                <div className="mb-2 flex items-center justify-between sm:mb-3">
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonth((currentMonth) =>
                        shiftMonth(currentMonth, -1),
                      )
                    }
                    className="grid h-7 w-7 place-items-center rounded-full border border-white/15 text-base text-zinc-300 transition hover:border-[#D8C36A] hover:text-[#F2D66C] sm:h-8 sm:w-8 sm:text-lg"
                    aria-label="Previous month"
                  >
                    ‹
                  </button>
                <p className="text-sm font-bold text-white sm:text-base">
                  {getCalendarMonthLabel(calendarMonth)}
                </p>
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonth((currentMonth) =>
                        shiftMonth(currentMonth, 1),
                      )
                    }
                    className="grid h-7 w-7 place-items-center rounded-full border border-white/15 text-base text-zinc-300 transition hover:border-[#D8C36A] hover:text-[#F2D66C] sm:h-8 sm:w-8 sm:text-lg"
                    aria-label="Next month"
                  >
                    ›
                  </button>
                </div>

                {showLoadStatus === "loading" && (
                  <div
                    className="rounded-xl border border-[#D8C36A]/20 bg-[#D8C36A]/5 px-3 py-5 text-center text-sm font-semibold text-[#F2D66C]"
                    role="status"
                  >
                    Loading shows...
                  </div>
                )}

                {showLoadStatus === "error" && (
                  <div
                    className="rounded-xl border border-red-300/25 bg-red-950/20 px-3 py-4 text-center"
                    role="alert"
                  >
                    <p className="text-sm font-semibold text-red-100">
                      Shows could not be loaded.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setShowLoadRetryToken((currentToken) => currentToken + 1)
                      }
                      className="mt-3 rounded-full border border-red-200/30 px-4 py-1.5 text-xs font-semibold text-red-100 transition hover:bg-red-100 hover:text-red-950"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {showLoadStatus === "success" &&
                  locationVisibleShows.length === 0 && (
                    <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-5 text-center text-sm text-zinc-300">
                      No shows are available for this location.
                    </div>
                  )}

                {showLoadStatus === "success" &&
                  locationVisibleShows.length > 0 && (
                  <>
                <div className="grid grid-cols-7 gap-1">
                  {calendarWeekdays.map((weekday) => (
                    <p
                      key={weekday}
                      className="text-center text-[0.6rem] font-semibold uppercase tracking-[0.1em] text-zinc-500 sm:text-xs sm:tracking-[0.12em]"
                    >
                      {weekday}
                    </p>
                  ))}

                  {calendarDays.map((dateValue, index) => {
                    if (!dateValue) {
                      return (
                        <span
                          key={`blank-${index}`}
                          className="aspect-square rounded-lg"
                        />
                      );
                    }

                    const day = Number(dateValue.split("-")[2]);
                    const dateStatus = getDateCalendarStatus(
                      locationVisibleShows.filter(
                        (show) => show.date === dateValue,
                      ),
                      isStaffBookingJourney,
                    );
                    const dateShows = locationVisibleShows.filter(
                      (show) => show.date === dateValue,
                    );
                    const isAvailableDate =
                      showDateSet.has(dateValue) &&
                      dateShows.some(
                        (show) =>
                          (isGuestBookableShow(show) ||
                            getGuestShowStatus(show) === "sold-out") &&
                          !isShowPastPublicCutoff(show),
                      );
                    const dateCutoffClosed =
                      dateShows.length > 0 &&
                      dateShows.every((show) => isShowPastPublicCutoff(show));
                    const isSelectedDate =
                      selectedShowDate === dateValue;

                    return (
                      <button
                        key={dateValue}
                        type="button"
                        disabled={!isAvailableDate}
                        onClick={() => selectShowDate(dateValue)}
                        title={
                          dateCutoffClosed
                            ? "Online bookings closed"
                            : dateStatus
                            ? bookingCalendarStatusLabels[dateStatus]
                            : "Unavailable"
                        }
                        className={`aspect-square rounded-lg border text-xs font-semibold transition sm:rounded-xl sm:text-sm ${
                          isSelectedDate
                            ? "border-white bg-[#D8C36A] text-black shadow-[0_0_28px_rgba(216,195,106,0.35)]"
                            : dateCutoffClosed
                              ? "cursor-not-allowed border-white/10 bg-zinc-900/60 text-zinc-500"
                            : dateStatus
                              ? bookingCalendarStatusClasses[dateStatus]
                              : "cursor-not-allowed border-white/5 bg-zinc-900/60 text-zinc-700"
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5 text-[0.52rem] font-semibold uppercase tracking-[0.08em] text-zinc-400 sm:mt-4 sm:gap-2 sm:text-[0.6rem]">
                  {bookingCalendarLegend.map(({ label, status }) => (
                    <span
                      key={status}
                      className="inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          status === "active"
                            ? "bg-[#D8C36A]"
                            : status === "full-show-buyout"
                              ? "bg-sky-300"
                              : status === "sold-out"
                                ? "bg-red-300"
                                : "bg-zinc-500"
                        }`}
                      />
                      {label}
                    </span>
                  ))}
                </div>
                  </>
                )}
              </div>
            )}
          </div>
          )}

          {selectedShowDate && (activeBookingStep === 0 || !selectedShowId) && (
            <div className="text-left">
              <p className="zingara-subheading mb-3 text-lg text-zinc-300">
                {isStaffBookingJourney ? "Show time" : "Select Your Experience Date"}
              </p>

              <div className="flex max-w-md flex-wrap justify-start gap-3">
                {selectedDateShows.map((show) => {
                  const isSelectedTime = selectedShowId === show.id;
                  const showStatus = getGuestShowStatus(
                    show,
                    isStaffBookingJourney,
                  );
                  const cutoffClosed = isShowPastPublicCutoff(show);
                  const isBookableTime =
                    isGuestBookableShow(show) && !cutoffClosed;

                  return (
                    <div className="w-full" key={show.id}>
                    <button
                      type="button"
                      disabled={!isBookableTime}
                      onClick={() => selectShowTime(show.id)}
                      className={`w-full rounded-2xl border px-4 py-3 text-left transition sm:px-5 sm:py-4 ${
                        isSelectedTime
                          ? "border-white bg-[#D8C36A] text-black shadow-[0_0_28px_rgba(216,195,106,0.25)]"
                          : isBookableTime
                            ? "border-[#8D7A2F]/35 bg-zinc-950 text-white hover:border-[#D8C36A] hover:bg-[#171006]"
                            : "cursor-not-allowed border-white/10 bg-zinc-950/60 text-zinc-500"
                      }`}
                    >
                      <span className="block text-base font-bold sm:text-lg">
                        {getDateDisplay(show.date)}
                      </span>
                      <span className="mt-3 grid grid-cols-2 gap-3 text-xs uppercase tracking-[0.1em]">
                        <span>
                          <span className="block opacity-65">{isStaffBookingJourney ? "Doors" : "Grounds Open"}</span>
                          <span className="mt-1 block text-base font-bold normal-case tracking-normal">
                            {getCustomerExperienceTimes(venueConfig, getShowVenueKey(show))?.groundsOpen}
                          </span>
                        </span>
                        <span>
                          <span className="block opacity-65">{isStaffBookingJourney ? "Show" : "Show Starts"}</span>
                          <span className="mt-1 block text-base font-bold normal-case tracking-normal">
                            {getCustomerExperienceTimes(venueConfig, getShowVenueKey(show))?.showStarts}
                          </span>
                        </span>
                      </span>
                      <span
                        className={`mt-2 inline-flex rounded-full border px-2 py-0.5 text-[0.58rem] font-semibold uppercase tracking-[0.12em] ${
                          showStatus === "active"
                            ? "border-[#D8C36A]/35 text-[#F2D66C]"
                            : showStatus === "full-show-buyout"
                              ? "border-sky-300/35 text-sky-200"
                            : showStatus === "special-event"
                              ? "border-white/10 text-zinc-500"
                              : showStatus === "sold-out"
                                ? "border-red-300/35 text-red-200"
                                : showStatus === "blackout"
                                  ? "border-sky-300/35 text-sky-200"
                                  : showStatus === "unavailable"
                                    ? "border-white/10 text-zinc-500"
                                    : "border-zinc-500/35 text-zinc-400"
                        }`}
                      >
                        {cutoffClosed
                          ? "Online bookings closed"
                          : bookingCalendarStatusLabels[showStatus]}
                      </span>
                    </button>
                    {secretGuestListEnabled &&
                      !isStaffBookingJourney &&
                      showStatus === "sold-out" &&
                      !cutoffClosed && (
                        <div className="mt-2 rounded-2xl border border-[#D8C36A]/30 bg-[#D8C36A]/5 p-4">
                          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#D8C36A]">The Secret Guest List</p>
                          <p className="mt-1.5 text-sm leading-5 text-zinc-300">Sold out? Not so fast… we might still have a trick up our sleeve.</p>
                          <button className="mt-3 min-h-11 rounded-full bg-[#D8C36A] px-5 text-sm font-bold uppercase tracking-[0.08em] text-black transition hover:bg-[#F2D66C]" onClick={() => setSecretGuestListShowId(show.id)} type="button">See If There&apos;s Room</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {selectedShowId && (
            <>
              {activeBookingStep === 1 && (
                <YourEvening
                  settings={venueConfig}
                  location={selectedEntryLocation ?? getShowVenueKey(selectedShow)}
                  className="mb-6"
                />
              )}

          {activeBookingStep === 1 && (
          <div data-training-scope="training-booking-guests" className="max-w-5xl rounded-[1.5rem] border border-[#8D7A2F]/30 bg-zinc-950/70 p-3.5 sm:rounded-[2rem] sm:p-5">
            <div className="flex flex-col gap-3">
              <div className="min-w-0">
                <p className="zingara-heading text-xl font-bold text-white sm:text-3xl">
                  {isStaffBookingJourney ? "Guests" : "Step 2 · Guests"}
                </p>
                <p className="zingara-subheading mt-1.5 max-w-3xl text-sm leading-5 text-zinc-300 sm:mt-2 sm:text-lg sm:leading-6">
                  {isCorporateCalendarCheckout
                    ? "Enter the agreed number of guests."
                    : isStaffBookingJourney
                      ? "Enter the number of guests."
                      : "Choose 1 to 19 guests. Parties of 20 or more are handled through Corporate Booking."}
                </p>
              </div>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <div className="grid w-full grid-cols-[2.5rem_1fr_2.5rem] items-center rounded-full border border-[#8D7A2F]/35 bg-zinc-950 p-1 sm:inline-flex sm:w-auto">
                <button
                  type="button"
                  onClick={() => selectPartySize(Math.max(1, partySize - 1))}
                  className="grid h-10 w-10 place-items-center rounded-full text-xl text-zinc-300 transition hover:bg-white hover:text-black"
                  aria-label="Decrease guests"
                >
                  −
                </button>
                {isCorporateCalendarCheckout ? (
                  <label className="min-w-0 px-2 text-center">
                    <span className="sr-only">Number of guests</span>
                    <input
                      aria-label="Number of guests"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={maximumCorporateGuestCount}
                      step={1}
                      value={partySize}
                      onChange={(event) => {
                        const nextPartySize = Number(event.target.value);

                        if (Number.isInteger(nextPartySize)) {
                          selectPartySize(nextPartySize);
                        }
                      }}
                      className="w-24 rounded-lg border border-[#8D7A2F]/45 bg-black px-2 py-1.5 text-center text-sm font-bold text-[#F2D66C] outline-none focus:border-[#F2D66C] sm:text-base"
                    />
                  </label>
                ) : (
                  <span className="min-w-0 whitespace-nowrap px-3 text-center text-sm font-bold text-[#F2D66C] sm:min-w-24 sm:px-4 sm:text-base lg:text-lg">
                    {partySize} {partySize === 1 ? "Guest" : "Guests"}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() =>
                    selectPartySize(
                      Math.min(
                        isCorporateCalendarCheckout
                          ? maximumCorporateGuestCount
                          : corporatePartySizeThreshold,
                        partySize + 1,
                      ),
                    )
                  }
                  className="grid h-10 w-10 place-items-center rounded-full text-xl text-zinc-300 transition hover:bg-white hover:text-black"
                  aria-label="Increase guests"
                >
                  +
                </button>
                </div>

                <div className="flex gap-2">
                  {isStaffBookingJourney && !isLockedCalendarCheckout && (
                    <button
                      type="button"
                      onClick={() => setActiveBookingStep(0)}
                      className="min-h-11 rounded-full border border-white/15 px-4 py-2.5 text-sm font-semibold text-zinc-300 transition hover:border-white/35 hover:text-white"
                    >
                      Back
                    </button>
                  )}
                  <button
                    type="button"
                    data-training-control="training-booking-guests"
                    data-training-value={String(partySize)}
                    onClick={() => setActiveBookingStep(2)}
                    className="min-h-11 whitespace-nowrap rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-zinc-300 sm:px-6 sm:py-3"
                  >
                    Continue
                  </button>
                </div>
              </div>
            </div>
          </div>
          )}

          {activeBookingStep === 2 && (
          <div>
            <div className="mb-3 flex flex-col gap-3 lg:mb-6 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <p className="zingara-heading text-xl font-bold text-white sm:text-3xl">
                  {isStaffBookingJourney ? "Seating section" : "Step 3 · Seating Experience"}
                </p>
                <p className="zingara-subheading mt-1.5 max-w-2xl text-xs leading-5 text-zinc-300 min-[390px]:text-sm sm:mt-2 sm:text-lg sm:leading-7">
                  {isStaffBookingJourney
                    ? "Choose a section."
                    : "Choose a section from the Zingara venue map. Availability is based on party size and remaining seats in each section."}
                </p>
              </div>
              <div className="flex flex-nowrap gap-1 text-[8px] font-semibold uppercase tracking-[0.04em] text-zinc-400 sm:gap-1.5 sm:text-[9px]">
                <span className="inline-flex h-5 items-center gap-1 whitespace-nowrap rounded border border-emerald-300/25 bg-emerald-950/20 px-1.5 leading-none text-emerald-300">
                  <span className="h-[3px] w-[3px] rounded-full bg-emerald-300" />
                  Available
                </span>
                <span className="inline-flex h-5 items-center gap-1 whitespace-nowrap rounded border border-amber-300/25 bg-amber-950/20 px-1.5 leading-none text-amber-200">
                  <span className="h-[3px] w-[3px] rounded-full bg-amber-300" />
                  Limited
                </span>
                <span className="inline-flex h-5 items-center gap-1 whitespace-nowrap rounded border border-zinc-700 bg-black/30 px-1.5 leading-none text-zinc-500">
                  <span className="h-[3px] w-[3px] rounded-full bg-zinc-600" />
                  Unavailable
                </span>
              </div>
            </div>

            <div className="relative overflow-hidden rounded-[1.25rem] border border-[#8D7A2F]/40 bg-black p-1.5 shadow-2xl shadow-[#8D7A2F]/10 sm:rounded-[2rem] sm:p-5 lg:p-6">
              <div
                className="relative mx-auto w-full max-w-[380px]"
                style={{ aspectRatio: "473.96 / 397.84" }}
              >
                <img
                  src="/brand/final_venue_floorplan.svg"
                  alt="Zingara venue seating floorplan"
                  className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain"
                />

                <svg
                  className="absolute inset-0 h-full w-full"
                  viewBox="0 0 473.96 397.84"
                >
                  {boothsZone &&
                    renderVenueSvgHotspot({
                      label: "Booths",
                      option: boothsZone,
                      children: (
                        <path
                          d={boothsHotspotPath}
                          fillRule="evenodd"
                        />
                      ),
                    })}

                  {middleRingZone &&
                    renderVenueSvgHotspot({
                      label: "Middle Ring",
                      option: middleRingZone,
                      children: (
                        <path
                          d={middleRingHotspotPath}
                          fillRule="evenodd"
                        />
                      ),
                    })}

                  {goldenCircleZone &&
                    renderVenueSvgHotspot({
                      label: "Golden Circle",
                      option: goldenCircleZone,
                      children: <path d={goldenCircleHotspotPath} />,
                    })}

                  {elevatedStageZone &&
                    renderVenueSvgHotspot({
                      label: "Elevated Stage",
                      option: elevatedStageZone,
                      children: (
                        <>
                          <path d={elevatedStageHotspotPath} />
                          <circle cx="197.8" cy="199.47" r="27.17" />
                        </>
                      ),
                    })}

                  {royalBalconyZone && (
                    <>
                      {renderVenueSvgHotspot({
                        label: "Royal Balcony Upper",
                        option: royalBalconyZone,
                        regionKey: "royal-balcony-upper",
                        children: (
                          <path d={royalBalconyUpperHotspotPath} />
                        ),
                      })}
                      {renderVenueSvgHotspot({
                        label: "Royal Balcony Lower",
                        option: royalBalconyZone,
                        regionKey: "royal-balcony-lower",
                        children: (
                          <path d={royalBalconyLowerHotspotPath} />
                        ),
                      })}
                    </>
                  )}
                </svg>
              </div>
            </div>

            <div className="mt-4 rounded-2xl border border-[#8D7A2F]/35 bg-black/35 p-4 shadow-[0_0_28px_rgba(216,195,106,0.08)]">
              <p className="text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-[#D8C36A]">
                Selected Seating
              </p>

              {selectedZone ? (
                (() => {
                  const availability = getZoneAvailability(selectedZone);
                  const staffAvailability = isStaffBookingJourney
                    ? getStaffZoneAvailability(selectedZone, availability.remainingSeats)
                    : null;
                  const status = availability.availabilityMessage;
                  const statusClass = availability.requiresFloorAssignment
                    ? "border-sky-300/45 bg-sky-950/25 text-sky-100"
                    : availability.isLimited
                    ? "border-amber-300/45 bg-amber-950/25 text-amber-100"
                    : "border-emerald-300/35 bg-emerald-950/20 text-emerald-200";

                  return (
                    <>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <h3 className="text-lg font-semibold text-white">
                          {selectedZone.title}
                        </h3>
                        <span
                          className={`inline-flex w-fit items-center rounded-md border px-2 py-0.5 text-[0.6rem] font-semibold uppercase tracking-[0.08em] ${statusClass}`}
                        >
                          {status}
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm leading-5 text-zinc-300">
                        {selectedZone.description}
                      </p>
                      <p className="mt-2 text-sm font-semibold text-[#F2D66C]">
                        {formatCurrency(
                          getDisplayedZonePrice(selectedZone),
                        )}{isStaffBookingJourney ? " per guest" : ` pp · ${formatSeatingPreviewSeatAvailability(availability.remainingSeats)}`}
                      </p>
                      {staffAvailability && (
                        <p className="mt-1 text-sm font-semibold text-white">
                          {staffAvailability.label} · {staffAvailability.seatsLabel}
                        </p>
                      )}
                      {staffAvailability?.extraSeatsLabel && (
                        <p className="mt-1 text-xs leading-5 text-zinc-400" title={staffBookingExtraSeatingHelp}>
                          {staffAvailability.extraSeatsLabel}. {staffBookingExtraSeatingHelp}
                        </p>
                      )}
                      {!isCorporateCalendarCheckout && selectedZone.id === "royal-booths" && (
                        <p className="mt-1.5 text-xs font-semibold uppercase text-zinc-300">
                          From 4 Guests · Larger Groups Use Multiple Booths
                        </p>
                      )}
                      {availability.requiresFloorAssignment && (
                        <p className="mt-2 text-sm text-sky-100">
                          {isStaffBookingJourney
                            ? "Table needed. Assign a table later in Floor."
                            : "Zone capacity is available. Physical table allocation will be completed in Floor Operations."}
                        </p>
                      )}
                      {manualCheckoutRole !== "none" &&
                        publicSalesOpenByZone[selectedZone.id] === false && (
                          <p className="mt-2 text-sm font-semibold text-amber-100">
                            This seating zone is currently closed for public sales.
                          </p>
                        )}
                      <div className="mt-4 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedZone(null)}
                          className="min-h-11 rounded-full border border-[#D8C36A]/35 px-4 py-2.5 text-sm font-semibold text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black"
                        >
                          {isStaffBookingJourney ? "Choose another" : "Change Seating"}
                        </button>
                        <button
                          type="button"
                          data-training-control="training-booking-details-open"
                          onClick={handleSeatingContinue}
                          className="min-h-11 flex-1 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-black transition hover:bg-zinc-300 sm:flex-none"
                        >
                          Continue to Details
                        </button>
                      </div>
                    </>
                  );
                })()
              ) : (
                <>
                  <p className="mt-2 text-sm text-zinc-400">
                    Choose a section from the floorplan to review
                    seating details.
                  </p>
                  <button
                    type="button"
                    disabled
                    className="mt-4 min-h-11 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-black opacity-40"
                  >
                          Continue to Details
                  </button>
                </>
              )}
            </div>
            {canJoinWaitlist && (
              isStaffBookingJourney ? (
                <div className="mt-6 rounded-2xl border border-amber-300/30 bg-amber-950/20 p-5 text-amber-100">
                  <p className="text-sm font-semibold uppercase tracking-[0.16em]">Not enough seats</p>
                  <p className="mt-2 text-sm leading-6">Not enough seats for {partySize} {partySize === 1 ? "guest" : "guests"}. Choose another section, guest count or show.</p>
                </div>
              ) : secretGuestListEnabled ? (
                <div className="mt-6 rounded-2xl border border-[#D8C36A]/35 bg-[#D8C36A]/5 p-5 text-white">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#D8C36A]">The Secret Guest List</p>
                  <h3 className="mt-1.5 text-xl font-bold">Sold out? Not so fast…</h3>
                  <p className="mt-2 text-sm leading-6 text-zinc-300">The tent may be full, but we might just have a trick up our sleeve. Tell us when you&apos;d like to join the magic and how many seats you&apos;re after.</p>
                  <button className="mt-4 min-h-11 rounded-full bg-[#D8C36A] px-5 text-sm font-bold uppercase tracking-[0.08em] text-black transition hover:bg-[#F2D66C]" onClick={() => setSecretGuestListShowId(selectedShowId)} type="button">See If There&apos;s Room</button>
                </div>
              ) : null
            )}
          </div>
          )}
            </>
          )}

          {selectedZone && activeBookingStep === 3 && (
            <section data-training-scope="training-booking-details" className="mt-5 rounded-[1.25rem] border border-[#8D7A2F]/35 bg-[radial-gradient(circle_at_top,#18100A_0%,#111_48%,#050505_100%)] p-3.5 shadow-2xl shadow-black/25 sm:mt-10 sm:rounded-[2rem] sm:p-6">
              <div className="mb-4 sm:mb-6">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#D8C36A] sm:text-sm">
                  {isStaffBookingJourney ? (isCorporateCalendarCheckout ? "Company" : "Guest") : "Step 4"}
                </p>
                <h2 className="mt-1.5 text-2xl font-bold sm:mt-2 sm:text-3xl">
                  {isStaffBookingJourney
                    ? isCorporateCalendarCheckout
                      ? "Company & contact"
                      : "Find or create customer"
                    : "Guest Details"}
                </h2>
                <p className="mt-2 text-sm leading-5 text-zinc-300 sm:mt-3 sm:text-base sm:leading-6">
                  {isStaffBookingJourney
                    ? isCorporateCalendarCheckout
                      ? "Enter the company and contact person."
                      : "Enter the guest's name, email and mobile number."
                    : "Add the lead guest details before moving to payment."}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
                {isCorporateCalendarCheckout && (
                  <label className="block sm:col-span-2">
                    <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400 sm:mb-2 sm:text-sm">
                      Company
                    </span>
                    <input
                      value={corporateCompany}
                      onChange={(event) => setCorporateCompany(event.target.value)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm sm:rounded-2xl sm:p-3 sm:text-base"
                    />
                  </label>
                )}
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400 sm:mb-2 sm:text-sm">
                      {isCorporateCalendarCheckout ? "Contact person" : "Name"} <span aria-hidden="true">*</span>
                  </span>
                  <input
                    required
                    aria-invalid={Boolean(customerValidationErrors.name)}
                    aria-describedby={
                      customerValidationErrors.name
                        ? "booking-name-error"
                        : undefined
                    }
                    autoComplete="name"
                    data-booking-field="name"
                    value={customerInfo.name}
                    onBlur={() => validateCustomerField("name")}
                    onChange={(event) =>
                      updateCustomerField("name", event.target.value)
                    }
                    className={`w-full rounded-xl border bg-zinc-950 px-3 py-2.5 text-sm sm:rounded-2xl sm:p-3 sm:text-base ${customerValidationErrors.name ? "border-red-400" : "border-zinc-700"}`}
                  />
                  {customerValidationErrors.name && (
                    <span
                      id="booking-name-error"
                      className="mt-1.5 block text-sm font-semibold text-red-200"
                    >
                      {customerValidationErrors.name}
                    </span>
                  )}
                </label>

                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400 sm:mb-2 sm:text-sm">
                    Email Address{" "}
                    {!isTrustedManualCheckout && <span aria-hidden="true">*</span>}
                  </span>
                  <input
                    required={!isTrustedManualCheckout}
                    aria-invalid={Boolean(customerValidationErrors.email)}
                    aria-describedby={
                      customerValidationErrors.email
                        ? "booking-email-error"
                        : undefined
                    }
                    autoComplete="email"
                    data-booking-field="email"
                    type="email"
                    value={customerInfo.email}
                    onBlur={() => validateCustomerField("email")}
                    onChange={(event) =>
                      updateCustomerField("email", event.target.value)
                    }
                    className={`w-full rounded-xl border bg-zinc-950 px-3 py-2.5 text-sm sm:rounded-2xl sm:p-3 sm:text-base ${customerValidationErrors.email ? "border-red-400" : "border-zinc-700"}`}
                  />
                  {customerValidationErrors.email && (
                    <span
                      id="booking-email-error"
                      className="mt-1.5 block text-sm font-semibold text-red-200"
                    >
                      {customerValidationErrors.email}
                    </span>
                  )}
                </label>

                <label className="block sm:col-span-2">
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400 sm:mb-2 sm:text-sm">
                    Mobile Number{" "}
                    {isCorporateCalendarCheckout ? (
                      <span className="normal-case text-zinc-500">(Optional)</span>
                    ) : !isTrustedManualCheckout ? (
                      <span aria-hidden="true">*</span>
                    ) : null}
                  </span>
                  <InternationalPhoneInput
                    required={!isTrustedManualCheckout}
                    aria-invalid={Boolean(customerValidationErrors.phone)}
                    aria-describedby={
                      customerValidationErrors.phone
                        ? "booking-phone-error"
                        : undefined
                    }
                    data-booking-field="phone"
                    value={customerInfo.phone}
                    onBlur={() => validateCustomerField("phone")}
                    onChange={(value) => updateCustomerField("phone", value)}
                  />
                  {customerValidationErrors.phone && (
                    <span
                      id="booking-phone-error"
                      className="mt-1.5 block text-sm font-semibold text-red-200"
                    >
                      {customerValidationErrors.phone}
                    </span>
                  )}
                </label>

                <label className="block sm:col-span-2">
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400 sm:mb-2 sm:text-sm">
                    Notes / Preferences
                  </span>
                  <textarea
                    value={customerNotes}
                    onChange={(event) =>
                      setCustomerNotes(event.target.value)
                    }
                    placeholder="Dietary requirements, celebration notes, access needs, or seating preferences."
                    className="min-h-20 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm sm:min-h-24 sm:rounded-2xl sm:p-3 sm:text-base"
                  />
                </label>
              </div>

              <AttendingGuestField value={attendingGuestName} onChange={setAttendingGuestName} />

              {isTrustedManualCheckout && customerMatches.length > 0 && (
                <div className="mt-4 rounded-xl border border-[#D8C36A]/25 bg-black/35 p-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#F2D66C]">
                    {isStaffBookingJourney ? "Select existing customer" : "Existing Customer Match"}
                  </p>
                  <div className="mt-2 space-y-2">
                    {customerMatches.map((customer) => (
                      <button
                        key={customer.id}
                        type="button"
                        onClick={() => {
                          setCustomerInfo({
                            email: customer.email ?? customerInfo.email,
                            name: [customer.first_name, customer.surname]
                              .filter(Boolean)
                              .join(" "),
                            phone: customer.mobile ?? customerInfo.phone,
                          });
                          setSelectedExistingCustomerId(customer.id);
                          setCustomerMatches([]);
                        }}
                        className="flex min-h-11 w-full flex-col rounded-xl border border-white/10 px-3 py-2 text-left text-sm transition hover:border-[#D8C36A]/50 hover:bg-[#D8C36A]/10"
                      >
                        <span className="font-semibold text-white">
                          {[customer.first_name, customer.surname].filter(Boolean).join(" ")}
                        </span>
                        <span className="mt-0.5 break-words text-xs text-zinc-400">
                          {[customer.email, customer.mobile].filter(Boolean).join(" · ")}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {publicBookingGuidance && (
                <p
                  aria-live="polite"
                  className="mt-4 rounded-xl border border-amber-300/30 bg-amber-950/25 px-4 py-3 text-sm font-semibold leading-5 text-amber-100"
                  role="status"
                >
                  {publicBookingGuidance}
                </p>
              )}

              <div className="mt-5 flex flex-wrap gap-2 sm:mt-6">
                {isStaffBookingJourney && (
                  <button
                    type="button"
                    onClick={() => setActiveBookingStep(2)}
                    className="min-h-11 rounded-full border border-white/15 px-5 py-2.5 text-sm font-semibold text-zinc-300 transition hover:border-white/35 hover:text-white"
                  >
                    Back
                  </button>
                )}
                <button
                  type="button"
                  data-training-control="training-booking-details"
                  data-training-value={
                    customerDetailsComplete &&
                    (!isCorporateCalendarCheckout || corporateCompany.trim())
                      ? "valid"
                      : "invalid"
                  }
                  onClick={handleGuestDetailsContinue}
                  className="min-h-11 rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black transition hover:bg-zinc-300 disabled:cursor-not-allowed disabled:opacity-40 sm:py-3 sm:text-base"
                >
                  Continue to Payment
                </button>
              </div>
            </section>
          )}

          {selectedZone && activeBookingStep === 4 && (
            <div data-training-scope="training-booking-payment" className="mt-5 rounded-[1.25rem] border border-[#8D7A2F]/35 bg-[radial-gradient(circle_at_top,#18100A_0%,#111_48%,#050505_100%)] p-3.5 shadow-2xl shadow-black/25 sm:mt-10 sm:rounded-[2rem] sm:p-6">
              <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#D8C36A] sm:text-sm">
                    {isStaffBookingJourney ? "Payment" : "Step 5"}
                  </p>
                  <h2 className="mt-1.5 text-2xl font-bold sm:mt-2 sm:text-3xl">
                    {isStaffBookingJourney ? "Payment & review" : "Payment Summary"}
                  </h2>
                  <p className="mt-2 text-sm leading-5 text-zinc-300 sm:mt-3 sm:text-base sm:leading-6">
                    {isSettledComplimentary
                      ? "Review the complimentary booking details, then confirm the reservation."
                      : isCorporateInvoice
                        ? "Review the Corporate booking and invoice / EFT settlement state. No online checkout or payment link will be created."
                      : isStaffBookingJourney
                        ? "Choose how payment will be handled, then review the booking."
                        : requiresFullPayment
                          ? "Review the full amount due, then continue to secure checkout. This performance requires full payment."
                          : publicDepositOnly ? "Review your deposit, then continue to secure checkout." : "Review the amount due today, then continue to secure checkout."}
                  </p>
                </div>
                <span className="w-fit rounded-full border border-[#D8C36A]/30 bg-black/30 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[#F2D66C] sm:px-4 sm:py-2 sm:text-sm">
                  Seating section selected
                </span>
              </div>

              {manualCheckoutRole !== "none" && (
                <div className="mb-4 rounded-xl border border-[#D8C36A]/30 bg-black/35 p-4 sm:mb-5 sm:rounded-2xl">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#F2D66C]">
                    Staff Pricing
                  </p>
                  <div
                    data-training-scope="training-booking-rate"
                    className={`mt-3 grid gap-2 ${canUseFriendsAndFamily ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2"}`}
                    role="group"
                    aria-label="Staff pricing"
                  >
                    <button
                      data-training-control="training-booking-rate"
                      data-training-value="standard"
                      type="button"
                      aria-pressed={staffPricingMode === "standard"}
                      onClick={() => {
                        setStaffPricingMode("standard");
                        setComplimentaryCategory(null);
                      }}
                      className={`min-h-11 rounded-lg border px-3 py-2 text-xs font-semibold uppercase ${staffPricingMode === "standard" ? "border-[#D8C36A] bg-[#D8C36A] text-black" : "border-white/15 text-zinc-300"}`}
                    >
                      Standard Rate
                    </button>
                    {canUseFriendsAndFamily && (
                      <button
                        type="button"
                        aria-pressed={isFriendsAndFamily}
                        onClick={() => {
                          setStaffPricingMode("friends-family");
                          setGuestAllocationMode(false);
                          setGuestAllocationDraft([]);
                          setComplimentaryCategory(null);
                          setSelectedTemporaryTableId("");
                          setPromoCodeInput("");
                          setPromoValidationPreview(null);
                        }}
                        className={`min-h-11 rounded-lg border px-3 py-2 text-xs font-semibold uppercase ${isFriendsAndFamily ? "border-[#D8C36A] bg-[#D8C36A] text-black" : "border-white/15 text-zinc-300"}`}
                      >
                        Friends &amp; Family
                      </button>
                    )}
                    {!requiresFullPayment && (
                      <button
                        data-training-control="training-booking-rate"
                        data-training-value="complimentary"
                        type="button"
                        aria-pressed={isComplimentary}
                        onClick={() => {
                          setStaffPricingMode("complimentary");
                          setGuestAllocationMode(false);
                          setGuestAllocationDraft([]);
                          setComplimentaryCategory(
                            isCorporateCalendarCheckout || guidedTrainingModuleId
                              ? "standard"
                              : null,
                          );
                          setCorporatePaymentBasis("online");
                          setPaymentOption("full");
                          setSelectedTemporaryTableId("");
                          setPromoCodeInput("");
                          setPromoValidationPreview(null);
                        }}
                        className={`min-h-11 rounded-lg border px-3 py-2 text-xs font-semibold uppercase ${isComplimentary ? "border-[#D8C36A] bg-[#D8C36A] text-black" : "border-white/15 text-zinc-300"}`}
                      >
                        Complimentary
                      </button>
                    )}
                  </div>
                  {isComplimentary && (
                    <div
                      className="mt-3 grid grid-cols-3 gap-2"
                      role="group"
                      aria-label="Complimentary category"
                    >
                      {([
                        ["standard", "Standard COMP"],
                        ["media", "Media COMP"],
                        ["tradex", "Tradex COMP"],
                      ] as const).map(([category, label]) => (
                        <button
                          key={category}
                          type="button"
                          aria-pressed={complimentaryCategory === category}
                          onClick={() => setComplimentaryCategory(category)}
                          className={`min-h-11 rounded-full border px-2 py-2 text-xs font-semibold uppercase ${complimentaryCategory === category ? "border-[#D8C36A] bg-[#D8C36A] text-black" : "border-white/15 text-zinc-300"}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="mt-2 text-xs text-zinc-400">
                    {isComplimentary
                      ? resolvedComplimentaryCategory
                        ? `${resolvedComplimentaryCategory === "standard" ? "Standard" : resolvedComplimentaryCategory === "media" ? "Media" : "Tradex"} COMP · R0 payable. Internal cash-up value ${formatCurrency(complimentaryCategoryRate)} per guest.`
                        : "Select a complimentary category: Standard, Media or Tradex."
                      : isFriendsAndFamily
                      ? `${formatCurrency(Number(friendsAndFamilyConfiguration?.ratePerPerson))} per person. This agreed rate is saved with the booking.`
                      : "The configured zone price applies."}
                  </p>
                  {staffPricingMode === "standard" && (
                    <div className="mt-3 border-t border-white/10 pt-3">
                      <button
                        type="button"
                        aria-pressed={guestAllocationMode}
                        onClick={() => {
                          const nextEnabled = !guestAllocationMode;
                          setGuestAllocationMode(nextEnabled);
                          setGuestAllocationDraft(
                            nextEnabled
                              ? [
                                  {
                                    complimentaryCategory: "standard",
                                    complimentaryPax: "0",
                                    paidPax: String(partySize),
                                    zoneId: selectedZone.id,
                                  },
                                ]
                              : [],
                          );
                          setSelectedTemporaryTableId("");
                        }}
                        className={`min-h-10 rounded-full border px-4 py-2 text-xs font-semibold uppercase transition ${guestAllocationMode ? "border-[#D8C36A] bg-[#D8C36A] text-black" : "border-[#D8C36A]/40 text-[#F2D66C] hover:bg-[#D8C36A] hover:text-black"}`}
                      >
                        {guestAllocationMode
                          ? "Guest Allocation On"
                          : "Split Zones / Paid + COMP"}
                      </button>
                      {guestAllocationMode && (
                        <GuestAllocationEditor
                          disabled={isPayFastRedirecting}
                          onChange={setGuestAllocationDraft}
                          totalPax={partySize}
                          value={guestAllocationDraft}
                          zones={enabledSeatingZones}
                        />
                      )}
                    </div>
                  )}
                </div>
              )}

              {addonCatalogue.length > 0 && (
                <div className="mb-4 sm:mb-5">
                  <InternalBookingAddonsEditor
                    canSetCorporateBarTab={canSetCorporateBarTab}
                    canCustomPrice={canCustomPriceAddons}
                    catalogue={addonCatalogue}
                    disabled={isPayFastRedirecting}
                    heading={isCorporateCalendarCheckout ? "Corporate Add-Ons" : "Add-Ons"}
                    onChange={setSelectedAddons}
                    unavailableReasonById={unavailableDietaryReasonById}
                    value={selectedAddons}
                  />
                  {complimentaryAddonError && (
                    <p role="alert" className="mt-2 text-sm text-amber-200">
                      {complimentaryAddonError}
                    </p>
                  )}
                  {addonValidationError && (
                    <p role="alert" className="mt-2 text-sm text-red-200">
                      {addonValidationError}
                    </p>
                  )}
                </div>
              )}

              {manualCheckoutRole !== "none" &&
                !isFriendsAndFamily &&
                !isComplimentary &&
                !guestAllocationMode &&
                (customPricedTemporaryTables.length > 0 ||
                  temporaryTablePricingStatus) && (
                  <div className="mb-4 rounded-xl border border-[#D8C36A]/30 bg-black/35 p-4 sm:mb-5 sm:rounded-2xl">
                    <label>
                      <span className="block text-xs font-semibold uppercase tracking-[0.16em] text-[#F2D66C]">
                        Staff Table Pricing
                      </span>
                      <select
                        value={selectedTemporaryTableId}
                        onChange={(event) =>
                          setSelectedTemporaryTableId(event.target.value)
                        }
                        className="mt-2 w-full rounded-xl border border-white/15 bg-zinc-950 px-4 py-3 text-white"
                      >
                        <option value="">Standard zone price</option>
                        {customPricedTemporaryTables.map((table) => (
                          <option key={table.id} value={table.id}>
                            {table.tableCode} · {formatCurrency(table.customPricePerPerson)} pp
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="mt-2 text-xs leading-5 text-zinc-400">
                      {selectedTemporaryTable
                        ? `${selectedTemporaryTable.tableCode} is deliberately assigned at ${formatCurrency(selectedTemporaryTable.customPricePerPerson)} per person for this booking.`
                        : temporaryTablePricingStatus ||
                          "No custom-priced temporary table selected."}
                    </p>
                  </div>
                )}

              <div className="grid grid-cols-2 gap-2 text-xs sm:gap-3 sm:text-sm lg:grid-cols-4">
                <div className="col-span-2 rounded-xl border border-white/10 bg-black/30 p-3 sm:col-span-1 sm:rounded-2xl sm:p-4">
                  <p className="text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-zinc-500 sm:text-xs">
                    Date
                  </p>
                  <p className="mt-1.5 text-sm font-semibold leading-5 text-white sm:mt-2 sm:text-base">
                    {selectedShow ? getCompactDateDisplay(selectedShow.date) : "To be confirmed"}
                  </p>
                </div>

                <div className="rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-4">
                  <p className="text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-zinc-500 sm:text-xs">
                    Venue
                  </p>
                  <p className="mt-1.5 font-semibold text-white sm:mt-2">
                    {getEntryLocationLabel(selectedEntryLocation ?? getShowVenueKey(selectedShow))}
                  </p>
                </div>

                <div className="rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-4">
                  <p className="text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-zinc-500 sm:text-xs">
                    Section
                  </p>
                  <p className="mt-1.5 font-semibold text-white sm:mt-2">
                    {selectedZone.title}
                  </p>
                </div>

                <div className="rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-4">
                  <p className="text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-zinc-500 sm:text-xs">
                    Guests
                  </p>
                  <p className="mt-1.5 font-semibold text-white sm:mt-2">
                    {partySize}
                  </p>
                </div>

                <div className="rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-4">
                  <p className="text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-zinc-500 sm:text-xs">
                    Seating Assignment
                  </p>
                  <p className="mt-1.5 font-semibold text-white sm:mt-2">
                    {selectedTemporaryTable?.tableCode ?? "Section selected"}
                  </p>
                </div>
              </div>

              <YourEvening
                settings={venueConfig}
                location={selectedEntryLocation ?? getShowVenueKey(selectedShow)}
                className="mt-3"
              />

              <div className="mt-3 space-y-3 text-sm sm:mt-5 sm:space-y-4 sm:text-base">
                <div className="rounded-xl border border-[#D8C36A]/20 bg-black/30 p-3 sm:rounded-2xl sm:p-5">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">
                    Price per guest
                      </p>
                      <p className="mt-1 text-lg font-bold sm:text-xl">
                        {formatCurrency(pricePerPerson)}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="border-t border-zinc-700 pt-3 sm:pt-4">
                  {isSettledComplimentary ? (
                    <div className="mb-3 rounded-xl border border-[#D8C36A]/35 bg-[#D8C36A]/10 p-4 sm:mb-5 sm:rounded-2xl">
                      <p className="text-sm font-bold uppercase tracking-[0.16em] text-[#F2D66C]">
                        Complimentary Booking
                      </p>
                      <p className="mt-2 text-lg font-bold text-white">R0 Due</p>
                      <p className="mt-1 text-sm leading-6 text-zinc-300">
                        No payment option, Booking Fee, payment link or PayFast checkout applies.
                      </p>
                    </div>
                  ) : (
                  <div className="mb-3 grid grid-cols-1 gap-3 md:grid-cols-2 sm:mb-5 sm:gap-4">
                    <label className="rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-4">
                      <span className="mb-2 block text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400 sm:mb-3 sm:text-sm">
                        Payment Option
                      </span>
                      <select
                        data-training-control="training-booking-payment-option"
                        value={
                          isCorporateInvoice
                            ? corporatePaymentBasis
                            : effectivePaymentOption
                        }
                        onChange={(event) => {
                          const value = event.target.value;

                          if (
                            value === "invoice-outstanding" ||
                            value === "invoice-paid"
                          ) {
                            setCorporatePaymentBasis(value);
                            setPaymentOption("full");
                            setCorporateOutstandingAmount(
                              value === "invoice-outstanding"
                                ? total.toFixed(2)
                                : "",
                            );
                            return;
                          }

                          setCorporatePaymentBasis("online");
                          setPaymentOption(value as PaymentOption);
                        }}
                        className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm sm:px-4 sm:py-3 sm:text-base"
                      >
                        {!publicDepositOnly && <option value="full">
                          Pay In Full Today
                        </option>}
                        {!requiresFullPayment && (
                          <option value="deposit">
                            Deposit Only ({formatCurrency(depositPerPerson)} pp)
                          </option>
                        )}
                        {isCorporateCalendarCheckout && (
                          <>
                            <option value="invoice-outstanding">
                              Invoiced – Outstanding Payment
                            </option>
                            <option value="invoice-paid">
                              Invoiced – Paid In Full
                            </option>
                          </>
                        )}
                      </select>
                      {publicDepositOnly && <BoxOfficePaymentNotice />}
                      {requiresFullPayment && (
                        <span className="mt-2 block text-xs leading-5 text-[#F2D66C]">
                          Full payment is required for this performance.
                        </span>
                      )}
                    </label>

                    {isCorporateInvoiceOutstanding && (
                      <label className="rounded-xl border border-[#D8C36A]/25 bg-black/30 p-3 sm:rounded-2xl sm:p-4">
                        <span className="mb-2 block text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400 sm:mb-3 sm:text-sm">
                          Outstanding Amount
                        </span>
                        <input
                          min="0.01"
                          max={total}
                          step="0.01"
                          inputMode="decimal"
                          type="number"
                          value={corporateOutstandingAmount}
                          onChange={(event) =>
                            setCorporateOutstandingAmount(event.target.value)
                          }
                          placeholder="R0.00"
                          className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm sm:px-4 sm:py-3 sm:text-base"
                        />
                        <span className="mt-2 block text-xs leading-5 text-zinc-400">
                          Payment will be collected manually by invoice/EFT. No
                          payment link will be created.
                        </span>
                        {corporateInvoiceFinancialError && (
                          <span className="mt-2 block text-xs text-red-300">
                            {corporateInvoiceFinancialError}
                          </span>
                        )}
                      </label>
                    )}

                    {isCorporateInvoicePaid && (
                      <div className="rounded-xl border border-emerald-300/25 bg-emerald-950/20 p-3 sm:rounded-2xl sm:p-4">
                        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-emerald-200">
                          Paid In Full By Invoice / EFT
                        </p>
                        <p className="mt-2 text-xs leading-5 text-emerald-100/80">
                          The full obligation is recorded as manual EFT evidence.
                          No online payment is required.
                        </p>
                      </div>
                    )}

                    <label className="rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-4">
                      <span className="mb-2 block text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400 sm:mb-3 sm:text-sm">
                        Promo Code
                      </span>
                      <input
                        value={promoCodeInput}
                        disabled={isFriendsAndFamily}
                        onChange={(event) => {
                          setPromoCodeInput(event.target.value);
                          setPromoValidationPreview(null);
                        }}
                        placeholder="ENTER CODE"
                        className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm uppercase disabled:cursor-not-allowed disabled:opacity-45 sm:px-4 sm:py-3 sm:text-base"
                      />
                      {isFriendsAndFamily && (
                        <span className="mt-2 block text-xs text-zinc-400">
                          Promo codes are not combined with Friends &amp; Family pricing.
                        </span>
                      )}
                      {promoCodeInput &&
                        (isPromoValidationLoading ? (
                          <span className="mt-2 block text-sm text-zinc-300">
                            Checking promo code...
                          </span>
                        ) : appliedPromoCode ? (
                          <span className="mt-2 block text-sm text-emerald-300">
                            {appliedPromoCode.description}
                          </span>
                        ) : (
                          <span className="mt-2 block text-sm text-amber-200">
                            Promo code is not valid for this booking.
                          </span>
                        ))}
                    </label>
                  </div>
                  )}

                  <div className="mb-3 rounded-xl border border-white/10 bg-black/25 p-3 text-sm text-zinc-300 sm:mb-4 sm:rounded-2xl sm:p-4">
                    <div className="flex justify-between gap-4">
                      <span>Seating</span>
                      <span>{formatCurrency(seatingSubtotal)}</span>
                    </div>
                    <div className="mt-2 flex justify-between gap-4">
                      <span>Add-Ons</span>
                      <span>{formatCurrency(addonsTotal)}</span>
                    </div>
                    <div className="mt-2 flex justify-between gap-4">
                      <span>Subtotal</span>
                      <span>{formatCurrency(subtotal)}</span>
                    </div>
                    {discountAmount > 0 && (
                      <div className="mt-2 flex justify-between gap-4 text-emerald-300">
                        <span>Discount</span>
                        <span>-{formatCurrency(discountAmount)}</span>
                      </div>
                    )}
                    {serviceFeeAmount > 0 && (
                      <div className="mt-2 flex justify-between gap-4 text-[#F2D66C]">
                        <span>Service Fee (12.5%)</span>
                        <span>{formatCurrency(serviceFeeAmount)}</span>
                      </div>
                    )}
                    <div className="mt-2 flex justify-between gap-4 font-semibold text-white">
                      <span>Total Due</span>
                      <span>{formatCurrency(total)}</span>
                    </div>
                    <div className="mt-2 flex justify-between gap-4">
                      <span>Booking Amount Due</span>
                      <span>
                        {formatCurrency(
                          payFastTransaction.bookingAppliedAmount,
                        )}
                      </span>
                    </div>
                    {payFastTransaction.transactionFeeAmount > 0 && (
                      <div className="mt-2 flex justify-between gap-4">
                        <span>Transaction Fee</span>
                        <span>
                          {formatCurrency(
                            payFastTransaction.transactionFeeAmount,
                          )}
                        </span>
                      </div>
                    )}
                    <div className="mt-2 flex justify-between gap-4 font-semibold text-white">
                      <span>Total Payable Today</span>
                      <span>
                        {formatCurrency(
                          payFastTransaction.providerGrossAmount,
                        )}
                      </span>
                    </div>
                    {balanceDue > 0 && (
                      <div className="mt-2 flex justify-between gap-4">
                        <span>Balance Due Later</span>
                        <span>{formatCurrency(balanceDue)}</span>
                      </div>
                    )}
                  </div>
                  <div className="rounded-xl border border-[#D8C36A]/35 bg-[#D8C36A]/10 p-3 sm:rounded-2xl sm:p-5">
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#F2D66C] sm:text-sm">
                      Total Amount
                    </p>
                    <p className="mt-1.5 text-2xl font-bold sm:mt-2 sm:text-3xl">
                      {formatCurrency(total)}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-col-reverse gap-2 sm:mt-8 sm:flex-row">
                {isStaffBookingJourney && (
                  <button
                    type="button"
                    onClick={() => setActiveBookingStep(3)}
                    className="min-h-12 rounded-full border border-white/15 px-6 py-2.5 text-base font-semibold text-zinc-300 transition hover:border-white/35 hover:text-white sm:px-7 sm:py-4"
                  >
                    Back
                  </button>
                )}
                <button
                  type="button"
                  data-training-control="training-booking-review"
                  onClick={handleContinueBooking}
                  className="min-h-12 w-full rounded-full bg-white px-6 py-2.5 text-base font-semibold text-black transition hover:scale-[1.01] hover:bg-zinc-300 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto sm:px-8 sm:py-4 sm:text-xl"
                >
                  {isStaffBookingJourney ? "Review booking" : "Continue To Payment"}
                </button>
              </div>
              {!customerDetailsComplete && (
                <p className="mt-3 text-sm text-amber-200">
                  Complete guest details before continuing.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
      )}

      {previewSeatingZone && activeBookingStep === 2 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4 py-8 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-[1.5rem] border border-[#8D7A2F]/55 bg-[radial-gradient(circle_at_top,#25170D_0%,#0E0C0A_48%,#040404_100%)] p-5 shadow-[0_0_70px_rgba(216,195,106,0.18)] transition sm:rounded-[2rem] sm:p-7">
            {(() => {
              const availability = getAvailabilityState(
                previewSeatingZone,
                partySize,
                occupiedSeatsByZone[previewSeatingZone.id] ?? 0,
                venueConfig,
                isCorporateCalendarCheckout,
                Boolean(selectedTemporaryTable),
                manualCheckoutRole !== "none" || publicSalesOpenByZone[previewSeatingZone.id] !== false,
                remainingSeatsByZone[previewSeatingZone.id],
                selectedEntryLocation,
                operationalAuthority,
              );
              const staffAvailability = isStaffBookingJourney
                ? getStaffZoneAvailability(
                    previewSeatingZone,
                    availability.remainingSeats,
                  )
                : null;
              const status = availability.availabilityMessage;
              const statusClass = !availability.isAvailable
                ? "border-zinc-600 bg-black/40 text-zinc-300"
                : availability.requiresFloorAssignment
                  ? "border-sky-300/45 bg-sky-950/25 text-sky-100"
                  : availability.isLimited
                  ? "border-amber-300/45 bg-amber-950/25 text-amber-100"
                  : "border-emerald-300/35 bg-emerald-950/20 text-emerald-200";
              const recommendedShow = !availability.isAvailable
                ? getRecommendedFutureShow()
                : undefined;
              const ticketInclusion = getSeatingPreviewTicketInclusion(
                selectedEntryLocation ?? getShowVenueKey(selectedShow),
              );

              return (
                <>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 border-b border-[#8D7A2F]/25 pb-4">
                    <div className="min-w-0">
                      <p className="text-[0.65rem] font-semibold uppercase tracking-[0.24em] text-[#D8C36A]">
                        Seating Preview
                      </p>
                      <h2 className="mt-2 text-2xl font-bold uppercase tracking-[0.06em] text-white sm:text-3xl">
                        {previewSeatingZone.title}
                      </h2>
                      {ticketInclusion && (
                        <p className="mt-2 max-w-md text-sm leading-6 text-zinc-300">
                          {ticketInclusion}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setPreviewSeatingZone(null)}
                      className="mr-1 inline-flex min-h-9 shrink-0 items-center justify-center self-start rounded-full border border-white/15 px-4 py-2 text-center text-xs font-semibold uppercase leading-none tracking-[0.14em] text-zinc-300 transition hover:bg-white hover:text-black"
                    >
                      Close
                    </button>
                  </div>

                  <div className="mt-5">
                    <span
                      className={`inline-flex w-fit rounded-md border px-2 py-0.5 text-[0.6rem] font-semibold uppercase tracking-[0.08em] ${statusClass}`}
                    >
                      {status}
                    </span>
                    <p className="mt-3 text-sm font-semibold text-[#F2D66C]">
                      {formatCurrency(
                        getDisplayedZonePrice(previewSeatingZone),
                      )}{isStaffBookingJourney ? " per guest" : ` pp · ${formatSeatingPreviewSeatAvailability(availability.remainingSeats)}`}
                    </p>
                    {staffAvailability && (
                      <>
                        <p className="mt-1 text-sm font-semibold text-white">
                          {staffAvailability.label} · {staffAvailability.seatsLabel}
                        </p>
                        {staffAvailability.extraSeatsLabel && (
                          <p className="mt-1 text-xs leading-5 text-zinc-400" title={staffBookingExtraSeatingHelp}>
                            {staffAvailability.extraSeatsLabel}. {staffBookingExtraSeatingHelp}
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  <p className="mt-4 text-sm leading-6 text-zinc-300">
                    {previewSeatingZone.description}
                  </p>

                  {availability.requiresFloorAssignment && (
                    <p className="mt-3 text-sm leading-6 text-sky-100">
                      {isStaffBookingJourney
                        ? "Table needed. Assign a table later in Floor."
                        : "Zone capacity is available. Physical table allocation will be completed in Floor Operations."}
                    </p>
                  )}

                  {manualCheckoutRole !== "none" &&
                    publicSalesOpenByZone[previewSeatingZone.id] === false && (
                      <p className="mt-3 text-sm font-semibold text-amber-100">
                        This seating zone is currently closed for public sales.
                      </p>
                    )}

                  {!availability.isAvailable && recommendedShow && (
                    <div className="mt-4 rounded-2xl border border-[#D8C36A]/25 bg-[#D8C36A]/10 p-4">
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#F2D66C]">
                        Next Show Option
                      </p>
                      <p className="mt-2 text-sm text-zinc-200">
                        {formatSeatingPreviewRecommendation(
                          getCompactShowDateTime(recommendedShow),
                          previewSeatingZone.title,
                        )}
                      </p>
                      <button
                        type="button"
                        onClick={() => selectRecommendedShow(recommendedShow)}
                        className="mt-3 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-zinc-300"
                      >
                        Select This Show
                      </button>
                    </div>
                  )}

                  {!availability.isAvailable && !recommendedShow && (
                    <p className="mt-4 rounded-2xl border border-amber-300/25 bg-amber-950/20 p-4 text-sm leading-6 text-amber-100">
                      No future show in this location currently has
                      availability for {previewSeatingZone.title}.
                    </p>
                  )}

                  <button
                    type="button"
                    data-training-control={
                      guidedTrainingModuleId &&
                      (previewSeatingZone.id === "golden-circle" ||
                        previewSeatingZone.id === "royal-booths")
                        ? "training-booking-zone-confirm"
                        : undefined
                    }
                    disabled={!availability.isAvailable}
                    onClick={confirmSeatingSelection}
                    className="mt-6 w-full rounded-full bg-white px-6 py-3 text-sm font-semibold text-black transition hover:bg-zinc-300 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {isStaffBookingJourney ? "Choose section" : "Select Seating"}
                  </button>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {twoSeaterLimitNotice && (
        <div
          aria-labelledby="two-seater-limit-title"
          aria-modal="true"
          className="fixed inset-0 z-[80] grid place-items-center overflow-y-auto bg-black/90 px-4 py-8 text-white backdrop-blur-md"
          role="dialog"
        >
          <section className="w-full max-w-xl rounded-[1.5rem] border border-[#8D7A2F]/55 bg-[radial-gradient(circle_at_top,#25170D_0%,#0E0C0A_48%,#040404_100%)] p-5 shadow-[0_0_70px_rgba(216,195,106,0.18)] sm:rounded-[2rem] sm:p-7">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#D8C36A]">
              Two-Guest Tables
            </p>
            <h2
              className="mt-2 text-2xl font-bold sm:text-3xl"
              id="two-seater-limit-title"
            >
              {twoSeaterLimitNotice.canOverride
                ? "Two-guest limit reached"
                : "Choose another performance"}
            </h2>
            <p className="mt-3 text-sm leading-6 text-zinc-300 sm:text-base">
              {twoSeaterLimitNotice.message}
            </p>

            {twoSeaterLimitNotice.canOverride ? (
              <div className="mt-5 rounded-2xl border border-[#8D7A2F]/45 bg-black/35 p-4">
                <label
                  className="text-xs font-semibold uppercase tracking-[0.14em] text-[#D8C36A]"
                  htmlFor="two-seater-override-reason"
                >
                  Override reason
                </label>
                <textarea
                  id="two-seater-override-reason"
                  maxLength={500}
                  onChange={(event) =>
                    setTwoSeaterOverrideReason(event.target.value)
                  }
                  placeholder="Why is this exception required?"
                  required
                  rows={3}
                  value={twoSeaterOverrideReason}
                  className="mt-2 w-full resize-none rounded-2xl border border-white/15 bg-black px-4 py-3 text-sm text-white outline-none transition placeholder:text-zinc-500 focus:border-[#D8C36A]"
                />
                <button
                  type="button"
                  onClick={submitTwoSeaterOverride}
                  disabled={twoSeaterOverrideReason.trim().length < 3}
                  className="mt-3 min-h-12 w-full rounded-full bg-[#D8C36A] px-5 text-sm font-bold uppercase tracking-[0.08em] text-black transition hover:bg-[#F2D66C] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Override Limit
                </button>
              </div>
            ) : null}

            {twoSeaterLimitNotice.alternatives.length > 0 ? (
              <div className="mt-5 grid gap-2">
                {twoSeaterLimitNotice.alternatives.map((alternative) => (
                  <button
                    key={`${alternative.id}-${alternative.time}`}
                    type="button"
                    onClick={() => selectTwoSeaterAlternative(alternative)}
                    className="flex min-h-14 w-full items-center justify-between gap-4 rounded-2xl border border-white/15 bg-black/35 px-4 py-3 text-left transition hover:border-[#D8C36A]/70 hover:bg-[#D8C36A]/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2D66C]"
                  >
                    <span className="font-semibold text-white">
                      {getCompactDateDisplay(alternative.date)}
                    </span>
                    <span className="shrink-0 text-sm font-semibold text-[#F2D66C]">
                      {alternative.time}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-5 rounded-2xl border border-white/10 bg-black/35 p-4 text-sm leading-6 text-zinc-300">
                No alternative performance currently has matching availability.
                Box Office can help with other options.
              </p>
            )}

            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setTwoSeaterLimitNotice(null);
                  setTwoSeaterOverrideReason("");
                }}
                className="min-h-12 rounded-full border border-white/20 px-5 text-sm font-semibold uppercase tracking-[0.08em] text-white transition hover:bg-white hover:text-black"
              >
                Back
              </button>
              <a
                href="mailto:boxoffice@zingara.co.za"
                className="inline-flex min-h-12 items-center justify-center rounded-full bg-[#D8C36A] px-5 text-center text-sm font-bold uppercase tracking-[0.08em] text-black transition hover:bg-[#F2D66C]"
              >
                Contact Box Office
              </a>
            </div>
          </section>
        </div>
      )}

      {isConfirmationOpen && selectedZone && !bookingReference && (
        <div className="fixed inset-x-0 bottom-0 top-[6.9rem] z-30 flex items-start justify-center overflow-y-auto bg-black/80 px-2.5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm min-[390px]:top-[7.4rem] sm:inset-0 sm:z-50 sm:items-center sm:overflow-visible sm:px-6 sm:py-10">
          <div className="max-h-[calc(100dvh-8.65rem-env(safe-area-inset-bottom))] w-full max-w-3xl overflow-y-auto rounded-[1.5rem] border border-[#8D7A2F]/50 bg-[radial-gradient(circle_at_top,#2A1710_0%,#111_46%,#050505_100%)] p-3.5 shadow-[0_0_80px_rgba(216,195,106,0.18)] min-[390px]:max-h-[calc(100dvh-9.15rem-env(safe-area-inset-bottom))] sm:max-h-full sm:rounded-[2rem] sm:p-6">
            <div className="flex flex-row items-start justify-between gap-3 border-b border-[#8D7A2F]/30 pb-4 sm:pb-6">
              <div>
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-[0.2em] text-[#D8C36A] sm:mb-2 sm:text-sm sm:tracking-[0.24em]">
                  {isStaffBookingJourney ? "Review" : "Step 5 · Payment"}
                </p>

                <h2 className="text-2xl font-bold sm:text-3xl">
                  {isStaffBookingJourney ? "Review booking" : "Payment Summary"}
                </h2>
                <p className="mt-2 max-w-xl text-sm leading-5 text-zinc-300 sm:text-base sm:leading-6">
                  {isStaffBookingJourney
                    ? "Check the booking before you create it."
                    : "Confirm your details and continue to secure PayFast checkout. Tickets are issued after payment is confirmed."}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setIsConfirmationOpen(false)}
                className="min-h-11 shrink-0 rounded-full border border-white/20 px-3 py-2.5 text-xs font-semibold uppercase tracking-[0.14em] text-zinc-300 transition hover:bg-white hover:text-black sm:px-4 sm:text-sm"
              >
                Close
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:mt-8 sm:gap-4">
              <div className="rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-5">
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-zinc-500 sm:text-xs">
                  Section
                </p>
                <p className="mt-1.5 text-base font-bold sm:mt-2 sm:text-xl">
                  {parsedGuestAllocations
                    ? formatGuestAllocationSummary(parsedGuestAllocations)
                    : selectedZone.title}
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-5">
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-zinc-500 sm:text-xs">
                  Venue
                </p>
                <p className="mt-1.5 text-base font-bold sm:mt-2 sm:text-xl">
                  {getEntryLocationLabel(selectedEntryLocation ?? getShowVenueKey(selectedShow))}
                </p>
              </div>

              <div className="col-span-2 rounded-xl border border-white/10 bg-black/30 p-3 sm:col-span-1 sm:rounded-2xl sm:p-5">
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-zinc-500 sm:text-xs">
                  Date
                </p>
                <p className="mt-1.5 text-base font-bold leading-6 sm:mt-2 sm:text-lg sm:leading-7">
                  {selectedShow ? getCompactDateDisplay(selectedShow.date) : "To be confirmed"}
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-5">
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-zinc-500 sm:text-xs">
                  Guests
                </p>
                <p className="mt-1.5 text-base font-bold sm:mt-2 sm:text-xl">
                  {partySize} {partySize === 1 ? "Guest" : "Guests"}
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-5">
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-zinc-500 sm:text-xs">
                  {isStaffBookingJourney ? "Table" : "Seating Assignment"}
                </p>
                <p className="mt-1.5 text-base font-bold sm:mt-2 sm:text-xl">
                  {isStaffBookingJourney
                    ? selectedTemporaryTable?.tableCode ?? "Table needed"
                    : "Section selected"}
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-5">
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-zinc-500 sm:text-xs">
                  {isStaffBookingJourney ? "Booking value" : "Total Price"}
                </p>
                <p className="mt-1.5 text-base font-bold sm:mt-2 sm:text-xl">
                  {formatCurrency(total)}
                </p>
                {discountAmount > 0 && (
                  <p className="mt-1.5 text-xs text-emerald-300 sm:mt-2 sm:text-sm">
                    {formatCurrency(discountAmount)} promo
                    discount applied
                  </p>
                )}
              </div>

              <div className="col-span-2 rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-5">
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-zinc-500 sm:text-xs">
                  Booking Reference
                </p>
                <p className="mt-1.5 break-words font-mono text-base font-bold text-[#F2D66C] sm:mt-2 sm:text-xl">
                  {bookingReference ?? "Generated after confirmation"}
                </p>
              </div>

              <div className="col-span-2 rounded-xl border border-white/10 bg-black/30 p-3 sm:rounded-2xl sm:p-5">
                <p className="text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-zinc-500 sm:text-xs">
                  {isStaffBookingJourney ? "Payment" : "Payment Plan"}
                </p>
                <p className="mt-1.5 text-base font-bold sm:mt-2 sm:text-xl">
                  {isSettledComplimentary
                    ? "Complimentary"
                    : isCorporateInvoiceOutstanding
                      ? "Invoiced – Awaiting EFT"
                      : isCorporateInvoicePaid
                        ? "Invoiced – Paid In Full By EFT"
                    : effectivePaymentOption === "deposit"
                    ? `${formatCurrency(depositPerPerson)} pp Deposit`
                    : "Full Payment"}
                </p>
                <p className="mt-1.5 text-sm text-zinc-300 sm:mt-2">
                  {isSettledComplimentary
                    ? "R0 due · No Booking Fee or payment required"
                    : isCorporateInvoiceOutstanding
                      ? `${formatCurrency(invoiceOutstandingAmount)} outstanding · No payment link created`
                      : isCorporateInvoicePaid
                        ? `${formatCurrency(total)} paid manually by EFT · R0 outstanding`
                    : `Booking amount due today: ${formatCurrency(amountDueNow)}`}
                  {!isSettledComplimentary && !isCorporateInvoice && payFastTransaction.transactionFeeAmount > 0 &&
                    ` · Transaction fee: ${formatCurrency(payFastTransaction.transactionFeeAmount)}`}
                  {!isSettledComplimentary && !isCorporateInvoice && payFastTransaction.providerGrossAmount > 0 &&
                    ` · Total payable: ${formatCurrency(payFastTransaction.providerGrossAmount)}`}
                  {!isSettledComplimentary && !isCorporateInvoice && balanceDue > 0 &&
                    ` · Balance due: ${formatCurrency(balanceDue)}`}
                </p>
              </div>

              <div className="col-span-2 rounded-xl border border-[#D8C36A]/25 bg-black/30 p-3 text-sm text-zinc-300 sm:rounded-2xl sm:p-4">
                <div className="flex justify-between gap-4">
                  <span>Seating</span>
                  <span>{formatCurrency(seatingSubtotal)}</span>
                </div>
                <div className="mt-2 flex justify-between gap-4">
                  <span>Add-Ons</span>
                  <span>{formatCurrency(addonsTotal)}</span>
                </div>
                {discountAmount > 0 && (
                  <div className="mt-2 flex justify-between gap-4 text-emerald-300">
                    <span>Discount</span>
                    <span>-{formatCurrency(discountAmount)}</span>
                  </div>
                )}
                {serviceFeeAmount > 0 && (
                  <div className="mt-2 flex justify-between gap-4 text-[#F2D66C]">
                    <span>Service Fee (12.5%)</span>
                    <span>{formatCurrency(serviceFeeAmount)}</span>
                  </div>
                )}
                <div className="mt-2 flex justify-between gap-4 font-semibold text-white">
                  <span>Total Due</span>
                  <span>{formatCurrency(total)}</span>
                </div>
              </div>
            </div>

            <YourEvening
              settings={venueConfig}
              location={selectedEntryLocation ?? getShowVenueKey(selectedShow)}
              className="mt-4"
            />

            <GuestBookingDisclosures
              standardBooking={!isCorporateCalendarCheckout && !isCorporateInvoice && !isSettledComplimentary && !isMixedAllComplimentary}
              onlineBooking={publicDepositOnly}
              showDate={selectedShow?.date}
              balanceOutstanding={balanceDue}
              className="mt-4"
              gratuityPolicy={
                manualCheckoutRole === "none" ? "pay-at-venue" : undefined
              }
              serviceFeeAmount={serviceFeeAmount}
              venue={selectedEntryLocation ?? getShowVenueKey(selectedShow)}
            />

            <form
              className="mt-5 space-y-4 sm:mt-8 sm:space-y-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (isCorporateInvoice) {
                  void handleCreateCorporateInvoiceBooking();
                } else {
                  void handlePayFastCheckout();
                }
              }}
            >
              <h3 className="zingara-heading text-lg font-bold sm:text-xl">
                Confirm Customer Information
              </h3>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400 sm:mb-2 sm:text-sm">
                    Full Name <span aria-hidden="true">*</span>
                  </span>
                  <input
                    required
                    aria-invalid={Boolean(customerValidationErrors.name)}
                    aria-describedby={
                      customerValidationErrors.name
                        ? "checkout-booking-name-error"
                        : undefined
                    }
                    autoComplete="name"
                    data-booking-field="name"
                    value={customerInfo.name}
                    onBlur={() => validateCustomerField("name")}
                    onChange={(event) =>
                      updateCustomerField("name", event.target.value)
                    }
                    className={`w-full rounded-xl border bg-zinc-950 px-3 py-2.5 text-sm sm:rounded-2xl sm:p-3 sm:text-base ${customerValidationErrors.name ? "border-red-400" : "border-zinc-700"}`}
                  />
                  {customerValidationErrors.name && (
                    <span
                      id="checkout-booking-name-error"
                      className="mt-1.5 block text-sm font-semibold text-red-200"
                    >
                      {customerValidationErrors.name}
                    </span>
                  )}
                </label>

                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400 sm:mb-2 sm:text-sm">
                    Email Address{" "}
                    {!isTrustedManualCheckout && <span aria-hidden="true">*</span>}
                  </span>
                  <input
                    required={!isTrustedManualCheckout}
                    aria-invalid={Boolean(customerValidationErrors.email)}
                    aria-describedby={
                      customerValidationErrors.email
                        ? "checkout-booking-email-error"
                        : undefined
                    }
                    autoComplete="email"
                    data-booking-field="email"
                    type="email"
                    value={customerInfo.email}
                    onBlur={() => validateCustomerField("email")}
                    onChange={(event) =>
                      updateCustomerField("email", event.target.value)
                    }
                    className={`w-full rounded-xl border bg-zinc-950 px-3 py-2.5 text-sm sm:rounded-2xl sm:p-3 sm:text-base ${customerValidationErrors.email ? "border-red-400" : "border-zinc-700"}`}
                  />
                  {customerValidationErrors.email && (
                    <span
                      id="checkout-booking-email-error"
                      className="mt-1.5 block text-sm font-semibold text-red-200"
                    >
                      {customerValidationErrors.email}
                    </span>
                  )}
                </label>

                <label className="block sm:col-span-2">
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400 sm:mb-2 sm:text-sm">
                    Mobile Number{" "}
                    {isCorporateCalendarCheckout ? (
                      <span className="normal-case text-zinc-500">(Optional)</span>
                    ) : !isTrustedManualCheckout ? (
                      <span aria-hidden="true">*</span>
                    ) : null}
                  </span>
                  <InternationalPhoneInput
                    required={!isTrustedManualCheckout}
                    aria-invalid={Boolean(customerValidationErrors.phone)}
                    aria-describedby={
                      customerValidationErrors.phone
                        ? "checkout-booking-phone-error"
                        : undefined
                    }
                    data-booking-field="phone"
                    value={customerInfo.phone}
                    onBlur={() => validateCustomerField("phone")}
                    onChange={(value) => updateCustomerField("phone", value)}
                  />
                  {customerValidationErrors.phone && (
                    <span
                      id="checkout-booking-phone-error"
                      className="mt-1.5 block text-sm font-semibold text-red-200"
                    >
                      {customerValidationErrors.phone}
                    </span>
                  )}
                </label>
              </div>

              <AttendingGuestField value={attendingGuestName} onChange={setAttendingGuestName} />

              {publicBookingGuidance && (
                <p
                  aria-live="polite"
                  className="rounded-xl border border-amber-300/30 bg-amber-950/25 px-4 py-3 text-sm font-semibold leading-5 text-amber-100"
                  role="status"
                >
                  {publicBookingGuidance}
                </p>
              )}

              {paymentRedirectStatus && (
                <p className="rounded-xl border border-[#D8C36A]/25 bg-black/30 px-4 py-3 text-sm font-semibold text-[#F2D66C]">
                  {paymentRedirectStatus}
                </p>
              )}

              {shouldShowInstallOpportunity && (
                <div className="rounded-xl border border-white/10 bg-black/25 p-3 sm:rounded-2xl sm:p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#D8C36A]">
                        Get the Zingara App
                      </p>
                      <p className="mt-2 text-sm leading-6 text-zinc-300">
                        Install Zingara for quick access to your
                        booking, digital tickets and important show
                        updates.
                      </p>
                      {isIOSDevice && !installPrompt && (
                        <p className="mt-2 text-xs leading-5 text-zinc-400">
                          To install Zingara on iPhone, tap Share and
                          choose Add to Home Screen.
                        </p>
                      )}
                    </div>
                    {installPrompt && (
                      <button
                        type="button"
                        onClick={() => void installZingaraApp()}
                        className="shrink-0 rounded-full border border-[#D8C36A]/45 px-4 py-2.5 text-xs font-bold uppercase tracking-[0.14em] text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black"
                      >
                        Install App
                      </button>
                    )}
                  </div>
                  {installPromptStatus && (
                    <p className="mt-3 text-sm font-semibold text-emerald-300">
                      {installPromptStatus}
                    </p>
                  )}
                </div>
              )}

              {!isSettledComplimentary && (
              <div className="rounded-xl border border-[#D8C36A]/20 bg-black/25 p-3 text-center sm:rounded-2xl sm:p-4">
                <p className="text-center text-xs font-semibold uppercase tracking-[0.16em] text-[#D8C36A]">
                  Accepted Secure Payment Methods
                </p>
                <div className="mt-3">
                  <PaymentBrandMarks />
                </div>
              </div>
              )}

              <CancellationPolicyNotice />
              <AgeRestrictionNotice />

              {requiresPublicAgeAcknowledgement && (
                <label className="flex gap-3 rounded-xl border border-[#D8C36A]/35 bg-[#1A1208]/55 p-3 text-sm leading-6 text-zinc-200 sm:rounded-2xl sm:p-4">
                  <input
                    required
                    type="checkbox"
                    checked={hasAcknowledgedAgePolicy}
                    onChange={(event) => {
                      setHasAcknowledgedAgePolicy(event.target.checked);
                      if (event.target.checked) setPaymentRedirectStatus("");
                    }}
                    className="mt-1 h-4 w-4 shrink-0 accent-[#D8C36A]"
                  />
                  <span>{ageRestrictionPolicy.acknowledgement}</span>
                </label>
              )}

              <label className="flex gap-3 rounded-xl border border-[#D8C36A]/25 bg-black/30 p-3 text-sm leading-6 text-zinc-300 sm:rounded-2xl sm:p-4">
                <input
                  data-training-control="training-booking-terms"
                  required
                  type="checkbox"
                  checked={hasAcceptedBookingTerms}
                  onChange={(event) => {
                    setHasAcceptedBookingTerms(event.target.checked);
                    if (event.target.checked) {
                      setPaymentRedirectStatus("");
                    }
                  }}
                  className="mt-1 h-4 w-4 shrink-0 accent-[#D8C36A]"
                />
                <span>
                  I have read and agree to the{" "}
                  <Link
                    href="/royal-decrees/terms-and-conditions"
                    target="_blank"
                    className="font-semibold text-[#F2D66C] underline decoration-[#D8C36A]/45 underline-offset-4 transition hover:text-white"
                  >
                    Terms & Conditions
                  </Link>
                  ,{" "}
                  <Link
                    href="/royal-decrees/booking-terms"
                    target="_blank"
                    className="font-semibold text-[#F2D66C] underline decoration-[#D8C36A]/45 underline-offset-4 transition hover:text-white"
                  >
                    Booking Terms
                  </Link>
                  {" "}and{" "}
                  <Link
                    href="/royal-decrees/booking-and-cancellation-policy"
                    target="_blank"
                    className="font-semibold text-[#F2D66C] underline decoration-[#D8C36A]/45 underline-offset-4 transition hover:text-white"
                  >
                    Booking & Cancellation Policy
                  </Link>
                  .
                </span>
              </label>

              {bookingReference && (
                <div className="space-y-4 sm:space-y-5">
                  <div className="rounded-xl border border-emerald-400/40 bg-emerald-950/30 p-3.5 sm:rounded-2xl sm:p-5">
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-300 sm:text-sm">
                      Step 6 · Complete
                    </p>
                        <p className="mt-1 text-base font-bold text-white">
                          Booking Confirmed
                        </p>
                    <div className="mt-3 grid grid-cols-2 gap-2 sm:mt-4 sm:gap-3">
                      <div>
                        <p className="text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-emerald-200/70 sm:text-xs">
                          Reference
                        </p>
                        <p className="mt-1 break-words font-mono text-sm font-bold sm:text-lg">
                          {bookingReference}
                        </p>
                      </div>
                      <div>
                        <p className="text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-emerald-200/70 sm:text-xs">
                          Guests
                        </p>
                        <p className="mt-1 text-base font-bold sm:text-lg">
                          {partySize}
                        </p>
                      </div>
                      <div>
                        <p className="text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-emerald-200/70 sm:text-xs">
                          Booking Amount
                        </p>
                        <p className="mt-1 text-base font-bold sm:text-lg">
                          {formatCurrency(isSettledComplimentary ? total : amountDueNow)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-emerald-200/70 sm:text-xs">
                          {isSettledComplimentary ? "Booking Fee" : "Transaction Fee"}
                        </p>
                        <p className="mt-1 text-base font-bold sm:text-lg">
                          {formatCurrency(
                            payFastTransaction.transactionFeeAmount,
                          )}
                        </p>
                      </div>
                      <div>
                        <p className="text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-emerald-200/70 sm:text-xs">
                          {isSettledComplimentary ? "Amount Due" : "Total Paid"}
                        </p>
                        <p className="mt-1 text-base font-bold sm:text-lg">
                          {formatCurrency(
                            isSettledComplimentary
                              ? balanceDue
                              : payFastTransaction.providerGrossAmount,
                          )}
                        </p>
                      </div>
                      <div>
                        <p className="text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-emerald-200/70 sm:text-xs">
                          Status
                        </p>
                        <p className="mt-1 text-base font-bold sm:text-lg">
                          {isSettledComplimentary
                            ? `${resolvedComplimentaryCategory === "media" ? "Media" : resolvedComplimentaryCategory === "tradex" ? "Tradex" : "Standard"} COMP`
                            : "Confirmed"}
                        </p>
                      </div>
                    </div>
                    {balanceDue > 0 && (
                      <p className="mt-4 text-zinc-300">
                        Balance Due: {formatCurrency(balanceDue)}
                      </p>
                    )}
                  </div>

                    <>
                  <div className="rounded-[1.25rem] border border-[#D8C36A]/45 bg-black p-3 shadow-[0_0_45px_rgba(216,195,106,0.16)] sm:rounded-[1.5rem] sm:p-6">
                    <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-5">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#D8C36A] sm:text-sm sm:tracking-[0.24em]">
                          Digital Ticket
                        </p>
                        <div
                          aria-label={venueConfig.brandTitle}
                          className="mt-2 h-10 w-32 bg-contain bg-left bg-no-repeat sm:h-16 sm:w-44"
                          style={{
                            backgroundImage: `url("${venueConfig.ticketBranding.ticketLogoUrl || venueConfig.logoUrl}")`,
                          }}
                        />
                        <div className="mt-3 space-y-1.5 text-xs leading-5 text-zinc-300 sm:mt-4 sm:space-y-2 sm:text-sm">
                          <p>
                            <span className="text-zinc-500">
                              Guest:
                            </span>{" "}
                            {customerInfo.name}
                          </p>
                          <p>
                            <span className="text-zinc-500">
                              Date:
                            </span>{" "}
                            {selectedShow ? getCompactDateDisplay(selectedShow.date) : "To be confirmed"}
                          </p>
                          <YourEvening
                            settings={venueConfig}
                            location={selectedEntryLocation ?? getShowVenueKey(selectedShow)}
                            compact
                            className="mt-3"
                          />
                          <AgeRestrictionNotice className="mt-3" compact />
                          <p>
                            <span className="text-zinc-500">
                              Zone:
                            </span>{" "}
                            {selectedZone.title}
                          </p>
                          {selectedAddons.length > 0 && (
                            <p>
                              <span className="text-zinc-500">
                                Add-Ons:
                              </span>{" "}
                              {selectedAddons
                                .map((addon) => addon.name)
                                .join(", ")}
                            </p>
                          )}
                          <p>
                            <span className="text-zinc-500">
                              Booking Amount:
                            </span>{" "}
                            {formatCurrency(amountDueNow)}
                          </p>
                          <p>
                            <span className="text-zinc-500">
                              Transaction Fee:
                            </span>{" "}
                            {formatCurrency(
                              payFastTransaction.transactionFeeAmount,
                            )}
                          </p>
                          <p>
                            <span className="text-zinc-500">
                              Total Paid:
                            </span>{" "}
                            {formatCurrency(
                              payFastTransaction.providerGrossAmount,
                            )}
                          </p>
                          {balanceDue > 0 && (
                            <p>
                              <span className="text-zinc-500">
                                Balance:
                              </span>{" "}
                              {formatCurrency(balanceDue)}
                            </p>
                          )}
                        </div>
                      </div>

                      <ScannableQrCode
                        value={createTicketCode(bookingReference)}
                        label="Scannable live ticket QR code"
                        logoUrl={venueConfig.faviconUrl}
                        className="mx-auto mb-2 w-[min(70vw,206px)] max-w-[206px] shrink-0 p-4 pb-5 md:mx-0 md:mb-0 md:w-full md:max-w-[230px]"
                      />
                    </div>
                    <p className="mt-3 break-all border-t border-white/10 pt-3 font-mono text-[0.65rem] text-zinc-400 sm:mt-5 sm:pt-4 sm:text-sm">
                      {createTicketCode(bookingReference)}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-2 sm:mt-4 sm:gap-3">
                      <a
                        href={getPlatformTicketUrl(bookingReference)}
                        className="inline-flex rounded-full border border-[#D8C36A]/40 px-4 py-2.5 text-xs font-semibold text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black sm:px-5 sm:py-3 sm:text-sm"
                      >
                        View Digital Ticket
                      </a>
                      {partySize > 1 && (
                        <a
                          href={`${getPlatformTicketUrl(bookingReference)}&customise=1`}
                          className="inline-flex rounded-full border border-white/15 px-4 py-2.5 text-xs font-semibold text-zinc-300 transition hover:bg-white hover:text-black sm:px-5 sm:py-3 sm:text-sm"
                        >
                          Customise Tickets
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={downloadTicketPdf}
                        className="inline-flex items-center gap-2 rounded-full bg-[#D8C36A] px-4 py-2.5 text-xs font-bold text-black shadow-[0_0_24px_rgba(216,195,106,0.22)] transition hover:bg-[#F2D66C] sm:px-5 sm:py-3 sm:text-sm"
                      >
                        <span aria-hidden="true">↓</span>
                        Download Ticket
                      </button>
                      {ticketDownloadStatus && (
                        <span className="text-sm font-semibold text-emerald-300">
                          {ticketDownloadStatus}
                        </span>
                      )}
                      <BookingFinancialDocuments verification={{ reference: bookingReference, email: customerInfo.email }} />
                    </div>
                  </div>
                  </>

                  {showTicketReadyPrompt && shouldShowInstallOpportunity && (
                    <div className="rounded-[1.25rem] border border-[#D8C36A]/40 bg-[radial-gradient(circle_at_top,#241B0A_0%,#111111_48%,#050505_100%)] p-4 shadow-[0_0_36px_rgba(216,195,106,0.14)] sm:rounded-[1.5rem] sm:p-5">
                      <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#F2D66C]">
                        Get the Zingara App
                      </p>
                      <p className="mt-3 text-sm leading-6 text-zinc-300 sm:text-base">
                        Install Zingara for quick access to your
                        confirmed booking, digital tickets and important
                        show updates.
                      </p>

                      {isIOSDevice && !installPrompt && (
                        <div className="mt-4 rounded-2xl border border-white/10 bg-black/35 p-4 text-sm text-zinc-300">
                          <p className="font-semibold text-white">
                            iPhone / iPad setup
                          </p>
                          <p className="mt-2 text-zinc-400">
                            To install Zingara on iPhone, tap Share and
                            choose Add to Home Screen.
                          </p>
                        </div>
                      )}

                      {installPromptStatus && (
                        <p className="mt-3 text-sm font-semibold text-emerald-300">
                          {installPromptStatus}
                        </p>
                      )}

                      <div className="mt-4 flex flex-wrap gap-2 sm:gap-3">
                        {installPrompt && (
                          <button
                            type="button"
                            onClick={() => void installZingaraApp()}
                            className="rounded-full bg-[#D8C36A] px-4 py-2.5 text-xs font-bold text-black shadow-[0_0_24px_rgba(216,195,106,0.2)] transition hover:bg-[#F2D66C] sm:px-5 sm:py-3 sm:text-sm"
                          >
                            Install App
                          </button>
                        )}
                        {!(isIOSDevice && !isStandaloneApp) && (
                          <button
                            type="button"
                            onClick={() => void enableBookingUpdates()}
                            className="rounded-full border border-[#D8C36A]/45 px-4 py-2.5 text-xs font-bold uppercase tracking-[0.14em] text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black sm:px-5 sm:py-3 sm:text-sm"
                          >
                            Get Booking Updates
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowTicketReadyPrompt(false)}
                          className="rounded-full border border-white/15 px-4 py-2.5 text-xs font-semibold text-zinc-300 transition hover:bg-white hover:text-black sm:px-5 sm:py-3 sm:text-sm"
                        >
                          Maybe Later
                        </button>
                      </div>
                      {bookingUpdatesStatus && (
                        <p className="mt-3 text-sm font-semibold text-emerald-300">
                          {bookingUpdatesStatus}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {manualPaymentLinkResult ? (
                <div className="rounded-2xl border border-emerald-400/40 bg-emerald-950/25 p-4 sm:p-5">
                  <p className="text-sm font-bold uppercase tracking-[0.16em] text-emerald-300">
                    PAYMENT LINK CREATED ✓
                  </p>
                  <p className="mt-2 text-sm leading-6 text-zinc-300">
                    Booking {manualPaymentLinkResult.bookingReference} is reserved
                    and remains Pending Payment until PayFast confirms payment.
                  </p>
                  <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => void handleSendManualPaymentLink()}
                      disabled={
                        !manualPaymentLinkResult.canSend ||
                        isManualPaymentLinkSending
                      }
                      className="inline-flex min-h-12 items-center justify-center rounded-full bg-[#D8C36A] px-5 py-3 text-sm font-bold text-black transition hover:bg-[#F2D66C] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {isManualPaymentLinkSending
                        ? "SENDING..."
                        : "SEND TO GUEST"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyManualPaymentLink()}
                      className="inline-flex min-h-12 items-center justify-center rounded-full border border-[#D8C36A]/50 px-5 py-3 text-sm font-bold text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black"
                    >
                      COPY LINK
                    </button>
                  </div>
                  {!manualPaymentLinkResult.canSend && (
                    <p className="mt-3 text-sm text-amber-200">
                      Send to Guest is unavailable because this booking does not
                      have an email address. Copy Link remains available.
                    </p>
                  )}
                </div>
              ) : (
                <>
                  {manualCheckoutRole !== "none" &&
                    !operationalAuthority && internalShowDecision.label !== "OPEN" && (
                      <div className="mb-4 rounded-2xl border border-amber-300/30 bg-amber-950/20 p-4">
                        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-amber-200">
                          {internalShowDecision.label}
                        </p>
                        <p className="mt-2 text-sm leading-6 text-zinc-300">
                          {internalShowDecision.reason}
                        </p>
                        {internalShowDecision.requiresManagementApproval &&
                          (canApproveRestrictedShow ? (
                            <label className="mt-3 grid gap-2 text-sm text-zinc-300">
                              Exception reason
                              <textarea
                                rows={2}
                                maxLength={500}
                                value={restrictedShowApprovalReason}
                                onChange={(event) =>
                                  setRestrictedShowApprovalReason(event.target.value)
                                }
                                className="min-h-20 rounded-xl border border-white/15 bg-black px-4 py-3 text-white outline-none focus:border-[#D8C36A]"
                              />
                            </label>
                          ) : (
                            <p className="mt-3 text-sm font-semibold text-amber-100">
                              Authorised management approval is required before this booking can continue.
                            </p>
                          ))}
                      </div>
                    )}
                <div
                  className={
                    !isSettledComplimentary &&
                    !isCorporateInvoice &&
                    manualCheckoutRole === "super-admin" &&
                    getCurrencyCents(amountDueNow) > 0
                      ? "grid grid-cols-1 gap-3 sm:grid-cols-2"
                      : undefined
                  }
                >
                  <button
                    data-training-control="training-booking-confirm"
                    type="submit"
                    aria-busy={isPayFastRedirecting}
                    disabled={isSettledComplimentary || isCorporateInvoice
                      ? isCorporateInvoice
                        ? !corporateInvoiceSubmissionAllowed || !restrictedShowApprovalReady
                        : !complimentarySubmissionEligibility.allowed || Boolean(complimentaryAddonError) || Boolean(addonValidationError) || Boolean(guestAllocationError) || !restrictedShowApprovalReady
                      : !selectedShow ||
                        !restrictedShowApprovalReady ||
                        (isLockedCalendarCheckout &&
                          calendarLockStatus !== "SHOW READY ✓") ||
                        isPayFastRedirecting ||
                        isManualPaymentLinkCreating ||
                        Boolean(addonValidationError) ||
                        Boolean(guestAllocationError) ||
                        !hasAcceptedBookingTerms ||
                        (requiresPublicAgeAcknowledgement &&
                          !hasAcknowledgedAgePolicy)}
                    className="inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-full bg-white px-6 py-3 text-base font-semibold text-black transition hover:bg-zinc-300 disabled:cursor-not-allowed disabled:opacity-40 sm:px-8 sm:py-4 sm:text-xl"
                  >
                    {isPayFastRedirecting && (
                      <span
                        aria-hidden="true"
                        className="h-4 w-4 animate-spin rounded-full border-2 border-black/25 border-t-black"
                      />
                    )}
                    {isPayFastRedirecting
                      ? isSettledComplimentary
                        ? "Creating booking..."
                        : isCorporateInvoice
                          ? "Creating booking..."
                        : getCurrencyCents(amountDueNow) === 0
                        ? "Creating booking..."
                        : "PREPARING PAYMENT..."
                      : isStaffBookingJourney &&
                          (isSettledComplimentary ||
                            isCorporateInvoice ||
                            getCurrencyCents(amountDueNow) === 0)
                        ? "CREATE BOOKING"
                      : isSettledComplimentary
                        ? "Create Complimentary Booking"
                        : isCorporateInvoiceOutstanding
                          ? "Create Invoiced Booking"
                          : isCorporateInvoicePaid
                            ? "Create Paid EFT Booking"
                        : getCurrencyCents(amountDueNow) === 0
                        ? "Complete Booking"
                        : manualCheckoutRole !== "none"
                          ? "PAY NOW"
                          : "Confirm Booking"}
                  </button>
                  {(isSettledComplimentary || isCorporateInvoice) &&
                    !(isCorporateInvoice
                      ? corporateInvoiceSubmissionAllowed
                      : complimentarySubmissionEligibility.allowed) &&
                    !isPayFastRedirecting && (
                      <p
                        className="text-center text-sm font-semibold text-amber-200"
                        role="status"
                      >
                        {isCorporateInvoice
                          ? corporateInvoiceFinancialError ||
                            addonValidationError ||
                            complimentarySubmissionEligibility.reason
                          : complimentaryAddonError || addonValidationError || guestAllocationError || complimentarySubmissionEligibility.reason}
                      </p>
                    )}
                  {!isSettledComplimentary &&
                    !isCorporateInvoice &&
                    manualCheckoutRole === "super-admin" &&
                    getCurrencyCents(amountDueNow) > 0 && (
                      <button
                        type="button"
                        aria-busy={isManualPaymentLinkCreating}
                        disabled={
                          !selectedShow ||
                          !restrictedShowApprovalReady ||
                          (isLockedCalendarCheckout &&
                            calendarLockStatus !== "SHOW READY ✓") ||
                          isPayFastRedirecting ||
                          isManualPaymentLinkCreating ||
                          Boolean(guestAllocationError) ||
                          !hasAcceptedBookingTerms ||
                          (requiresPublicAgeAcknowledgement &&
                            !hasAcknowledgedAgePolicy)
                        }
                        onClick={() => void handleCreateManualPaymentLink()}
                        className="inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-full border border-[#D8C36A]/60 bg-[#D8C36A]/10 px-6 py-3 text-base font-semibold text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black disabled:cursor-not-allowed disabled:opacity-40 sm:px-8 sm:py-4 sm:text-xl"
                      >
                        {isManualPaymentLinkCreating && (
                          <span
                            aria-hidden="true"
                            className="h-4 w-4 animate-spin rounded-full border-2 border-current/25 border-t-current"
                          />
                        )}
                        {isManualPaymentLinkCreating
                          ? "CREATING PAYMENT LINK..."
                          : "SEND PAYMENT LINK"}
                      </button>
                    )}
                </div>
                </>
              )}
              {manualPaymentLinkStatus && (
                <p
                  role="status"
                  className="text-center text-sm font-semibold text-emerald-300"
                >
                  {manualPaymentLinkStatus}
                </p>
              )}
              <p className="text-center text-xs leading-5 text-zinc-500">
                {isStaffBookingJourney && manualPaymentLinkResult
                  ? "Payment is recorded only after PayFast confirms it."
                  : manualPaymentLinkResult
                  ? "No payment is recorded until the authoritative PayFast ITN succeeds."
                  : isSettledComplimentary
                  ? "This reservation is settled as complimentary. No payment or payment link is created."
                  : isCorporateInvoiceOutstanding
                    ? isStaffBookingJourney
                      ? "Payment can be recorded from Booking Details when the EFT or POP is received. The booking does not auto-expire."
                      : "This Corporate reservation remains Awaiting Payment. Reconcile the EFT after POP is received, or create a managed payment link later from Booking Details."
                    : isCorporateInvoicePaid
                      ? isStaffBookingJourney
                        ? "Paid by EFT. No online payment or payment link is created."
                        : "This Corporate reservation is settled by manual EFT evidence. PayFast and payment links are not used."
                  : getCurrencyCents(amountDueNow) === 0
                  ? "Your booking will be completed securely. Digital tickets and confirmation email are sent after confirmation."
                  : "Secure online payment. Digital tickets and confirmation email are sent after PayFast confirms payment."}
              </p>
            </form>
          </div>
        </div>
      )}

      {secretGuestListEnabled && secretGuestListShow && (
        <SecretGuestListPanel
          initialPartySize={partySize}
          onClose={() => setSecretGuestListShowId("")}
          open={Boolean(secretGuestListShowId)}
          performanceLabel={getCompactShowDateTime(secretGuestListShow)}
          showId={secretGuestListShow.supabaseId ?? secretGuestListShow.id}
          venueLabel={
            getShowVenueKey(secretGuestListShow)
              ? getEntryLocationLabel(getShowVenueKey(secretGuestListShow))
              : secretGuestListShow.venueName ?? "Zingara"
          }
        />
      )}

      <button
        type="button"
        onClick={() =>
          window.scrollTo({ top: 0, behavior: "smooth" })
        }
        className={`mobile-portrait-back-to-top fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-50 hidden h-12 w-12 place-items-center rounded-full border border-[#D8C36A]/45 bg-black/75 text-xl font-bold text-[#F2D66C] shadow-[0_0_26px_rgba(216,195,106,0.28)] backdrop-blur-xl transition duration-300 ${
          isBackToTopVisible &&
          !(isStaffBookingJourney && isConfirmationOpen)
            ? "translate-y-0 scale-100 opacity-100"
            : "pointer-events-none translate-y-3 scale-95 opacity-0"
        }`}
        aria-label="Back to top"
      >
        ↑
      </button>
    </main>
    </PublicMaintenanceBoundary>
  );
}
