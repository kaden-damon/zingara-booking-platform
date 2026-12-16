import { getComplimentaryInternalValue } from "../internalComplimentaryBooking.ts";
import { calculateSavedBookingDeposit, resolveBookingOutstandingBalance } from "../paymentControls.ts";

export type TablePlanFinancialPayment = {
  amount: number;
  method: string | null;
  payment_status: string;
  payment_type: string;
  provider_transaction_id?: string | null;
  provider_gross_amount?: number | null;
  transaction_fee_amount?: number | null;
};

export type TablePlanLegacyPaymentEvidence = {
  bar_gratuity_amount?: number;
  bar_tab_paid_amount?: number;
  booking_id: string;
  complimentary: boolean;
  complimentary_amount?: number;
  full_card_amount: number;
  full_eft_amount: number;
  halaal_meals_amount?: number;
  kosher_meals_amount?: number;
  pre_paid_card_amount: number;
  pre_paid_eft_amount: number;
  source_ticket_amount?: number;
  ticket_gratuity_amount?: number;
};

export type TablePlanValueAllocation = {
  policyApplied?: boolean;
  ticketPaidAmount?: number;
  barTabAmount: number;
  paymentMethod: "card" | "eft" | "unknown";
  ticketAmount: number;
  ticketGratuityAmount: number;
  ticketGratuityPaidAmount?: number;
  barGratuityAmount?: number;
};

export type TablePlanFinancialBreakdown = {
  barGratuityAmount: number;
  barTabPaidAmount: number;
  complimentaryAmount: number;
  mediaAmount: number;
  fullCard: number;
  fullEft: number;
  methodUnknownPaid: number;
  methodUnknownFullPaid: number;
  methodUnknownPrePaid: number;
  prePaidCard: number;
  prePaidEft: number;
  halaalMealsAmount: number;
  kosherMealsAmount: number;
  ticketObligation: number;
  ticketGratuityAmount: number;
  totalPaid: number;
  toPay: number;
  tradexAmount: number;
};

export type TablePlanPaymentSummary = {
  amountPaid: number;
  depositRequirement: number;
  outstanding: number;
};

export const tablePlanCurrencyNumberFormat =
  '"R" #,##0.00;[Red]"-R" #,##0.00;"R" 0.00';
export const tablePlanFinancialColumnHeaders = [
  "FULL-PYT-CC",
  "PRE-PYT /CC",
  "PRE-PYT /EFT",
  "FULL-PYT/EFT",
  "TO PAY",
  "MEDIA",
  "TRADEX",
  "COMP",
  "HALAAL MEALS",
  "KOSHER MEALS",
  "T/GRT-PAID",
  "B/TAB PAID",
  "B/GRAT PAID",
  "TIPS",
] as const;

export function getDineplanZoneReceiptFormula(
  firstDataRow: number,
  finalDataRow: number,
  firstColumn = "K",
  lastColumn = "N",
) {
  return `SUM(${firstColumn}${firstDataRow}:${lastColumn}${finalDataRow})`;
}

export function getTablePlanToPayTotalFormula(
  tableTotalsRow: number,
  column = "O",
) {
  return `SUM(${column}${tableTotalsRow})`;
}

type TablePlanFinancialInput = {
  operationalProjection?: ReturnType<typeof import("../bookingAddons").getOperationalFinancialProjection>;
  bookingOrigin?: string | null;
  complimentaryCategory?: "standard" | "media" | "tradex" | null;
  complimentaryGuestCounts?: {
    media: number;
    standard: number;
    tradex: number;
  } | null;
  confirmedPaidAmount: number;
  configuredUnitPrice?: number;
  guestCount: number;
  paymentOption?: string | null;
  paymentStatus: string;
  totalAmount: number;
  valueAllocation?: TablePlanValueAllocation | null;
};

function toMoney(value: number | null | undefined) {
  return Math.max(Math.round((Number(value) || 0) * 100), 0) / 100;
}

