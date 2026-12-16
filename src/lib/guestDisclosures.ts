import { isAuthoritativeCorporateBooking } from "./bookingClassification";
import type { DemoBooking } from "./zingaraDemo";

type EntryLocationKey = "cape-town" | "johannesburg";
export const capeTownWelcomeInclusion = "A welcome drink and canapés on arrival.";
const johannesburgWelcomeInclusion = "A welcome drink on arrival.";

export function isStandardPaymentDisclosure(booking: Partial<DemoBooking>) {
  return !isAuthoritativeCorporateBooking({
    bookingSource: booking.source,
    bookingOrigin: booking.bookingOrigin,
    corporateRequestId: booking.corporateRequestId,
  }) && booking.paymentStatus !== "comp-vip" && !booking.complimentaryCategory &&
    !(booking.bookingOrigin === "data_import" && !booking.gratuityPolicy) &&
    !booking.corporatePaymentBasis;
}

export const standardPaymentAndGratuity = {
  heading: "Payment and gratuity:",
  online: "A deposit of R550 per guest is required to secure your booking. The remaining ticket balance, plus additional drinks and a discretional gratuity on dinner and drinks, is payable on the night",
  upfront: "Should you wish to settle your booking in full upfront, please contact our Box Office directly.",
  deposit: "Your deposit of R550 per person secures your booking, the balance of your ticket price plus additional drinks and gratuity on dinner and drinks is payable on the night.",
  full: "Your tickets are paid in full. Additional drinks and a discretional gratuity on dinner and drinks are payable on the night.",
  prepaid: "Your booking includes prepaid dinner gratuity, which is not payable again. Additional drinks and a discretional gratuity on drinks are payable on the night.",
  nye: "additional drinks plus a discretional gratuity on dinner and drinks is payable on the night",
  contact: "Box Office: boxoffice@zingara.co.za · 021 891 0448",
} as const;

function resolveGuestVenueLocation(
  venue: EntryLocationKey | string | null | undefined,
): EntryLocationKey | null {
  const normalizedVenue = String(venue ?? "").trim().toLowerCase();

  if (normalizedVenue.includes("johannesburg") || normalizedVenue.includes("joburg")) {
    return "johannesburg";
  }
  if (normalizedVenue.includes("cape town") || normalizedVenue.includes("cape-town")) {
    return "cape-town";
  }
  return null;
}

export type GuestPaymentDisclosureInput = {
  booking?: Partial<DemoBooking>;
  onlineBooking?: boolean;
  showDate?: string;
  standardBooking?: boolean;
  balanceOutstanding?: number | null;
  gratuityPolicy?: "online-collected" | "pay-at-venue" | null;
  serviceFeeAmount?: number | null;
};

export function getGuestVenueInclusions(
  venue: EntryLocationKey | string | null | undefined,
) {
  const location = resolveGuestVenueLocation(venue);

  if (location === "cape-town") {
    return [
      capeTownWelcomeInclusion,
      "A decadent 3 course dinner.",
      "2½-hour performance experience.",
    ];
  }

  if (location === "johannesburg") {
    return [
      johannesburgWelcomeInclusion,
      "A decadent 4 course dinner.",
      "2½-hour performance experience.",
    ];
  }

  return [];
}

export function getSeatingPreviewTicketInclusion(
  venue: EntryLocationKey | string | null | undefined,
) {
  const location = resolveGuestVenueLocation(venue);

  if (location === "cape-town") {
    return `Your ticket includes: ${capeTownWelcomeInclusion} A decadent 3-course dinner and a 2½-hour performance experience.`;
  }
  if (location === "johannesburg") {
    return `Your ticket includes: ${johannesburgWelcomeInclusion} A decadent 4-course dinner and a 2½-hour performance experience.`;
  }
  return "";
}

export function formatSeatingPreviewSeatAvailability(remainingSeats: number) {
  return `${remainingSeats} ${remainingSeats === 1 ? "Seat" : "Seats"} Available`;
}

export function formatSeatingPreviewRecommendation(
  showDateTime: string,
  zoneTitle: string,
) {
  return `You can also check ${showDateTime.trim()} for ${zoneTitle.trim()}.`;
}

export function getGuestPaymentDisclosures({
  booking,
  onlineBooking = false,
  showDate,
  standardBooking = true,
  balanceOutstanding = 0,
  serviceFeeAmount = 0,
}: GuestPaymentDisclosureInput) {
  const notices: string[] = [];

  if (standardBooking) {
    const collected = Number(booking?.gratuityCollectedAmount) || 0;
    if ((collected > 0 && collected >= Number(serviceFeeAmount)) || (Number(serviceFeeAmount) > 0 && Number(balanceOutstanding) <= 0 && Number(booking?.amountPaid) > 0)) {
      return [standardPaymentAndGratuity.prepaid];
    }
    if (Number(serviceFeeAmount) > 0 && Number(balanceOutstanding) > 0) {
      return ["Your outstanding ticket balance remains payable through your secure payment link or agreed payment arrangement."];
    }
    if (showDate === "2026-12-31" || booking?.paymentPolicy === "full-payment-only") return [standardPaymentAndGratuity.nye];
    if (onlineBooking) return [standardPaymentAndGratuity.online, standardPaymentAndGratuity.upfront, standardPaymentAndGratuity.contact];
    if (booking?.paymentStatus === "fully-paid" || (Number(balanceOutstanding) <= 0 && Number(booking?.amountPaid) > 0)) return [standardPaymentAndGratuity.full];
    if (Number(booking?.amountPaid) > 0 && booking?.pricingProvenance?.depositPerPerson === 550 &&
      (booking.paymentOption === "deposit" || booking.publicPaymentPolicy === "deposit-only-v1")) return [standardPaymentAndGratuity.deposit];
    if (booking?.publicPaymentPolicy === "deposit-only-v1") return [standardPaymentAndGratuity.online, standardPaymentAndGratuity.upfront, standardPaymentAndGratuity.contact];
    if (booking?.paymentOption === "full" && Number(balanceOutstanding) > 0) return ["Your outstanding ticket balance remains payable through your secure payment link or agreed payment arrangement."];
    // Unknown historical deposit terms must not be relabelled as R550 per person.
    return ["If you have paid a deposit to secure your booking, the balance of your ticket price plus additional drinks and gratuity on dinner and drinks is payable on the night."];
  }

  if (Number(balanceOutstanding) > 0) {
    notices.push(
      "Your outstanding ticket balance remains payable through your secure payment link or agreed payment arrangement.",
    );
  }

  if (Number(serviceFeeAmount) > 0) {
    notices.push(
      "A 12.5% gratuity for parties of six or more is included in the booking total and calculated on the discounted seating and add-on subtotal.",
    );
  }

  notices.push(
    Number(serviceFeeAmount) === 0
      ? "Applicable gratuity and additional drinks are payable at the venue."
      : "Additional drinks and gratuity on drinks are payable on the night.",
  );

  return notices;
}
