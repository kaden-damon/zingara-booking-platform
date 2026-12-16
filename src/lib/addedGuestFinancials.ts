import type { BookingOrigin, DemoBooking, PaymentOption } from "./zingaraDemo";

export type AddedGuestPricingBasis =
  | {
      paymentBasis: PaymentOption;
      source: NonNullable<DemoBooking["agreedPriceSource"]>;
      unitAmount: number;
      gratuityRate?: number;
    }
  | {
      paymentBasis: "unknown";
      source: "unknown";
      unitAmount: null;
    };

export type LegacyGuestIncreasePaymentBasis = "deposit" | "full";

export function matchesAddedGuestPreview(expected: unknown, actual: number | null) {
  return typeof expected === "number" && Number.isFinite(expected) && actual !== null &&
    Math.round(expected * 100) === Math.round(actual * 100);
}

export function calculateAuthorizedLegacyIncrease(input: {
  amountPaid: number;
  currentTotal: number;
  currentGuestCount: number;
  newGuestCount: number;
  paymentBasis: LegacyGuestIncreasePaymentBasis | "";
  unitAmount: number;
}) {
  const addedGuests = Math.max(input.newGuestCount - input.currentGuestCount, 0);
  const validBasis = input.paymentBasis === "deposit" || input.paymentBasis === "full";
  const validRate = Number.isFinite(input.unitAmount) && input.unitAmount > 0;
  const additionalAmount =
    addedGuests > 0 && validBasis && validRate
      ? Math.round(addedGuests * input.unitAmount * 100) / 100
      : null;
  const newTotal =
    additionalAmount === null
      ? null
      : Math.round((input.currentTotal + additionalAmount) * 100) / 100;

  return {
    addedGuests,
    additionalAmount,
    newOutstanding:
      newTotal === null
        ? null
        : Math.max(Math.round((newTotal - input.amountPaid) * 100) / 100, 0),
    newTotal,
  };
}

function positiveMoney(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0
    ? Math.round(amount * 100) / 100
    : null;
}

