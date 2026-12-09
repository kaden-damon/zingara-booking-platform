import type { XeroDocumentLineInput } from "./documentMath";
import { readCorporateBuyoutAgreement } from "../corporateBuyoutAgreement.ts";
import { readReductionAllocation } from "../guestReductionPolicy.ts";
import { getOperationalFinancialProjection } from "../bookingAddons";

export type BookingInvoiceRevenueCategory =
  | "buyouts"
  | "corporate"
  | "ticket_sales";

type BookingInvoiceAmounts = {
  addonsTotal: number;
  bookingFeeAmount?: number;
  bookingReference: string;
  bookingNotes?: string | null;
  discountAmount: number;
  revenueCategory: BookingInvoiceRevenueCategory;
  serviceFee: number;
  subtotalAmount: number;
  totalAmount: number;
};

function cents(value: number) {
  if (!Number.isFinite(value)) throw new Error("Booking financials are invalid.");
  return Math.round(value * 100);
}

function amount(value: number) {
  return (value / 100).toFixed(2);
}

function line(
  description: string,
  mappingCategory: string,
  valueCents: number,
  taxRatePercent: string | null,
): XeroDocumentLineInput {
  return {
    description,
    mappingCategory,
    quantity: "1",
    taxCode: null,
    taxRatePercent,
    unitPrice: amount(valueCents),
  };
}