export function resolveTablePlanPaymentSummary(input: {
  bookingOrigin?: string | null;
  bookingStatus?: string | null;
  paymentStatus?: string | null;
  amountPaid: number;
  balanceOutstanding: number;
  depositPercentage?: number | null;
  depositPerPerson?: number | null;
  guestCount?: number;
  totalAmount: number;
}): TablePlanPaymentSummary {
  const percentage = Number(input.depositPercentage);
  const depositPercentage =
    input.depositPercentage != null && Number.isFinite(percentage)
      ? percentage
      : 100;

  return {
    amountPaid: toMoney(input.amountPaid),
    depositRequirement: input.guestCount != null && input.depositPerPerson != null && Number.isFinite(input.depositPerPerson) && input.depositPerPerson >= 0
      ? calculateSavedBookingDeposit({totalAmount:input.totalAmount,guestCount:input.guestCount,depositPerPerson:input.depositPerPerson})
      : toMoney(Math.ceil(toMoney(input.totalAmount) * (depositPercentage / 100))),
    outstanding: toMoney(resolveBookingOutstandingBalance({ ...input,
      confirmedPaidAmount: input.amountPaid, recordedOutstanding: input.balanceOutstanding })),
  };
}

function formatTablePlanCurrencyText(value: number) {
  const money = toMoney(value);

  return `R${money.toLocaleString("en-US", {
    maximumFractionDigits: 2,
    minimumFractionDigits: Number.isInteger(money) ? 0 : 2,
  })}`;
}

export function formatTablePlanPaymentSummary(
  summary: TablePlanPaymentSummary,
) {
  return [
    `Paid ${formatTablePlanCurrencyText(summary.amountPaid)}`,
    `Outstanding ${formatTablePlanCurrencyText(summary.outstanding)}`,
  ].join(" · ");
}

export function formatTablePlanDepositAmount(
  summary: TablePlanPaymentSummary,
) {
  return `Deposit ${formatTablePlanCurrencyText(summary.depositRequirement)}`;
}

function getPaymentBucket(payment: TablePlanFinancialPayment) {
  const normalizedMethod = (payment.method ?? "").trim().toLowerCase();
  const isCard =
    [
      "card",
      "cc",
      "credit card",
      "credit-card",
      "online",
      "payfast",
      "payment link",
      "payment-link",
    ].includes(normalizedMethod) ||
    (normalizedMethod === "platform" &&
      Boolean(payment.provider_transaction_id?.trim()));
  const isEft = ["eft", "bank transfer", "bank-transfer"].includes(
    normalizedMethod,
  );

  if (!isCard && !isEft) {
    return null;
  }

  if (payment.payment_type === "deposit") {
    return isCard ? "prePaidCard" : "prePaidEft";
  }

  if (
    payment.payment_type === "balance" ||
    payment.payment_type === "full_payment"
  ) {
    return isCard ? "fullCard" : "fullEft";
  }

  return null;
}

function resolveAuthoritativeTicketObligation(
  input: TablePlanFinancialInput,
  totalPaid: number,
  legacyEvidence?: TablePlanLegacyPaymentEvidence | null,
) {
  const storedObligation = toMoney(input.totalAmount);
  const sourceTicketObligation = toMoney(
    legacyEvidence?.source_ticket_amount,
  );
  const fullPaymentEvidence = toMoney(
    toMoney(legacyEvidence?.full_card_amount) +
      toMoney(legacyEvidence?.full_eft_amount),
  );
  const prepaymentEvidence = toMoney(
    toMoney(legacyEvidence?.pre_paid_card_amount) +
      toMoney(legacyEvidence?.pre_paid_eft_amount),
  );

  if (sourceTicketObligation > 0) {
    return sourceTicketObligation;
  }

  if (fullPaymentEvidence > 0) {
    return Math.max(storedObligation, fullPaymentEvidence);
  }

  const importedDepositPlaceholder = Boolean(
    input.bookingOrigin === "data_import" &&
      input.paymentOption === "deposit" &&
      storedObligation > 0 &&
      storedObligation <= totalPaid,
  );
  const storedValueIsProvenPrepayment = Boolean(
    importedDepositPlaceholder ||
      (legacyEvidence &&
        prepaymentEvidence > 0 &&
        storedObligation > 0 &&
        storedObligation <= totalPaid),
  );

  if (storedObligation > 0 && !storedValueIsProvenPrepayment) {
    return storedObligation;
  }

  const configuredObligation = toMoney(
    toMoney(input.configuredUnitPrice) * Math.max(input.guestCount, 0),
  );

  if (configuredObligation > 0) {
    return configuredObligation;
  }

  return Math.max(storedObligation, totalPaid);
}