export function resolveAddedGuestPricingBasis(input: {
  amountPaid?: number | null;
  balanceOutstanding?: number | null;
  bookingOrigin?: BookingOrigin | null;
  metadata: Partial<DemoBooking> | null;
  paymentStatus?: string | null;
  subtotalAmount?: number | null;
  totalAmount?: number | null;
  serviceFeeAmount?: number | null;
}) : AddedGuestPricingBasis {
  const provenance = input.metadata?.pricingProvenance;
  const provenanceRate = positiveMoney(provenance?.agreedPricePerPerson);
  const provenanceDeposit = positiveMoney(provenance?.depositPerPerson);
  const agreement = input.metadata?.operationalFinancialAgreement;
  if (agreement && Number.isInteger(input.metadata?.partySize) && Number(input.metadata?.partySize) > 0) {
    const tickets = Number(input.metadata?.valueAllocation?.ticketAmount ?? Number(agreement.ticketAmount) - Number(agreement.discountAmount));
    const gratuity = Number(input.metadata?.valueAllocation?.ticketGratuityAmount ?? agreement.gratuityAmount);
    if (tickets === 0 && gratuity === 0 && input.paymentStatus === "comp_vip" &&
      Number(input.totalAmount) === 0 && Number(input.amountPaid) === 0) {
      return { paymentBasis: "full", source: "complimentary", unitAmount: 0 };
    }
    if (tickets === 0 && gratuity === 0 && Number.isFinite(input.totalAmount) &&
      Number(input.amountPaid) >= 0 &&
      Number(input.balanceOutstanding) === Math.max(Number(input.totalAmount) - Number(input.amountPaid), 0)) {
      return { paymentBasis: "full", source: "staff-agreed", unitAmount: 0 };
    }
    if (Number.isFinite(tickets) && tickets > 0 && Number.isFinite(gratuity) && gratuity >= 0) {
      return { paymentBasis: "full", source: "staff-agreed", unitAmount: Math.round(tickets / Number(input.metadata?.partySize) * 100) / 100,
        ...(gratuity > 0 ? { gratuityRate: gratuity / tickets } : {}) };
    }
  }

  const isAuthoritativeComplimentary =
    input.paymentStatus === "comp_vip" &&
    provenance?.source === "complimentary" &&
    Number(input.subtotalAmount) === 0 &&
    Number(input.totalAmount) === 0 &&
    Number(input.amountPaid) === 0 &&
    Number(input.balanceOutstanding) === 0;

  if (isAuthoritativeComplimentary) {
    return {
      paymentBasis: "full",
      source: "complimentary",
      unitAmount: 0,
    };
  }

  const nativeBooking = input.bookingOrigin === "admin_staff" || input.bookingOrigin === "customer_public";
  const nativeSource = provenance?.source ?? input.metadata?.agreedPriceSource ?? "standard-zone";
  const ticketRate = provenanceRate ?? positiveMoney(input.metadata?.pricePerPerson);
  const paymentModel = provenance?.paymentModel ?? input.metadata?.paymentOption;
  if (nativeBooking && input.metadata?.source !== "corporate-direct" &&
    ["standard-zone", "friends-family", "show-specific"].includes(nativeSource) &&
    ticketRate && (paymentModel === "deposit" || paymentModel === "full")) {
    const existingGratuity = Number(input.metadata?.valueAllocation?.ticketGratuityAmount ??
      input.serviceFeeAmount ?? input.metadata?.serviceFeeAmount) > 0 &&
      input.metadata?.gratuityPolicy !== "pay-at-venue";
    return {
      paymentBasis: "full",
      source: nativeSource,
      unitAmount: ticketRate,
      ...(existingGratuity ? { gratuityRate: 0.125 } : {}),
    };
  }

  if (
    provenance &&
    (provenance.paymentModel === "deposit" || provenance.paymentModel === "full") &&
    provenanceRate &&
    (provenance.paymentModel === "full" || provenanceDeposit)
  ) {
    return {
      paymentBasis: provenance.paymentModel,
      source: provenance.source,
      unitAmount:
        provenance.paymentModel === "deposit"
          ? (provenanceDeposit as number)
          : provenanceRate,
    };
  }

  if (
    input.bookingOrigin === "data_import" ||
    input.bookingOrigin === "legacy_unknown" ||
    !input.metadata
  ) {
    return { paymentBasis: "unknown", source: "unknown", unitAmount: null };
  }

  const paymentBasis = input.metadata.paymentOption;
  const agreedRate = positiveMoney(input.metadata.pricePerPerson);

  if ((paymentBasis !== "deposit" && paymentBasis !== "full") || !agreedRate) {
    return { paymentBasis: "unknown", source: "unknown", unitAmount: null };
  }

  if (paymentBasis === "full") {
    return {
      paymentBasis,
      source: input.metadata.agreedPriceSource ?? "standard-zone",
      unitAmount: agreedRate,
    };
  }

  const originalGuests = Number(input.metadata.partySize);
  const originalTotal = positiveMoney(input.metadata.totalPrice);
  const depositPercentage = Number(input.metadata.depositPercentage);
  const derivedDeposit =
    Number.isInteger(originalGuests) &&
    originalGuests > 0 &&
    originalTotal &&
    Number.isFinite(depositPercentage) &&
    depositPercentage > 0
      ? positiveMoney((originalTotal * depositPercentage) / 100 / originalGuests)
      : null;

  return derivedDeposit
    ? {
        paymentBasis,
        source: input.metadata.agreedPriceSource ?? "standard-zone",
        unitAmount: derivedDeposit,
      }
    : { paymentBasis: "unknown", source: "unknown", unitAmount: null };
}

export function calculateAddedGuestFinancials(input: {
  basis: AddedGuestPricingBasis;
  currentGuestCount: number;
  currentOutstanding: number;
  unallocatedPaymentAmount?: number;
  newGuestCount: number;
}) {
  const addedGuests = Math.max(input.newGuestCount - input.currentGuestCount, 0);
  const additionalAmount =
    input.basis.unitAmount === null
      ? null
      : (() => {
          const tickets = Math.round(addedGuests * input.basis.unitAmount * 100) / 100;
          const gratuity = "gratuityRate" in input.basis
            ? Math.round(tickets * (input.basis.gratuityRate ?? 0) * 100) / 100 : 0;
          return Math.round((tickets + gratuity) * 100) / 100;
        })();

  return {
    addedGuests,
    additionalAmount,
    newOutstanding:
      additionalAmount === null
        ? null
        : Math.max(Math.round((input.currentOutstanding + additionalAmount -
          (input.unallocatedPaymentAmount ?? 0)) * 100) / 100, 0),
  };
}