export function buildAuthoritativeBookingInvoiceDraft(
  input: BookingInvoiceAmounts,
) {
  if (readReductionAllocation(input.bookingNotes)) {
    throw new Error("This booking has a cancellation allocation. Accounts must reconcile forfeiture, refund and gratuity components before preparing an accounting document.");
  }
  const subtotalCents = cents(input.subtotalAmount);
  const addonsCents = cents(input.addonsTotal);
  const discountCents = cents(input.discountAmount);
  const gratuityCents = cents(input.serviceFee);
  const totalCents = cents(input.totalAmount);
  const agreement = readCorporateBuyoutAgreement(input.bookingNotes);
  if (agreement) {
    const addons = agreement.addons.reduce((sum, a) => sum + cents(a.amount), 0);
    const netBase = cents(agreement.originalBase) - cents(agreement.discount);
    if (input.revenueCategory !== "buyouts" || addonsCents !== addons ||
      discountCents !== cents(agreement.discount) || gratuityCents !== cents(agreement.gratuity) ||
      subtotalCents !== cents(agreement.originalBase) + cents(agreement.vat) + addons ||
      totalCents !== netBase + cents(agreement.vat) + gratuityCents + addons) {
      throw new Error("The current booking no longer matches its documented buyout components.");
    }
    // The agreement discount is pre-VAT; ordinary booking discounts are inclusive.
    const originalGross = cents(agreement.originalBase) + Math.round(cents(agreement.originalBase) * 0.15);
    const discountGross = cents(agreement.discount) + Math.round(cents(agreement.discount) * 0.15);
    if (originalGross - discountGross !== netBase + cents(agreement.vat)) {
      throw new Error("The documented package VAT does not reconcile to invoice cents.");
    }
    const lines = [
      line(`${agreement.packageName} - original package (excluding VAT ${amount(cents(agreement.originalBase))})`, "buyouts", originalGross, "15"),
      line(`Agreed package discount (excluding VAT ${amount(discountCents)})`, "discounts", -discountGross, "15"),
      ...agreement.addons.filter(a => a.amount > 0).map(a => line(`${a.name} - ${a.description}`, "addons", cents(a.amount), "15")),
      line("Dinner-show gratuity - 12.5% of original package", "gratuity", gratuityCents, null),
    ];
    return { lineAmountType: "inclusive" as const, lines, totalCents };
  }
  let metadata;
  try {
    metadata = input.bookingNotes?.startsWith("__zingara_booking_meta__:")
      ? JSON.parse(input.bookingNotes.slice("__zingara_booking_meta__:".length)) : null;
  } catch { /* Historical free-text notes retain the existing calculation. */ }
  const saved = getOperationalFinancialProjection(metadata, input.totalAmount);
  if (saved && input.revenueCategory !== "buyouts") {
    const c = saved.components;
    if (c.forfeitedAmount || c.gratuityForfeitedAmount || c.refundReviewAmount || c.gratuityReviewAmount) {
      throw new Error("This booking has a cancellation allocation. Accounts must reconcile forfeiture, refund and gratuity components before preparing an accounting document.");
    }
    const lines = [
      line(`Booking ${input.bookingReference} - ticket sales`, input.revenueCategory, cents(c.ticketAmount), "15"),
      line(`Booking ${input.bookingReference} - discount`, "discounts", -cents(c.discountAmount), "15"),
      line(`Booking ${input.bookingReference} - booking fee`, "booking_fee", cents(saved.bookingFeeAmount), "15"),
      line(`Booking ${input.bookingReference} - add-ons`, "addons", cents(saved.addonsAmount - saved.bookingFeeAmount), "15"),
      line(`Booking ${input.bookingReference} - ${saved.hasSeparateGratuity ? "show gratuity" : "combined historical gratuity"}`, "gratuity", cents(saved.gratuityAmount), null),
      line(`Booking ${input.bookingReference} - drinks gratuity`, "gratuity", cents(saved.barGratuityAmount), null),
    ].filter(row => Number(row.unitPrice) !== 0);
    if (!lines.length) throw new Error("The booking has no invoiceable value.");
    return { lineAmountType: "inclusive" as const, lines, totalCents };
  }
  const ticketGrossCents = subtotalCents - addonsCents;
  const bookingFeeCents = input.bookingFeeAmount === undefined
    ? (ticketGrossCents > 0 ? Math.min(1_000, ticketGrossCents) : 0)
    : Math.min(Math.max(cents(input.bookingFeeAmount), 0), ticketGrossCents);
  const ticketSalesCents = ticketGrossCents - bookingFeeCents;

  if (
    subtotalCents < 0 ||
    addonsCents < 0 ||
    discountCents < 0 ||
    gratuityCents < 0 ||
    ticketSalesCents < 0 ||
    subtotalCents - discountCents + gratuityCents !== totalCents
  ) {
    throw new Error("Booking financials do not reconcile to the booking total.");
  }

  const lines: XeroDocumentLineInput[] = [];
  if (ticketSalesCents > 0) {
    lines.push(
      line(
        `Booking ${input.bookingReference} - ticket sales`,
        input.revenueCategory,
        ticketSalesCents,
        "15",
      ),
    );
  }
  if (bookingFeeCents > 0) {
    lines.push(
      line(
        `Booking ${input.bookingReference} - booking fee`,
        "booking_fee",
        bookingFeeCents,
        "15",
      ),
    );
  }
  if (addonsCents > 0) {
    lines.push(
      line(
        `Booking ${input.bookingReference} - add-ons`,
        "addons",
        addonsCents,
        "15",
      ),
    );
  }
  if (discountCents > 0) {
    lines.push(
      line(
        `Booking ${input.bookingReference} - discount`,
        "discounts",
        -discountCents,
        "15",
      ),
    );
  }
  if (gratuityCents > 0) {
    lines.push(
      line(
        `Booking ${input.bookingReference} - show gratuity`,
        "gratuity",
        gratuityCents,
        null,
      ),
    );
  }

  if (lines.length === 0) throw new Error("The booking has no invoiceable value.");
  return { lineAmountType: "inclusive" as const, lines, totalCents };
}

export function directBookingInvoiceRevenueCategory(input: {
  bookingNotes?: string | null;
  bookingOrigin: string | null;
  bookingSource: string | null;
  corporateRequestId: string | null;
}) {
  const prefix = "__zingara_booking_meta__:";
  if (input.bookingNotes?.startsWith(prefix)) {
    try {
      const metadata = JSON.parse(input.bookingNotes.slice(prefix.length));
      if (metadata?.commercialModel === "fixed-buyout-package") return "buyouts" as const;
    } catch {
      // Legacy notes retain the existing provenance-based classification.
    }
  }
  const source = `${input.bookingOrigin ?? ""} ${input.bookingSource ?? ""}`.toLowerCase();
  if (source.includes("buyout")) return "buyouts" as const;
  if (input.corporateRequestId || source.includes("corporate")) return "corporate" as const;
  return "ticket_sales" as const;
}