export function calculateTablePlanFinancialBreakdown(
  input: TablePlanFinancialInput,
  payments: TablePlanFinancialPayment[],
  legacyEvidence?: TablePlanLegacyPaymentEvidence | null,
): TablePlanFinancialBreakdown {
  const authoritativePaid = toMoney(input.confirmedPaidAmount);
  const valueAllocation = input.valueAllocation;
  const category = input.complimentaryCategory ?? null;
  const allocatedCompCounts = input.complimentaryGuestCounts;
  const hasAllocatedCompCounts = Boolean(
    allocatedCompCounts &&
      allocatedCompCounts.media +
        allocatedCompCounts.standard +
        allocatedCompCounts.tradex >
        0,
  );
  const isComplimentary = category !== null || (legacyEvidence
    ? legacyEvidence.complimentary === true
    : input.paymentStatus === "comp_vip");
  const isStandardComplimentary =
    isComplimentary && (category === null || category === "standard");
  const breakdown: TablePlanFinancialBreakdown = {
    barGratuityAmount: toMoney(valueAllocation?.barGratuityAmount ?? legacyEvidence?.bar_gratuity_amount),
    barTabPaidAmount: valueAllocation
      ? toMoney(valueAllocation.barTabAmount)
      : toMoney(legacyEvidence?.bar_tab_paid_amount),
    complimentaryAmount: hasAllocatedCompCounts
      ? getComplimentaryInternalValue(allocatedCompCounts!.standard)
      : isStandardComplimentary
        ? getComplimentaryInternalValue(input.guestCount)
        : 0,
    fullCard: 0,
    fullEft: 0,
    methodUnknownPaid: 0,
    methodUnknownFullPaid: 0,
    methodUnknownPrePaid: 0,
    prePaidCard: 0,
    prePaidEft: 0,
    halaalMealsAmount: toMoney(legacyEvidence?.halaal_meals_amount),
    kosherMealsAmount: toMoney(legacyEvidence?.kosher_meals_amount),
    mediaAmount: hasAllocatedCompCounts
      ? getComplimentaryInternalValue(allocatedCompCounts!.media)
      : category === "media"
        ? getComplimentaryInternalValue(input.guestCount)
        : 0,
    ticketObligation: 0,
    ticketGratuityAmount: valueAllocation
      ? toMoney(valueAllocation.ticketGratuityPaidAmount ?? valueAllocation.ticketGratuityAmount)
      : toMoney(legacyEvidence?.ticket_gratuity_amount),
    totalPaid: isStandardComplimentary ? 0 : authoritativePaid,
    toPay: 0,
    tradexAmount: hasAllocatedCompCounts
      ? getComplimentaryInternalValue(allocatedCompCounts!.tradex)
      : category === "tradex"
        ? getComplimentaryInternalValue(input.guestCount)
        : 0,
  };
  let classifiedPaid = 0;

  if (legacyEvidence) {
    const evidenceAmounts = [
      legacyEvidence.full_card_amount,
      legacyEvidence.pre_paid_card_amount,
      legacyEvidence.pre_paid_eft_amount,
      legacyEvidence.full_eft_amount,
    ].map(toMoney);

    for (const [bucket, evidenceAmount] of [
      ["fullCard", evidenceAmounts[0]],
      ["prePaidCard", evidenceAmounts[1]],
      ["prePaidEft", evidenceAmounts[2]],
      ["fullEft", evidenceAmounts[3]],
    ] as const) {
      breakdown[bucket] += evidenceAmount;
      classifiedPaid += evidenceAmount;
    }

    if (valueAllocation) {
      breakdown.fullCard = 0;
      breakdown.prePaidCard = 0;
      breakdown.prePaidEft = 0;
      breakdown.fullEft = 0;
      if (valueAllocation.paymentMethod === "card") {
        breakdown.fullCard = toMoney(valueAllocation.ticketAmount);
      } else if (valueAllocation.paymentMethod === "eft") {
        breakdown.fullEft = toMoney(valueAllocation.ticketAmount);
      }
      classifiedPaid =
        valueAllocation.paymentMethod === "unknown"
          ? 0
          : toMoney(valueAllocation.ticketAmount);
    }

    const recoveredAncillaryAmount =
      breakdown.ticketGratuityAmount +
      breakdown.barTabPaidAmount +
      breakdown.barGratuityAmount +
      breakdown.halaalMealsAmount +
      breakdown.kosherMealsAmount;
    breakdown.methodUnknownPaid = isStandardComplimentary
      ? 0
      : toMoney(
          authoritativePaid - classifiedPaid - recoveredAncillaryAmount,
        );
    breakdown.totalPaid = toMoney(
      classifiedPaid + breakdown.methodUnknownPaid,
    );

  } else {
    for (const payment of payments) {
      if (
        !["deposit_paid", "fully_paid"].includes(payment.payment_status) ||
        toMoney(payment.amount) <= 0
      ) {
        continue;
      }

      const bucket = getPaymentBucket(payment);

      if (!bucket) {
        continue;
      }

      const availableAmount = Math.max(breakdown.totalPaid - classifiedPaid, 0);
      const classifiedAmount = Math.min(
        toMoney(payment.amount),
        availableAmount,
      );

      breakdown[bucket] += classifiedAmount;
      classifiedPaid += classifiedAmount;
    }

    breakdown.methodUnknownPaid = toMoney(
      breakdown.totalPaid - classifiedPaid,
    );
  }

  breakdown.ticketObligation = isComplimentary
    ? 0
    : valueAllocation
      ? toMoney(valueAllocation.ticketAmount)
      : resolveAuthoritativeTicketObligation(
        input,
        breakdown.totalPaid,
        legacyEvidence,
      );
  if (valueAllocation?.policyApplied && !isComplimentary) {
    // Retained forfeiture/refund reserves are receipts, not extra ticket sales.
    breakdown.fullCard = breakdown.prePaidCard = breakdown.prePaidEft = breakdown.fullEft = 0;
    breakdown.methodUnknownPaid = toMoney(Math.max(0, authoritativePaid - breakdown.ticketGratuityAmount - breakdown.barTabPaidAmount - breakdown.barGratuityAmount - breakdown.halaalMealsAmount - breakdown.kosherMealsAmount));
    breakdown.totalPaid = toMoney(valueAllocation.ticketPaidAmount ?? valueAllocation.ticketAmount);
  }
  const projection = input.operationalProjection;
  const agreed = !valueAllocation && projection?.hasSeparateGratuity ? projection : null;
  const agreementSettled = input.paymentStatus === "fully_paid" && authoritativePaid >= input.totalAmount;
  if (agreed && !isComplimentary) breakdown.ticketObligation = agreed.ticketAmount;
  if (agreed && !isComplimentary && agreementSettled) {
    breakdown.ticketGratuityAmount = agreed.gratuityAmount;
    breakdown.barTabPaidAmount = agreed.barTabAmount;
    breakdown.barGratuityAmount = agreed.barGratuityAmount;
    breakdown.totalPaid = toMoney(Math.min(agreed.ticketAmount,
      Math.max(0, authoritativePaid - agreed.gratuityAmount - agreed.addonsAmount - agreed.barGratuityAmount)));
    let remaining = breakdown.totalPaid;
    for (const key of ["fullCard", "prePaidCard", "prePaidEft", "fullEft"] as const) {
      breakdown[key] = Math.min(breakdown[key], remaining);
      remaining = toMoney(remaining - breakdown[key]);
    }
    breakdown.methodUnknownPaid = remaining;
  }
  breakdown.toPay = isComplimentary
    ? 0
    : agreed && !agreementSettled
      ? toMoney(input.totalAmount - authoritativePaid)
    : toMoney(breakdown.ticketObligation - breakdown.totalPaid);
  breakdown.methodUnknownFullPaid =
    input.paymentStatus === "fully_paid" ? breakdown.methodUnknownPaid : 0;
  breakdown.methodUnknownPrePaid =
    input.paymentStatus === "fully_paid" ? 0 : breakdown.methodUnknownPaid;

  return breakdown;
}
