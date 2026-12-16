import { readFile } from "node:fs/promises";
import path from "node:path";
import ExcelJS, { type Cell, type Row, type Worksheet } from "exceljs";
import { getAttendingGuestNameFromNotes } from "../bookingGuestName";
import {
  deriveCustomerNameParts,
  getCustomerDisplayName,
} from "@/lib/customerNameStatus";
import { isLegacyPlaceholderTableCode } from "@/lib/physicalTables";
import { getRestrictedDietaryQuantities } from "@/lib/dietaryAddonOrdering";
import { readCorporateBuyoutAgreement } from "@/lib/corporateBuyoutAgreement";
import { getDietaryAddonSummary, getOperationalFinancialProjection } from "@/lib/bookingAddons";
import {
  resolveBookingCompanyName,
  type BookingCompanyIdentity,
} from "@/lib/bookingCompanyIdentity";
import {
  buildOperationalTableReportRows,
  sanitizeOperationalReportNotes,
  type OperationalTableReportRow,
} from "@/lib/operationalReporting";
import type {
  BookingStatus,
  DemoBooking,
  DemoTable,
  SeatingZoneId,
  TableStatus,
} from "@/lib/zingaraDemo";
import {
  calculateTablePlanFinancialBreakdown,
  formatTablePlanPaymentSummary,
  getDineplanZoneReceiptFormula,
  getTablePlanToPayTotalFormula,
  resolveTablePlanPaymentSummary,
  tablePlanCurrencyNumberFormat,
  tablePlanFinancialColumnHeaders,
  type TablePlanLegacyPaymentEvidence,
  type TablePlanFinancialPayment,
  type TablePlanValueAllocation,
} from "@/lib/exports/tablePlanFinance";
import { resolveGratuityStatus } from "@/lib/gratuityTransition";
import { readReductionAllocation, reductionAllocationSummary } from "../guestReductionPolicy.ts";
import {
  formatGuestAllocationSummary,
  getComplimentaryGuestCounts,
  type BookingGuestAllocation,
} from "@/lib/bookingGuestAllocations";

export const tablePlanTemplatePath = path.join(
  process.cwd(),
  "src/templates/Zingara_Table_Plan_Master_Template.xlsx",
);

type TablePlanZoneId =
  | "private-booths"
  | "middle-ring"
  | "golden-circle"
  | "royal-balcony";

export type TablePlanShow = {
  date: string;
  id: string;
  name: string;
  time: string;
  venue: string;
};

export type TablePlanTable = {
  availability_scope: string | null;
  booking_id: string | null;
  capacity: number | null;
  capacity_configured: boolean;
  id: string;
  is_override: boolean;
  is_physical: boolean;
  merged_from: string[] | null;
  merged_parent_id: string | null;
  override_notes: string | null;
  section: string;
  status: string;
  table_code: string;
};

export type TablePlanBooking = {
  amount_paid: number;
  archived_at: string | null;
  balance_outstanding: number;
  booking_origin: string | null;
  booking_reference: string;
  booking_status: string;
  company_id?: string | null;
  company_name?: string | null;
  corporate_request_id?: string | null;
  customer_id: string | null;
  dietary_requirements: string | null;
  guest_count: number;
  id: string;
  notes: string | null;
  original_price_per_person?: number | null;
  original_zone_entitlements?: Array<{ pax: number; zoneId: SeatingZoneId }> | null;
  payment_status: string;
  service_fee?: number;
  section: string;
  subtotal_amount?: number;
  supplemental_operational_notes?: string[];
  table_id: string | null;
  total_amount: number;
  zone_entitlements?: Array<{ pax: number; zoneId: SeatingZoneId }> | null;
};

export type TablePlanCompany = BookingCompanyIdentity & {
  id: string;
};

export type TablePlanBookingAudit = {
  action: string;
  after_values: Record<string, unknown> | null;
  before_values: Record<string, unknown> | null;
  created_at: string;
  entity_id: string;
};

export type TablePlanCustomer = {
  dietary_requirements: string | null;
  email: string | null;
  first_name: string;
  historical_first_name?: string | null;
  historical_surname?: string | null;
  id: string;
  mobile: string | null;
  relationship_notes: string | null;
  surname: string | null;
};

export type TablePlanPayment = TablePlanFinancialPayment & {
  booking_id: string;
  notes: string | null;
};

export type TablePlanExportInput = {
  bookings: TablePlanBooking[];
  companies?: TablePlanCompany[];
  configuredZonePrices: Record<TablePlanZoneId, number>;
  customers: TablePlanCustomer[];
  legacyPaymentEvidence?: TablePlanLegacyPaymentEvidence[];
  payments: TablePlanPayment[];
  show: TablePlanShow;
  tables: TablePlanTable[];
  templateBuffer?: Buffer;
};

type ZoneLayout = {
  dataRows: number[];
  finalDataRow: number;
  firstDataRow: number;
  subtotalRows: Array<{ end: number; row: number; start: number }>;
};

type TablePlanGroupId =
  | "private-1-11"
  | "private-12-plus"
  | "middle-200"
  | "middle-300"
  | "golden-400"
  | "golden-500"
  | "golden-600"
  | "balcony";

type TablePlanGroupLayout = {
  dataRows: number[];
  subtotalRow: { end: number; row: number; start: number };
};

type LegacyTablePlanAssignment = {
  booking: TablePlanBooking;
  table: TablePlanTable;
};

type TablePlanOperationalRow = {
  allocatedPax: number;
  booking?: TablePlanBooking;
  buyoutCoverage?: boolean;
  capacity: number;
  capacityConfigured: boolean;
  mergedTableNumber?: string;
  state: OperationalTableReportRow["state"];
  table: TablePlanTable;
};

type UnassignedTablePlanRow = {
  allocatedPax: number;
  booking: TablePlanBooking;
  zone: TablePlanZoneId;
};

const bookingMetadataPrefix = "__zingara_booking_meta__:";
const templateBookingReferenceColumn = 7;
const templateOriginalZoneColumn = 8;
const templateNotesColumn = 9;
const templateOriginalPriceColumn = 12;
const templateFirstFinancialColumn = 13;
const companyColumn = 5;
const bookerColumn = 6;
const contactColumn = 7;
const bookingReferenceColumn = 8;
const originalZoneColumn = 9;
const notesColumn = 10;
const paymentBreakdownColumn = 11;
const paymentSummaryColumn = 12;
const originalPriceColumn = 13;
const firstFinancialColumn = 14;
const lastFinancialColumn = 27;
const unclassifiedFullPaidColumn = 28;
const unclassifiedPrePaidColumn = 29;
const activeBookingStatuses = new Set([
  "checked_in",
  "confirmed",
  "new",
  "pending_payment",
]);
const supportedZoneOrder: TablePlanZoneId[] = [
  "private-booths",
  "middle-ring",
  "golden-circle",
  "royal-balcony",
];
const masterTemplatePermanentTables: Array<{
  codes: number[];
  zone: TablePlanZoneId;
}> = [
  {
    codes: [
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 20,
      21, 22, 23, 24,
    ],
    zone: "private-booths",
  },
  {
    codes: [
      200, 201, 202, 203, 204, 205, 206, 207, 208, 209, 210, 211, 300, 301,
      302, 303, 304, 305, 306, 307, 308, 309, 310,
    ],
    zone: "middle-ring",
  },
  {
    codes: [
      400, 401, 402, 403, 404, 405, 406, 500, 501, 502, 503, 504, 505, 506,
      600, 601, 602, 603, 604, 605, 606, 607, 608, 609,
    ],
    zone: "golden-circle",
  },
  { codes: [900, 901, 800, 801], zone: "royal-balcony" },
];
const masterTemplatePermanentTableOrder = new Map(
  masterTemplatePermanentTables
    .flatMap(({ codes }) => codes)
    .map((code, index) => [String(code), index]),
);

function resolveAuthoritativeTableNumberZone(
  tableCode: string,
): TablePlanZoneId | null {
  if (!/^\d+$/.test(tableCode.trim())) return null;

  const tableNumber = Number(tableCode.trim());

  if (
    (tableNumber >= 1 && tableNumber <= 12) ||
    (tableNumber >= 14 && tableNumber <= 24)
  ) {
    return "private-booths";
  }
  if (tableNumber >= 200 && tableNumber <= 399) return "middle-ring";
  if (tableNumber >= 400 && tableNumber <= 699) return "golden-circle";
  if (tableNumber >= 800 && tableNumber <= 999) return "royal-balcony";

  return null;
}
const tablePlanGroups: Array<{
  baseSlots: number;
  baseSubtotalRow: number;
  id: TablePlanGroupId;
  zone: TablePlanZoneId;
}> = [
  { baseSlots: 11, baseSubtotalRow: 15, id: "private-1-11", zone: "private-booths" },
  { baseSlots: 12, baseSubtotalRow: 28, id: "private-12-plus", zone: "private-booths" },
  { baseSlots: 14, baseSubtotalRow: 43, id: "middle-200", zone: "middle-ring" },
  { baseSlots: 14, baseSubtotalRow: 58, id: "middle-300", zone: "middle-ring" },
  { baseSlots: 6, baseSubtotalRow: 65, id: "golden-400", zone: "golden-circle" },
  { baseSlots: 6, baseSubtotalRow: 72, id: "golden-500", zone: "golden-circle" },
  { baseSlots: 11, baseSubtotalRow: 84, id: "golden-600", zone: "golden-circle" },
  { baseSlots: 4, baseSubtotalRow: 89, id: "balcony", zone: "royal-balcony" },
];
const dynamicMergeAddresses = [
  "A4:A14",
  "A16:A27",
  "A29:A42",
  "A44:A57",
  "A59:A64",
  "A66:A71",
  "A73:A83",
  "E100:G100",
];
const monetaryColumns = [14, 15, 16, 17, 18, 19, 20, 21, 24, 25, 26, 27];
const southAfricanCurrencyNumberFormat = tablePlanCurrencyNumberFormat;

const operationalColumnHeaders = [
  "COMPANY",
  "BOOKER",
  "CONTACT",
  "BOOKING REF",
  "ORIGINAL ZONE",
  "NOTES",
  "PAYMENT BREAKDOWN",
  "PAYMENT SUMMARY",
  "ORIGINAL PRICE",
] as const;
const complimentaryPaymentNote =
  "Complimentary, Dinner show comps, drinks and gratuity to be paid by client";

export function neutralizeSpreadsheetFormula(value: string) {
  return /^[=+\-@]/.test(value.trimStart()) ? `'${value}` : value;
}

function cloneStyle(cell: Cell) {
  return structuredClone(cell.style);
}

function swapWorksheetColumns(
  worksheet: Worksheet,
  leftColumnNumber: number,
  rightColumnNumber: number,
) {
  const leftColumn = worksheet.getColumn(leftColumnNumber);
  const rightColumn = worksheet.getColumn(rightColumnNumber);
  const leftColumnState = {
    hidden: leftColumn.hidden,
    outlineLevel: leftColumn.outlineLevel,
    style: structuredClone(leftColumn.style),
    width: leftColumn.width,
  };
  const rightColumnState = {
    hidden: rightColumn.hidden,
    outlineLevel: rightColumn.outlineLevel,
    style: structuredClone(rightColumn.style),
    width: rightColumn.width,
  };
  const rowStates: Array<{
    leftDataValidation: Cell["dataValidation"];
    leftNote: Cell["note"];
    leftStyle: Cell["style"];
    leftValue: Cell["value"];
    rightDataValidation: Cell["dataValidation"];
    rightNote: Cell["note"];
    rightStyle: Cell["style"];
    rightValue: Cell["value"];
    rowNumber: number;
  }> = [];

  worksheet.eachRow({ includeEmpty: true }, (row) => {
    const leftCell = row.getCell(leftColumnNumber);
    const rightCell = row.getCell(rightColumnNumber);

    rowStates.push({
      leftDataValidation: structuredClone(leftCell.dataValidation),
      leftNote: structuredClone(leftCell.note),
      leftStyle: cloneStyle(leftCell),
      leftValue: structuredClone(leftCell.value),
      rightDataValidation: structuredClone(rightCell.dataValidation),
      rightNote: structuredClone(rightCell.note),
      rightStyle: cloneStyle(rightCell),
      rightValue: structuredClone(rightCell.value),
      rowNumber: row.number,
    });
  });

  leftColumn.style = rightColumnState.style;
  leftColumn.width = rightColumnState.width;
  leftColumn.hidden = rightColumnState.hidden;
  leftColumn.outlineLevel = rightColumnState.outlineLevel;
  rightColumn.style = leftColumnState.style;
  rightColumn.width = leftColumnState.width;
  rightColumn.hidden = leftColumnState.hidden;
  rightColumn.outlineLevel = leftColumnState.outlineLevel;

  for (const state of rowStates) {
    const row = worksheet.getRow(state.rowNumber);
    const leftCell = row.getCell(leftColumnNumber);
    const rightCell = row.getCell(rightColumnNumber);

    leftCell.value = state.rightValue;
    leftCell.style = state.rightStyle;
    rightCell.value = state.leftValue;
    rightCell.style = state.leftStyle;
    if (state.leftNote !== undefined || state.rightNote !== undefined) {
      leftCell.note = state.rightNote;
      rightCell.note = state.leftNote;
    }
    if (
      state.leftDataValidation !== undefined ||
      state.rightDataValidation !== undefined
    ) {
      leftCell.dataValidation = state.rightDataValidation;
      rightCell.dataValidation = state.leftDataValidation;
    }
  }
}

function normalizeZone(section: string): TablePlanZoneId | null {
  const normalized = section
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");

  if (
    normalized === "private-booths" ||
    normalized === "royal-booths" ||
    normalized === "raised-booths"
  ) {
    return "private-booths";
  }

  if (normalized === "middle-ring") {
    return "middle-ring";
  }

  if (normalized === "golden-circle") {
    return "golden-circle";
  }

  if (normalized === "royal-balcony") {
    return "royal-balcony";
  }

  return null;
}

function resolveTablePlanExportZone(table: TablePlanTable) {
  const authoritativeNumberZone = resolveAuthoritativeTableNumberZone(
    table.table_code,
  );
  if (authoritativeNumberZone) return authoritativeNumberZone;

  return normalizeZone(table.section);
}

function clearIncorrectRedHighlight(worksheet: Worksheet) {
  const redFillPattern = /^(?:FF)?(?:FF0000|C00000|F4CCCC)$/i;

  for (let column = 4; column <= 11; column += 1) {
    const cell = worksheet.getRow(79).getCell(column);
    const fill = cell.fill;
    const foreground =
      fill.type === "pattern" && fill.fgColor && "argb" in fill.fgColor
        ? fill.fgColor.argb ?? ""
        : "";

    if (!redFillPattern.test(foreground)) continue;

    cell.style = {
      ...cloneStyle(cell),
      fill: { pattern: "none", type: "pattern" },
    };
  }
}

function parseBookingMetadataValue(value: unknown) {
  if (typeof value !== "string" || !value.startsWith(bookingMetadataPrefix)) {
    return null;
  }

  try {
    return JSON.parse(value.slice(bookingMetadataPrefix.length)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function parseOriginalZoneEntitlements(values: Record<string, unknown> | null) {
  if (!values) return null;
  const metadata = parseBookingMetadataValue(values.notes);
  const rawEntitlements = values.zone_entitlements ?? metadata?.zoneEntitlements;

  if (Array.isArray(rawEntitlements)) {
    const entitlements = rawEntitlements.flatMap((raw) => {
      if (!raw || typeof raw !== "object") return [];
      const item = raw as Record<string, unknown>;
      const zone = normalizeZone(String(item.zoneId ?? item.zone_id ?? ""));
      const pax = Number(item.pax);

      return zone && Number.isFinite(pax) && pax > 0
        ? [{ pax, zoneId: toReportingZone(zone)! }]
        : [];
    });

    if (entitlements.length) return entitlements;
  }

  const section = String(values.section ?? metadata?.zoneId ?? "");
  const zone = normalizeZone(section);
  const pax = Number(values.guest_count ?? metadata?.partySize);

  return zone
    ? [{ pax: Number.isFinite(pax) && pax > 0 ? pax : 0, zoneId: toReportingZone(zone)! }]
    : null;
}

function parseOriginalPrice(values: Record<string, unknown> | null) {
  const metadata = values ? parseBookingMetadataValue(values.notes) : null;
  if (!metadata) return null;
  const pricingProvenance = metadata.pricingProvenance;
  const provenanceRate =
    pricingProvenance && typeof pricingProvenance === "object"
      ? Number((pricingProvenance as Record<string, unknown>).agreedPricePerPerson)
      : Number.NaN;
  const metadataRate = Number(metadata.pricePerPerson);
  const rate = Number.isFinite(provenanceRate) ? provenanceRate : metadataRate;

  return Number.isFinite(rate) && rate >= 0 ? rate : null;
}

export function applyTablePlanOriginalEvidence(
  booking: TablePlanBooking,
  audits: TablePlanBookingAudit[],
): TablePlanBooking {
  const ordered = [...audits].sort((left, right) =>
    left.created_at.localeCompare(right.created_at),
  );
  const creation = ordered.find((audit) => audit.action === "booking.create");
  const preChange = ordered.find(
    (audit) => parseOriginalZoneEntitlements(audit.before_values) !== null,
  );
  const currentValues: Record<string, unknown> = {
    guest_count: booking.guest_count,
    notes: booking.notes,
    section: booking.section,
    zone_entitlements: booking.zone_entitlements,
  };
  const evidenceValues = creation?.after_values ?? preChange?.before_values ?? currentValues;
  const priceValues =
    [creation?.after_values, preChange?.before_values, currentValues].find(
      (values) => parseOriginalPrice(values ?? null) !== null,
    ) ?? null;

  return {
    ...booking,
    original_price_per_person: parseOriginalPrice(priceValues),
    original_zone_entitlements: parseOriginalZoneEntitlements(evidenceValues),
  };
}

function formatZoneName(zoneId: SeatingZoneId) {
  if (zoneId === "golden-circle") return "Golden Circle";
  if (zoneId === "middle-ring") return "Middle Ring";
  if (zoneId === "royal-booths") return "Private Booths";
  return "Royal Balcony";
}

function formatOriginalZones(booking: TablePlanBooking) {
  const entitlements = booking.original_zone_entitlements?.length
    ? booking.original_zone_entitlements
    : parseOriginalZoneEntitlements({
        guest_count: booking.guest_count,
        section: booking.section,
        zone_entitlements: booking.zone_entitlements,
      });
  if (!entitlements?.length) return null;
  if (entitlements.length === 1) return formatZoneName(entitlements[0].zoneId);

  return entitlements
    .map((entitlement) => `${formatZoneName(entitlement.zoneId)}: ${entitlement.pax}`)
    .join("; ");
}

function toReportingZone(section: string): SeatingZoneId | null {
  const zone = normalizeZone(section);

  return zone === "private-booths" ? "royal-booths" : zone;
}

function toReportingBookingStatus(status: string): BookingStatus {
  const normalized = status.trim().toLowerCase().replaceAll("_", "-");

  return [
    "new",
    "confirmed",
    "pending",
    "pending-payment",
    "cancelled",
    "checked-in",
    "completed",
    "refunded",
    "no-show",
    "waitlisted",
  ].includes(normalized)
    ? (normalized as BookingStatus)
    : "pending";
}

function toReportingTableStatus(status: string): TableStatus {
  return status === "disabled"
    ? "disabled"
    : status === "booked"
      ? "booked"
      : "available";
}

function compareTableCodes(left: TablePlanTable, right: TablePlanTable) {
  const parse = (value: string) => {
    const match = value.trim().match(/^([^\d]*)(\d+)(.*)$/);

    return match
      ? {
          number: Number(match[2]),
          prefix: match[1].toLowerCase(),
          suffix: match[3].toLowerCase(),
        }
      : { number: Number.MAX_SAFE_INTEGER, prefix: value.toLowerCase(), suffix: "" };
  };
  const leftParts = parse(left.table_code);
  const rightParts = parse(right.table_code);

  return (
    leftParts.prefix.localeCompare(rightParts.prefix) ||
    leftParts.number - rightParts.number ||
    leftParts.suffix.localeCompare(rightParts.suffix) ||
    left.id.localeCompare(right.id)
  );
}

function compareTablePlanExportRows(
  left: TablePlanOperationalRow,
  right: TablePlanOperationalRow,
) {
  const leftOrder = masterTemplatePermanentTableOrder.get(
    left.table.table_code.trim(),
  );
  const rightOrder = masterTemplatePermanentTableOrder.get(
    right.table.table_code.trim(),
  );

  if (leftOrder !== undefined || rightOrder !== undefined) {
    return (
      (leftOrder ?? Number.MAX_SAFE_INTEGER) -
      (rightOrder ?? Number.MAX_SAFE_INTEGER)
    );
  }

  return compareTableCodes(left.table, right.table);
}

function getTablePlanGroupId(
  zone: TablePlanZoneId,
  tableCode: string,
): TablePlanGroupId {
  const numericTable = Number(tableCode.trim().match(/\d+/)?.[0]);

  if (zone === "private-booths") {
    return Number.isFinite(numericTable) && numericTable <= 11
      ? "private-1-11"
      : "private-12-plus";
  }

  if (zone === "middle-ring") {
    return Number.isFinite(numericTable) && numericTable < 300
      ? "middle-200"
      : "middle-300";
  }

  if (zone === "golden-circle") {
    if (Number.isFinite(numericTable) && numericTable < 500) return "golden-400";
    if (Number.isFinite(numericTable) && numericTable < 600) return "golden-500";
    return "golden-600";
  }

  return "balcony";
}

function buildExportOperationalRows(
  activeBookings: TablePlanBooking[],
  tables: TablePlanTable[],
) {
  const operationalTables = tables.filter(
    (table) => !isLegacyPlaceholderTable(table),
  );
  const sourceTablesById = new Map(
    operationalTables.map((table) => [table.id, table]),
  );
  const sourceBookingsById = new Map(
    activeBookings.map((booking) => [booking.id, booking]),
  );
  const claimsByBookingId = new Map<string, TablePlanTable[]>();

  for (const table of operationalTables) {
    if (!table.booking_id) continue;
    claimsByBookingId.set(table.booking_id, [
      ...(claimsByBookingId.get(table.booking_id) ?? []),
      table,
    ]);
  }

  const unallocatedFullShowBuyouts = activeBookings.filter(
    (booking) =>
      booking.section.trim().toLowerCase() === "full show buyout" &&
      !booking.zone_entitlements?.length &&
      !(claimsByBookingId.get(booking.id)?.length ?? 0),
  );
  const exclusiveBuyout =
    unallocatedFullShowBuyouts.length === 1
      ? unallocatedFullShowBuyouts[0]
      : undefined;

  const reportingTables: DemoTable[] = operationalTables.map((table) => ({
    availabilityScope:
      table.availability_scope === "public" ? "public" : "operational",
    capacityConfigured: table.capacity_configured,
    guestNotes: table.override_notes ?? "",
    id: table.id,
    mergedFrom: table.merged_from ?? undefined,
    mergedInto: table.merged_parent_id ?? undefined,
    physicalTable: table.is_physical,
    seatCapacity: Math.max(Number(table.capacity) || 0, 0),
    status: toReportingTableStatus(table.status),
    tableNumber: table.table_code,
    zoneId: toReportingZone(table.section) ?? "middle-ring",
  }));
  const reportingBookings: DemoBooking[] = activeBookings.map((booking) => {
    const zoneId = toReportingZone(booking.section) ?? "middle-ring";
    const claims = (claimsByBookingId.get(booking.id) ?? []).sort(
      compareTableCodes,
    );

    return {
      archivedAt: booking.archived_at ?? undefined,
      bookingDate: "",
      communicationHistory: [],
      capacityZoneExcluded:
        booking.section.trim().toLowerCase() === "full show buyout" &&
        !booking.zone_entitlements?.length,
      createdAt: "",
      customer: { email: "", name: "", phone: "" },
      partySize: Math.max(Number(booking.guest_count) || 0, 0),
      pricePerPerson: 0,
      reference: booking.booking_reference,
      reservationTableClaims: claims.map((table, index) => ({
        capacity: Math.max(Number(table.capacity) || 0, 0),
        primary: table.id === booking.table_id || (index === 0 && !booking.table_id),
        section: toReportingZone(table.section) ?? zoneId,
        tableCode: table.table_code,
        tableId: table.id,
      })),
      status: toReportingBookingStatus(booking.booking_status),
      supabaseBookingId: booking.id,
      tableId: claims.length ? claims[0].id : "requires-floor-assignment",
      tableNumber: claims.map((table) => table.table_code).join(" + "),
      ticketCode: booking.booking_reference,
      totalPrice: Math.max(Number(booking.total_amount) || 0, 0),
      zoneEntitlements: booking.zone_entitlements?.map((entitlement) => ({
        pax: Math.max(Number(entitlement.pax) || 0, 0),
        zoneId: entitlement.zoneId,
      })),
      zoneId,
      zoneTitle: normalizeZone(booking.section) ?? booking.section,
    };
  });

  return buildOperationalTableReportRows(reportingBookings, reportingTables)
    .map((row): TablePlanOperationalRow | null => {
      const table = sourceTablesById.get(row.table.id);
      if (!table) return null;

      const booking = row.booking?.supabaseBookingId
        ? sourceBookingsById.get(row.booking.supabaseBookingId)
        : row.state === "available"
          ? exclusiveBuyout
          : undefined;

      return {
        allocatedPax: row.allocatedPax,
        booking,
        buyoutCoverage: Boolean(
          exclusiveBuyout && !row.booking && booking === exclusiveBuyout,
        ),
        capacity: row.capacity,
        capacityConfigured: row.capacityConfigured,
        mergedTableNumber: row.parentTableNumber,
        state: row.state,
        table,
      };
    })
    .filter((row): row is TablePlanOperationalRow => Boolean(row));
}

function buildUnassignedRows(
  activeBookings: TablePlanBooking[],
  operationalRows: TablePlanOperationalRow[],
  legacyBookingIds: Set<string>,
) {
  const assignedPaxByBookingAndZone = new Map<string, number>();

  for (const row of operationalRows) {
    if (!row.booking) continue;
    const zone = normalizeZone(row.table.section);
    if (!zone) continue;
    const key = `${row.booking.id}:${zone}`;
    assignedPaxByBookingAndZone.set(
      key,
      (assignedPaxByBookingAndZone.get(key) ?? 0) + row.allocatedPax,
    );
  }

  return activeBookings.flatMap((booking): UnassignedTablePlanRow[] => {
    if (legacyBookingIds.has(booking.id)) return [];
    const entitlements = booking.zone_entitlements?.length
      ? booking.zone_entitlements
          .map((entitlement) => ({
            pax: Math.max(Number(entitlement.pax) || 0, 0),
            zone: normalizeZone(entitlement.zoneId),
          }))
          .filter(
            (entitlement): entitlement is { pax: number; zone: TablePlanZoneId } =>
              Boolean(entitlement.zone),
          )
      : [{
          pax: Math.max(Number(booking.guest_count) || 0, 0),
          zone: normalizeZone(booking.section),
        }].filter(
          (entitlement): entitlement is { pax: number; zone: TablePlanZoneId } =>
            Boolean(entitlement.zone),
        );

    return entitlements.flatMap(({ pax, zone }) => {
      const assigned = assignedPaxByBookingAndZone.get(`${booking.id}:${zone}`) ?? 0;
      const remaining = Math.max(pax - assigned, 0);

      return remaining ? [{ allocatedPax: remaining, booking, zone }] : [];
    });
  });
}

function isHumanReadableName(value: string) {
  return Boolean(value && /[A-Za-z]/.test(value) && !/@/.test(value));
}

function getCustomerName(customer: TablePlanCustomer | undefined) {
  if (!customer) {
    return "Guest not recorded";
  }

  const parts = deriveCustomerNameParts({
    firstName: customer.first_name,
    lastName: customer.surname,
  });

  const currentName = getCustomerDisplayName({
    firstName: parts.firstName,
    lastName: parts.lastName,
  });

  if (isHumanReadableName(currentName)) {
    return currentName;
  }

  const historicalName = getCustomerDisplayName({
    firstName: customer.historical_first_name,
    lastName: customer.historical_surname || customer.surname,
  });

  if (isHumanReadableName(historicalName)) {
    return historicalName;
  }

  const surname = customer.surname?.trim() ?? "";

  if (isHumanReadableName(surname)) {
    return surname;
  }

  return "Guest not recorded";
}

function getBookingNotes(booking: TablePlanBooking) {
  if (!booking.notes?.startsWith(bookingMetadataPrefix)) {
    return sanitizeOperationalReportNotes(booking.notes);
  }

  try {
    const metadata = JSON.parse(
      booking.notes.slice(bookingMetadataPrefix.length),
    ) as {
      bookingNotes?: string;
      guestNotes?: string;
      internalNotes?: string;
      operationalNotes?: string;
    };

    return [
      metadata.bookingNotes,
      metadata.guestNotes,
      metadata.internalNotes,
      metadata.operationalNotes,
      readCorporateBuyoutAgreement(booking.notes, Number(booking.total_amount))
        ? "Meal quantities are workbook requirements only; supplier orders are not created or confirmed by financial reconciliation."
        : "",
      (() => {
        const agreement = readCorporateBuyoutAgreement(booking.notes, Number(booking.total_amount));
        return agreement?.requirements.allocationUnconfirmed
          ? `Workbook meal quantity ${agreement.requirements.sourceQuantity}; Strictly Halaal/Kosher allocation unconfirmed. V/W intentionally blank, not zero requirements.`
          : "";
      })(),
    ]
      .map(sanitizeOperationalReportNotes)
      .filter(Boolean)
      .join(" | ");
  } catch {
    return "";
  }
}

function getBookingPaymentMetadata(booking: TablePlanBooking): {
  dietaryQuantities: ReturnType<typeof getRestrictedDietaryQuantities>;
  complimentaryCategory: "standard" | "media" | "tradex" | null;
  guestAllocations: BookingGuestAllocation[];
  depositPercentage: number | null;
  depositPerPerson?: number;
  gratuityPolicy: DemoBooking["gratuityPolicy"] | null;
  paymentOption: string | null;
  valueAllocation: TablePlanValueAllocation | null;
  operationalProjection?: ReturnType<typeof getOperationalFinancialProjection>;
} {
  if (!booking.notes?.startsWith(bookingMetadataPrefix)) {
    return { complimentaryCategory: null, depositPercentage: null, dietaryQuantities: getRestrictedDietaryQuantities([]), gratuityPolicy: null, guestAllocations: [], paymentOption: null, valueAllocation: null };
  }

  try {
    const metadata = JSON.parse(
      booking.notes.slice(bookingMetadataPrefix.length),
    ) as {
      depositPercentage?: number;
      pricingProvenance?: { depositPerPerson?: number };
      complimentaryCategory?: string;
      addons?: DemoBooking["addons"];
      paymentOption?: string;
      gratuityPolicy?: DemoBooking["gratuityPolicy"];
      guestAllocations?: BookingGuestAllocation[];
      valueAllocation?: TablePlanValueAllocation;
      operationalFinancialAgreement?: DemoBooking["operationalFinancialAgreement"];
    };

    const allocation = metadata.valueAllocation;
    const valueAllocation =
      allocation &&
      Number.isFinite(Number(allocation.ticketAmount)) &&
      Number.isFinite(Number(allocation.barTabAmount))
        ? {
            policyApplied: allocation.policyApplied === true,
            ticketPaidAmount: allocation.ticketPaidAmount,
            ticketGratuityPaidAmount: allocation.ticketGratuityPaidAmount,
            barGratuityAmount: allocation.barGratuityAmount,
            barTabAmount: Number(allocation.barTabAmount),
            paymentMethod: ["card", "eft", "unknown"].includes(allocation.paymentMethod)
              ? allocation.paymentMethod : "unknown",
            ticketAmount: Number(allocation.ticketAmount),
            ticketGratuityAmount: Number(allocation.ticketGratuityAmount) || 0,
          }
        : null;

    return {
      complimentaryCategory:
        metadata.complimentaryCategory === "standard" ||
        metadata.complimentaryCategory === "media" ||
        metadata.complimentaryCategory === "tradex"
          ? metadata.complimentaryCategory
          : null,
      depositPercentage: Number.isFinite(Number(metadata.depositPercentage))
        ? Number(metadata.depositPercentage)
        : null,
      depositPerPerson: metadata.paymentOption === "deposit" && metadata.pricingProvenance?.depositPerPerson != null && Number.isFinite(Number(metadata.pricingProvenance.depositPerPerson))
        ? Number(metadata.pricingProvenance.depositPerPerson) : undefined,
      dietaryQuantities: (() => {
        const ordered = getRestrictedDietaryQuantities(metadata.addons);
        const agreement = readCorporateBuyoutAgreement(booking.notes, Number(booking.total_amount));
        return agreement ? {
          "dietary-strictly-halaal": Math.max(ordered["dietary-strictly-halaal"], agreement.requirements.strictlyHalaal),
          "dietary-kosher": Math.max(ordered["dietary-kosher"], agreement.requirements.kosher),
        } : ordered;
      })(),
      gratuityPolicy:
        metadata.gratuityPolicy === "online-collected" ||
        metadata.gratuityPolicy === "pay-at-venue"
          ? metadata.gratuityPolicy
          : null,
      guestAllocations: Array.isArray(metadata.guestAllocations)
        ? metadata.guestAllocations.filter((allocation) =>
            Boolean(
              allocation &&
                typeof allocation === "object" &&
                Number.isInteger(Number(allocation.paidPax)) &&
                Number(allocation.paidPax) >= 0 &&
                Number.isInteger(Number(allocation.complimentaryPax)) &&
                Number(allocation.complimentaryPax) >= 0,
            ),
          )
        : [],
      paymentOption: metadata.paymentOption?.trim().toLowerCase() || null,
      valueAllocation,
      operationalProjection: getOperationalFinancialProjection(metadata as Parameters<typeof getOperationalFinancialProjection>[0], Number(booking.total_amount)),
    };
  } catch {
    return { complimentaryCategory: null, depositPercentage: null, dietaryQuantities: getRestrictedDietaryQuantities([]), gratuityPolicy: null, guestAllocations: [], paymentOption: null, valueAllocation: null };
  }
}

function getOperationalNotes(
  booking: TablePlanBooking,
  customer: TablePlanCustomer | undefined,
) {
  const guestAllocationSummary = formatGuestAllocationSummary(
    getBookingPaymentMetadata(booking).guestAllocations,
  );
  const metadataDietarySummary = booking.notes?.startsWith(bookingMetadataPrefix)
    ? (() => {
        try {
          const metadata = JSON.parse(
            booking.notes.slice(bookingMetadataPrefix.length),
          ) as { addons?: DemoBooking["addons"] };
          return getDietaryAddonSummary(metadata.addons);
        } catch {
          return "";
        }
      })()
    : "";
  const combinedNotes = [
    guestAllocationSummary
      ? `Guest allocation: ${guestAllocationSummary}`
      : "",
    booking.dietary_requirements,
    metadataDietarySummary &&
    !booking.dietary_requirements?.includes(metadataDietarySummary)
      ? metadataDietarySummary
      : "",
    customer?.dietary_requirements,
    getBookingNotes(booking),
    ...(booking.supplemental_operational_notes ?? []),
    sanitizeOperationalReportNotes(customer?.relationship_notes),
  ]
    .map((value) => value?.trim() ?? "")
    .filter(Boolean)
    .join("\n");

  return sanitizeOperationalReportNotes(combinedNotes);
}

function isLegacyPlaceholderTable(table: TablePlanTable) {
  const zone = normalizeZone(table.section);
  const isOperationalTemporaryTable =
    table.is_physical !== true &&
    table.is_override === true &&
    table.availability_scope === "operational" &&
    !table.merged_parent_id &&
    !(table.merged_from?.length ?? 0);

  return Boolean(
    table.is_physical !== true &&
      !isOperationalTemporaryTable &&
      zone &&
      isLegacyPlaceholderTableCode(
        zone === "private-booths" ? "royal-booths" : zone,
        table.table_code,
      ),
  );
}

function restorePaymentColumnHeaders(worksheet: Worksheet) {
  worksheet.eachRow((row) => {
    if (
      String(row.getCell(firstFinancialColumn).value ?? "").trim() !==
      "FULL-PYT-CC"
    ) {
      return;
    }

    operationalColumnHeaders.forEach((header, index) => {
      row.getCell(5 + index).value = header;
    });
    tablePlanFinancialColumnHeaders.forEach((header, index) => {
      row.getCell(firstFinancialColumn + index).value = header;
    });
    row.getCell(unclassifiedFullPaidColumn).value = "UNCLASSIFIED FULL PAID";
    row.getCell(unclassifiedPrePaidColumn).value = "UNCLASSIFIED PREPAID";
  });
}

function insertApprovedOperationalColumns(worksheet: Worksheet) {
  worksheet.spliceColumns(templateBookingReferenceColumn, 0, [], []);

  worksheet.eachRow({ includeEmpty: true }, (row) => {
    for (const column of [templateBookingReferenceColumn, 8]) {
      row.getCell(column).style = cloneStyle(row.getCell(9));
      row.getCell(column).value = null;
    }
  });

  worksheet.getColumn(templateBookingReferenceColumn).width = 15.28;
  worksheet.getColumn(8).width = 38.86;
}

function insertPaymentSummaryColumn(worksheet: Worksheet) {
  worksheet.spliceColumns(10, 0, []);

  worksheet.eachRow({ includeEmpty: true }, (row) => {
    row.getCell(10).style = cloneStyle(
      row.getCell(11),
    );
    row.getCell(10).value = null;
  });

  worksheet.getColumn(10).width = 48;
}

function insertOriginalEvidenceColumns(worksheet: Worksheet) {
  worksheet.spliceColumns(templateOriginalZoneColumn, 0, []);
  worksheet.eachRow({ includeEmpty: true }, (row) => {
    row.getCell(templateOriginalZoneColumn).style = cloneStyle(row.getCell(templateNotesColumn));
    row.getCell(templateOriginalZoneColumn).value = null;
  });
  worksheet.getColumn(templateOriginalZoneColumn).width = 24;

  worksheet.spliceColumns(templateOriginalPriceColumn, 0, []);
  worksheet.eachRow({ includeEmpty: true }, (row) => {
    row.getCell(templateOriginalPriceColumn).style = cloneStyle(
      row.getCell(templateFirstFinancialColumn),
    );
    row.getCell(templateOriginalPriceColumn).value = null;
  });
  worksheet.getColumn(templateOriginalPriceColumn).width = 18;
}

function insertCompanyColumn(worksheet: Worksheet) {
  worksheet.spliceColumns(companyColumn, 0, []);
  worksheet.eachRow({ includeEmpty: true }, (row) => {
    row.getCell(companyColumn).style = cloneStyle(row.getCell(bookerColumn));
    row.getCell(companyColumn).value = null;
  });
  worksheet.getColumn(companyColumn).width = 30;
}

function insertTradexColumn(worksheet: Worksheet) {
  const tradexColumn = 20;
  worksheet.spliceColumns(tradexColumn, 0, []);
  worksheet.eachRow({ includeEmpty: true }, (row) => {
    row.getCell(tradexColumn).style = cloneStyle(row.getCell(tradexColumn - 1));
    row.getCell(tradexColumn).value = null;
  });
  worksheet.getColumn(tradexColumn - 1).width = 12;
  worksheet.getColumn(tradexColumn).width = 12;
}

function insertTradexChecklistRow(worksheet: Worksheet, rowOffset: number) {
  const rowNumber = 123 + rowOffset;
  const sourceRow = worksheet.getRow(rowNumber);
  const insertedRow = worksheet.insertRow(rowNumber, [], "n");
  insertedRow.height = sourceRow.height;
  for (let column = 1; column <= lastFinancialColumn; column += 1) {
    insertedRow.getCell(column).style = cloneStyle(sourceRow.getCell(column));
  }
}

function resolveTablePlanPaymentType(
  booking: TablePlanBooking,
  legacyPaymentEvidence: TablePlanLegacyPaymentEvidence | undefined,
) {
  const paymentStatus = booking.payment_status.trim().toLowerCase();
  const amountPaid = Math.max(Number(booking.amount_paid) || 0, 0);
  const outstanding = Math.max(Number(booking.balance_outstanding) || 0, 0);
  const legacyPaid = legacyPaymentEvidence
    ? [
        legacyPaymentEvidence.full_card_amount,
        legacyPaymentEvidence.pre_paid_card_amount,
        legacyPaymentEvidence.pre_paid_eft_amount,
        legacyPaymentEvidence.full_eft_amount,
      ].reduce((total, amount) => total + Math.max(Number(amount) || 0, 0), 0)
    : 0;
  const legacyTicketAmount = Math.max(
    Number(legacyPaymentEvidence?.source_ticket_amount) || 0,
    0,
  );

  const category = getBookingPaymentMetadata(booking).complimentaryCategory;
  const guestAllocations = getBookingPaymentMetadata(booking).guestAllocations;
  const allocationTotals = guestAllocations.reduce(
    (totals, allocation) => ({
      complimentary:
        totals.complimentary + Math.max(Number(allocation.complimentaryPax) || 0, 0),
      paid: totals.paid + Math.max(Number(allocation.paidPax) || 0, 0),
    }),
    { complimentary: 0, paid: 0 },
  );
  const isComplimentary =
    category !== null ||
    (legacyPaymentEvidence
      ? legacyPaymentEvidence.complimentary
      : paymentStatus === "comp_vip");

  if (isComplimentary) {
    return complimentaryPaymentNote;
  }
  if (allocationTotals.complimentary > 0 && allocationTotals.paid > 0) {
    return "Mixed Paid / COMP";
  }
  if (
    paymentStatus === "fully_paid" ||
    (amountPaid > 0 && outstanding <= 0) ||
    (legacyPaid > 0 && legacyTicketAmount > 0 && legacyPaid >= legacyTicketAmount)
  ) {
    return booking.guest_count >= 6
      ? "Full Payment for Show & Meal + Gratuity"
      : "Full Payment for Show & Meal";
  }
  if (
    paymentStatus === "deposit_paid" ||
    amountPaid > 0 ||
    legacyPaid > 0
  ) {
    return "Deposit";
  }

  return "Unpaid";
}

function formatOperationalPaymentBreakdown(
  paymentSummary: ReturnType<typeof resolveTablePlanPaymentSummary>,
  booking: TablePlanBooking,
  operationalNotes: string,
) {
  const findAmount = (label: string) => {
    const match = operationalNotes.match(
      new RegExp(`R\\s*([\\d,]+(?:\\.\\d{1,2})?)\\s*\\(\\s*${label}\\s*\\)`, "i"),
    );
    const amount = Number(match?.[1]?.replace(/,/g, ""));
    return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : null;
  };
  const ticketAndShow = findAmount("ticket\\s*(?:&|and)\\s*show");
  const vat = findAmount("vat");
  const gratuity = findAmount("gratuity");
  const totalAmount = Math.max(Number(booking.total_amount) || 0, 0);
  const subtotalAmount = Math.max(Number(booking.subtotal_amount) || 0, 0);
  const serviceFee = Math.max(Number(booking.service_fee) || 0, 0);
  const reconciles =
    booking.booking_origin === "corporate" &&
    booking.section.trim().toLowerCase() === "full show buyout" &&
    ticketAndShow !== null &&
    vat !== null &&
    gratuity !== null &&
    subtotalAmount > 0 &&
    Math.abs(ticketAndShow + vat - subtotalAmount) < 0.01 &&
    Math.abs(ticketAndShow + vat + gratuity - totalAmount) < 0.01 &&
    Math.abs(gratuity - serviceFee) < 0.01;

  if (reconciles) {
    const money = (value: number) =>
      `R${value.toLocaleString("en-US", {
        maximumFractionDigits: 2,
        minimumFractionDigits: 2,
      })}`;

    return [
      `Ticket & Show ${money(ticketAndShow)} · VAT ${money(vat)}`,
      `Gratuity ${money(gratuity)}`,
      `Total Paid ${money(paymentSummary.amountPaid)} · Outstanding ${money(paymentSummary.outstanding)}`,
    ].join("\n");
  }

  return formatTablePlanPaymentSummary(paymentSummary);
}

function setMoneyValue(cell: Cell, value: number) {
  cell.value = Math.max(Number(value) || 0, 0);
  cell.numFmt = southAfricanCurrencyNumberFormat;
}

function getLegacyRestrictedDietaryQuantities(notes: string) {
  const getQuantity = (pattern: RegExp) => {
    const quantity = Number(notes.match(pattern)?.[1]);
    return Number.isInteger(quantity) && quantity > 0 ? quantity : 0;
  };

  return {
    kosher: getQuantity(/\b(\d+)\s+kosher\b/i),
    strictlyHalaal: getQuantity(
      /\b(\d+)\s+(?:strictly|strcitly)\s+halaal\b/i,
    ),
  };
}

function populateBookingDataRow(
  row: Row,
  booking: TablePlanBooking,
  companyName: string,
  customer: TablePlanCustomer | undefined,
  payments: TablePlanPayment[],
  legacyPaymentEvidence: TablePlanLegacyPaymentEvidence | undefined,
  operationalNotes: string,
  configuredUnitPrice: number,
  allocatedPax: number,
  includeBookingDetails: boolean,
  repeatCompanyName = false,
) {
  const totalAmount = Math.max(Number(booking.total_amount) || 0, 0);
  const confirmedPaidAmount = Math.max(Number(booking.amount_paid) || 0, 0);
  const paymentMetadata = getBookingPaymentMetadata(booking);
  const paymentSummary = resolveTablePlanPaymentSummary({
    bookingOrigin: booking.booking_origin,
    bookingStatus: booking.booking_status,
    paymentStatus: booking.payment_status,
    amountPaid: booking.amount_paid,
    balanceOutstanding: booking.balance_outstanding,
    depositPercentage: paymentMetadata.depositPercentage,
    depositPerPerson: paymentMetadata.depositPerPerson,
    guestCount: booking.guest_count,
    totalAmount: booking.total_amount,
  });
  const financials = calculateTablePlanFinancialBreakdown(
    {
      bookingOrigin: booking.booking_origin,
      complimentaryCategory: paymentMetadata.complimentaryCategory,
      complimentaryGuestCounts: getComplimentaryGuestCounts(
        paymentMetadata.guestAllocations,
      ),
      confirmedPaidAmount,
      configuredUnitPrice,
      guestCount: booking.guest_count,
      paymentOption: paymentMetadata.paymentOption,
      paymentStatus: booking.payment_status,
      totalAmount,
      valueAllocation: paymentMetadata.valueAllocation,
      operationalProjection: paymentMetadata.operationalProjection,
    },
    payments,
    legacyPaymentEvidence,
  );
  const legacyDietaryQuantities = getLegacyRestrictedDietaryQuantities(
    operationalNotes,
  );
  const paymentType = resolveTablePlanPaymentType(
    booking,
    legacyPaymentEvidence,
  );

  row.getCell(4).value = Math.max(Number(allocatedPax) || 0, 0);
  row.getCell(companyColumn).value =
    (includeBookingDetails || repeatCompanyName) && companyName
      ? neutralizeSpreadsheetFormula(companyName)
      : null;
  const attendingGuestName = getAttendingGuestNameFromNotes(booking.notes);
  const bookerName = getCustomerName(customer);
  row.getCell(bookerColumn).value = neutralizeSpreadsheetFormula(attendingGuestName
    ? `${attendingGuestName} (Booked by ${bookerName})` : bookerName);
  row.getCell(contactColumn).value = includeBookingDetails && customer?.mobile?.trim()
    ? neutralizeSpreadsheetFormula(customer.mobile.trim())
    : null;
  row.getCell(bookingReferenceColumn).value = includeBookingDetails
    ? neutralizeSpreadsheetFormula(booking.booking_reference)
    : null;
  row.getCell(originalZoneColumn).value = includeBookingDetails
    ? neutralizeSpreadsheetFormula(formatOriginalZones(booking) ?? "") || null
    : null;
  row.getCell(notesColumn).value = includeBookingDetails
    ? operationalNotes
      ? neutralizeSpreadsheetFormula(operationalNotes)
      : null
    : null;
  row.getCell(paymentSummaryColumn).value = includeBookingDetails
    ? [
        paymentType,
        paymentType !== complimentaryPaymentNote &&
        paymentMetadata.complimentaryCategory === null
          ? readReductionAllocation(booking.notes) ? `Remaining allocated gratuity: R${(paymentMetadata.valueAllocation?.ticketGratuityAmount ?? 0).toFixed(2)}` : resolveGratuityStatus({
              amountPaid: booking.amount_paid,
              bookingStatus: booking.booking_status,
              gratuityPolicy: paymentMetadata.gratuityPolicy,
              legacyCollectedAmount:
                legacyPaymentEvidence?.ticket_gratuity_amount,
              paymentStatus: booking.payment_status,
              serviceFeeAmount: booking.service_fee,
              totalAmount: booking.total_amount,
            }).label
          : null,
      ]
        .filter(Boolean)
        .join("\n")
    : null;
  if (!includeBookingDetails) return;
  row.getCell(paymentBreakdownColumn).value = neutralizeSpreadsheetFormula(
    [formatOperationalPaymentBreakdown(paymentSummary, booking, operationalNotes), reductionAllocationSummary(booking.notes)].filter(Boolean).join("\n"),
  );
  if (String(row.getCell(paymentBreakdownColumn).value ?? "").includes("\n")) {
    row.getCell(paymentBreakdownColumn).alignment = {
      ...row.getCell(paymentBreakdownColumn).alignment,
      vertical: "middle",
      wrapText: true,
    };
    row.height = Math.max(row.height ?? 0, 45);
  }
  if (booking.original_price_per_person == null) {
    row.getCell(originalPriceColumn).value = null;
  } else {
    setMoneyValue(row.getCell(originalPriceColumn), booking.original_price_per_person);
  }
  setMoneyValue(row.getCell(14), financials.fullCard);
  setMoneyValue(row.getCell(15), financials.prePaidCard);
  setMoneyValue(row.getCell(16), financials.prePaidEft);
  setMoneyValue(row.getCell(17), financials.fullEft);
  setMoneyValue(row.getCell(18), financials.toPay);
  setMoneyValue(row.getCell(19), financials.mediaAmount);
  setMoneyValue(row.getCell(20), financials.tradexAmount);
  setMoneyValue(row.getCell(21), financials.complimentaryAmount);
  const unconfirmedMealAllocation = readCorporateBuyoutAgreement(booking.notes, Number(booking.total_amount))?.requirements.allocationUnconfirmed;
  row.getCell(22).value = unconfirmedMealAllocation ? null :
    paymentMetadata.dietaryQuantities["dietary-strictly-halaal"] ||
    legacyDietaryQuantities.strictlyHalaal;
  row.getCell(22).numFmt = "0";
  row.getCell(23).value = unconfirmedMealAllocation ? null :
    paymentMetadata.dietaryQuantities["dietary-kosher"] ||
    legacyDietaryQuantities.kosher;
  row.getCell(23).numFmt = "0";
  const collectedTicketGratuity =
    paymentMetadata.valueAllocation ? financials.ticketGratuityAmount : financials.ticketGratuityAmount > 0
      ? financials.ticketGratuityAmount
      : booking.booking_origin === "corporate" &&
          booking.payment_status === "fully_paid"
        ? Math.min(
            Math.max(Number(booking.service_fee) || 0, 0),
            confirmedPaidAmount,
          )
        : 0;
  setMoneyValue(row.getCell(24), collectedTicketGratuity);
  setMoneyValue(row.getCell(25), financials.barTabPaidAmount);
  setMoneyValue(row.getCell(26), financials.barGratuityAmount);
  setMoneyValue(
    row.getCell(unclassifiedFullPaidColumn),
    financials.methodUnknownFullPaid,
  );
  setMoneyValue(
    row.getCell(unclassifiedPrePaidColumn),
    financials.methodUnknownPrePaid,
  );
}

function clearSecondaryBookingFinancials(row: Row) {
  for (
    let column = paymentBreakdownColumn;
    column <= unclassifiedPrePaidColumn;
    column += 1
  ) {
    row.getCell(column).value = null;
  }
}

function copyTableRowStyle(worksheet: Worksheet, sourceRow: Row, targetRow: Row) {
  targetRow.height = sourceRow.height;
  targetRow.hidden = sourceRow.hidden;

  for (let column = 1; column <= lastFinancialColumn; column += 1) {
    targetRow.getCell(column).style = cloneStyle(sourceRow.getCell(column));
  }

  targetRow.getCell(lastFinancialColumn).value = {
    formula: `SUM(X${targetRow.number}+Z${targetRow.number})`,
    result: 0,
  };
  for (const column of [unclassifiedFullPaidColumn, unclassifiedPrePaidColumn]) {
    targetRow.getCell(column).style = cloneStyle(
      sourceRow.getCell(firstFinancialColumn),
    );
    targetRow.getCell(column).value = null;
  }
}

function insertTableRows(
  worksheet: Worksheet,
  extraRows: Record<TablePlanGroupId, number>,
) {
  for (const group of [...tablePlanGroups].reverse()) {
    const count = extraRows[group.id];
    const insertAt = group.baseSubtotalRow;

    for (let index = 0; index < count; index += 1) {
      const sourceRow = worksheet.getRow(insertAt - 1);
      const insertedRow = worksheet.insertRow(insertAt, [], "n");

      copyTableRowStyle(worksheet, sourceRow, insertedRow);
    }
  }
}

function createTablePlanLayouts(extraRows: Record<TablePlanGroupId, number>) {
  const groups = {} as Record<TablePlanGroupId, TablePlanGroupLayout>;
  let nextRow = 4;

  for (const group of tablePlanGroups) {
    const start = nextRow;
    const end = start + group.baseSlots + extraRows[group.id] - 1;
    const row = end + 1;
    groups[group.id] = {
      dataRows: range(start, end),
      subtotalRow: { end, row, start },
    };
    nextRow = row + 1;
  }

  const zones = Object.fromEntries(
    supportedZoneOrder.map((zone) => {
      const zoneGroups = tablePlanGroups
        .filter((group) => group.zone === zone)
        .map((group) => groups[group.id]);
      const dataRows = zoneGroups.flatMap((group) => group.dataRows);

      return [
        zone,
        {
          dataRows,
          finalDataRow: dataRows.at(-1)!,
          firstDataRow: dataRows[0],
          subtotalRows: zoneGroups.map((group) => group.subtotalRow),
        },
      ];
    }),
  ) as Record<TablePlanZoneId, ZoneLayout>;

  return { groups, zones };
}

function range(start: number, end: number) {
  return Array.from({ length: Math.max(end - start + 1, 0) }, (_, index) =>
    start + index,
  );
}

function restoreDynamicMerges(
  worksheet: Worksheet,
  groupLayouts: Record<TablePlanGroupId, TablePlanGroupLayout>,
  rowOffset: number,
) {
  for (const group of tablePlanGroups.filter((group) => group.id !== "balcony")) {
    const layout = groupLayouts[group.id];
    worksheet.mergeCells(`A${layout.subtotalRow.start}:A${layout.subtotalRow.end}`);
  }
  worksheet.mergeCells(`F${100 + rowOffset}:J${100 + rowOffset}`);
}

function clearTableDataRow(row: Row) {
  for (let column = 2; column < lastFinancialColumn; column += 1) {
    row.getCell(column).value = null;
  }

  row.getCell(lastFinancialColumn).value = {
    formula: `SUM(X${row.number}+Z${row.number})`,
    result: 0,
  };

  for (const column of monetaryColumns) {
    row.getCell(column).numFmt = southAfricanCurrencyNumberFormat;

    if (column !== lastFinancialColumn) {
      row.getCell(column).value = 0;
    }
  }
}

function setFormula(cell: Cell, formula: string, result = 0) {
  cell.value = { formula, result };
}

function setMoneyFormula(cell: Cell, formula: string, result = 0) {
  setFormula(cell, formula, result);
  cell.numFmt = southAfricanCurrencyNumberFormat;
}

function getNumericCellValue(cell: Cell) {
  if (typeof cell.value === "number") {
    return cell.value;
  }

  if (
    cell.value &&
    typeof cell.value === "object" &&
    "result" in cell.value &&
    typeof cell.value.result === "number"
  ) {
    return cell.value.result;
  }

  return 0;
}

function sumRows(worksheet: Worksheet, rows: number[], column: number) {
  return rows.reduce(
    (total, rowNumber) =>
      total + getNumericCellValue(worksheet.getRow(rowNumber).getCell(column)),
    0,
  );
}

function updateTablePlanFormulas(
  worksheet: Worksheet,
  layouts: Record<TablePlanZoneId, ZoneLayout>,
  rowOffset: number,
  totalCapacity: number,
) {
  const dataRows = Object.values(layouts)
    .flatMap((layout) => layout.dataRows)
    .sort((left, right) => left - right);

  for (const layout of Object.values(layouts)) {
    for (const subtotal of layout.subtotalRows) {
      setFormula(
        worksheet.getCell(`C${subtotal.row}`),
        `SUM(C${subtotal.start}:C${subtotal.end})`,
        sumRows(worksheet, range(subtotal.start, subtotal.end), 3),
      );
    }
  }

  const tableTotalsRow = 90 + rowOffset;
  const finalTableRow = 89 + rowOffset;
  const summaryCapacityRow = 92 + rowOffset;
  const checklistOffset = rowOffset;

  // Added operational columns shift the established checklist one column right.
  for (let row = 102 + checklistOffset; row <= 132 + checklistOffset; row += 1) {
    worksheet.getCell(`K${row}`).value = null;
  }

  const columnNumbers = {
    N: 14,
    O: 15,
    P: 16,
    Q: 17,
    R: 18,
    S: 19,
    T: 20,
    U: 21,
    V: 22,
    W: 23,
    X: 24,
    Y: 25,
    Z: 26,
    AA: 27,
    AB: 28,
    AC: 29,
  } as const;

  for (const [column, columnNumber] of Object.entries(columnNumbers)) {
    const setter = column === "V" || column === "W" ? setFormula : setMoneyFormula;
    setter(
      worksheet.getCell(`${column}${tableTotalsRow}`),
      `SUM(${column}4:${column}${finalTableRow})`,
      sumRows(worksheet, dataRows, columnNumber),
    );
  }

  worksheet.getCell(`C${summaryCapacityRow}`).value = totalCapacity;
  const paxCount = sumRows(worksheet, dataRows, 4);
  const fullCard = sumRows(worksheet, dataRows, 14);
  const prePaidCard = sumRows(worksheet, dataRows, 15);
  const prePaidEft = sumRows(worksheet, dataRows, 16);
  const fullEft = sumRows(worksheet, dataRows, 17);
  const toPay = sumRows(worksheet, dataRows, 18);
  const media = sumRows(worksheet, dataRows, 19);
  const tradex = sumRows(worksheet, dataRows, 20);
  const comps = sumRows(worksheet, dataRows, 21);
  const unclassifiedFullPaid = sumRows(
    worksheet,
    dataRows,
    unclassifiedFullPaidColumn,
  );
  const unclassifiedPrePaid = sumRows(
    worksheet,
    dataRows,
    unclassifiedPrePaidColumn,
  );
  const totalFullyPaid = fullCard + fullEft;
  const totalPrePaid = prePaidCard + prePaidEft;

  setFormula(
    worksheet.getCell(`D${summaryCapacityRow}`),
    `SUM(D4:D${tableTotalsRow})`,
    paxCount,
  );
  setFormula(
    worksheet.getCell(`J${102 + checklistOffset}`),
    `SUM(D${summaryCapacityRow})`,
    paxCount,
  );
  setMoneyFormula(
    worksheet.getCell(`J${103 + checklistOffset}`),
    `SUM(N${tableTotalsRow})`,
    fullCard,
  );
  setMoneyFormula(
    worksheet.getCell(`J${104 + checklistOffset}`),
    `SUM(Q${tableTotalsRow})`,
    fullEft,
  );
  setMoneyFormula(
    worksheet.getCell(`J${105 + checklistOffset}`),
    `SUM(J${103 + checklistOffset}:J${104 + checklistOffset})+SUM(AB${tableTotalsRow})`,
    totalFullyPaid + unclassifiedFullPaid,
  );
  setMoneyFormula(
    worksheet.getCell(`J${107 + checklistOffset}`),
    `SUM(O${tableTotalsRow})`,
    prePaidCard,
  );
  setMoneyFormula(
    worksheet.getCell(`J${108 + checklistOffset}`),
    `SUM(P${tableTotalsRow})`,
    prePaidEft,
  );
  setMoneyFormula(
    worksheet.getCell(`J${109 + checklistOffset}`),
    `SUM(J${107 + checklistOffset}:J${108 + checklistOffset})+SUM(AC${tableTotalsRow})`,
    totalPrePaid + unclassifiedPrePaid,
  );
  const zoneReceiptTotals = [
    ["middle-ring", 111],
    ["private-booths", 112],
    ["golden-circle", 113],
    ["royal-balcony", 114],
  ] as const;

  for (const [zone, checklistRow] of zoneReceiptTotals) {
    const layout = layouts[zone];

    setMoneyFormula(
      worksheet.getCell(`J${checklistRow + checklistOffset}`),
      `${getDineplanZoneReceiptFormula(
        layout.firstDataRow,
        layout.finalDataRow,
        "N",
        "Q",
      )}+SUM(AB${layout.firstDataRow}:AC${layout.finalDataRow})`,
      [14, 15, 16, 17].reduce(
        (total, column) => total + sumRows(worksheet, layout.dataRows, column),
        0,
      ) +
        sumRows(worksheet, layout.dataRows, unclassifiedFullPaidColumn) +
        sumRows(worksheet, layout.dataRows, unclassifiedPrePaidColumn),
    );
  }

  setMoneyFormula(
    worksheet.getCell(`J${115 + checklistOffset}`),
    `SUM(J${111 + checklistOffset}:J${114 + checklistOffset})`,
    fullCard +
      prePaidCard +
      prePaidEft +
      fullEft +
      unclassifiedFullPaid +
      unclassifiedPrePaid,
  );
  setMoneyFormula(
    worksheet.getCell(`J${118 + checklistOffset}`),
    getTablePlanToPayTotalFormula(tableTotalsRow, "R"),
    toPay,
  );
  setMoneyFormula(
    worksheet.getCell(`J${120 + checklistOffset}`),
    `SUM(J${118 + checklistOffset}:J${119 + checklistOffset})`,
    toPay,
  );
  worksheet.getCell(`F${122 + checklistOffset}`).value = "MEDIA ";
  setMoneyFormula(
    worksheet.getCell(`J${122 + checklistOffset}`),
    `SUM(S${tableTotalsRow})`,
    media,
  );
  setMoneyFormula(
    worksheet.getCell(`J${123 + checklistOffset}`),
    `SUM(T${tableTotalsRow})`,
    tradex,
  );
  worksheet.getCell(`F${123 + checklistOffset}`).value = "TRADEX";
  setMoneyFormula(
    worksheet.getCell(`J${124 + checklistOffset}`),
    `SUM(U${tableTotalsRow})`,
    comps,
  );
  setMoneyFormula(
    worksheet.getCell(`J${125 + checklistOffset}`),
    getTablePlanToPayTotalFormula(tableTotalsRow, "R"),
    toPay,
  );
  setMoneyFormula(
    worksheet.getCell(`J${126 + checklistOffset}`),
    `SUM(Y${tableTotalsRow})`,
    sumRows(worksheet, dataRows, 25),
  );
  setMoneyFormula(
    worksheet.getCell(`J${128 + checklistOffset}`),
    `SUM(Z${tableTotalsRow})`,
    sumRows(worksheet, dataRows, 26),
  );
  setMoneyFormula(
    worksheet.getCell(`J${129 + checklistOffset}`),
    `SUM(X${tableTotalsRow})`,
    sumRows(worksheet, dataRows, 24),
  );
  setFormula(
    worksheet.getCell(`J${131 + checklistOffset}`),
    `SUM(V${tableTotalsRow})`,
    sumRows(worksheet, dataRows, 22),
  );
  setFormula(
    worksheet.getCell(`J${132 + checklistOffset}`),
    `SUM(W${tableTotalsRow})`,
    sumRows(worksheet, dataRows, 23),
  );
  const discountedRateCell = worksheet.getCell(`J${127 + checklistOffset}`);

  if (discountedRateCell.value == null) {
    discountedRateCell.value = 0;
  }
  discountedRateCell.numFmt = southAfricanCurrencyNumberFormat;
}

function populateNotesSheet(
  worksheet: Worksheet,
  entries: Record<TablePlanZoneId, Array<[string, string, string, string]>>,
  showDate: string,
) {
  const groupDefinitions = [
    { label: "Raised booths", minimumRows: 5, zone: "private-booths" as const },
    { label: "Middle Ring", minimumRows: 6, zone: "middle-ring" as const },
    { label: "Golden Circle", minimumRows: 4, zone: "golden-circle" as const },
    { label: "Balcony", minimumRows: 3, zone: "royal-balcony" as const },
  ];
  const headerStyle = Array.from({ length: 5 }, (_, index) =>
    cloneStyle(worksheet.getCell(2, index + 1)),
  );
  const dataStyle = Array.from({ length: 5 }, (_, index) =>
    cloneStyle(worksheet.getCell(3, index + 1)),
  );

  for (const mergedAddress of ["A1:D1", "A2:A7", "A8:A14", "A15:A19"]) {
    worksheet.unMergeCells(mergedAddress);
  }

  worksheet.mergeCells("A1:E1");
  const date = new Date(`${showDate}T00:00:00Z`);
  worksheet.getCell("A1").value = `Table notes: ${new Intl.DateTimeFormat("en-ZA", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
    year: "numeric",
  }).format(date)}`;
  worksheet.getCell("A1").font = { bold: true, size: 14 };
  worksheet.getCell("A1").alignment = { horizontal: "center", vertical: "middle" };

  let rowNumber = 2;

  for (const group of groupDefinitions) {
    const dataRowCount = Math.max(group.minimumRows, entries[group.zone].length);
    const headerRow = worksheet.getRow(rowNumber);

    for (let column = 1; column <= 5; column += 1) {
      headerRow.getCell(column).style = structuredClone(headerStyle[column - 1]);
    }
    headerRow.getCell(1).value = group.label;
    headerRow.getCell(2).value = "TABLE";
    headerRow.getCell(3).value = "COMPANY";
    headerRow.getCell(4).value = "BOOKER";
    headerRow.getCell(5).value = "NOTES";
    const groupStart = rowNumber;
    rowNumber += 1;

    for (let index = 0; index < dataRowCount; index += 1) {
      const row = worksheet.getRow(rowNumber);
      const entry = entries[group.zone][index];

      for (let column = 1; column <= 5; column += 1) {
        row.getCell(column).style = structuredClone(dataStyle[column - 1]);
      }
      row.getCell(1).value = null;
      row.getCell(2).value = entry
        ? neutralizeSpreadsheetFormula(entry[0])
        : null;
      row.getCell(3).value = entry
        ? neutralizeSpreadsheetFormula(entry[1])
        : null;
      row.getCell(4).value = entry
        ? neutralizeSpreadsheetFormula(entry[2])
        : null;
      row.getCell(5).value = entry
        ? neutralizeSpreadsheetFormula(entry[3])
        : null;
      rowNumber += 1;
    }

    worksheet.mergeCells(`A${groupStart}:A${rowNumber - 1}`);
  }

  if (worksheet.rowCount >= rowNumber) {
    worksheet.spliceRows(rowNumber, worksheet.rowCount - rowNumber + 1);
  }
}

export async function buildTablePlanWorkbook(input: TablePlanExportInput) {
  const templateBuffer =
    input.templateBuffer ?? (await readFile(tablePlanTemplatePath));
  const templateArrayBuffer = templateBuffer.buffer.slice(
    templateBuffer.byteOffset,
    templateBuffer.byteOffset + templateBuffer.byteLength,
  ) as ArrayBuffer;
  const workbook = new ExcelJS.Workbook();

  await workbook.xlsx.load(templateArrayBuffer);

  const tablePlan = workbook.getWorksheet("Table Plan");
  const notes = workbook.getWorksheet("Notes");

  if (!tablePlan || !notes) {
    throw new Error("The Table Plan master workbook is missing required sheets.");
  }

  for (const address of dynamicMergeAddresses) {
    tablePlan.unMergeCells(address);
  }

  insertApprovedOperationalColumns(tablePlan);
  insertPaymentSummaryColumn(tablePlan);
  insertOriginalEvidenceColumns(tablePlan);
  insertCompanyColumn(tablePlan);
  insertTradexColumn(tablePlan);

  const activeBookings = input.bookings.filter(
    (booking) =>
      !booking.archived_at && activeBookingStatuses.has(booking.booking_status),
  );
  const legacyTablesById = new Map(
    input.tables
      .filter(isLegacyPlaceholderTable)
      .map((table) => [table.id, table]),
  );
  const legacyAssignmentsByZone = Object.fromEntries(
    supportedZoneOrder.map((zone) => [
      zone,
      [] as LegacyTablePlanAssignment[],
    ]),
  ) as Record<TablePlanZoneId, LegacyTablePlanAssignment[]>;

  for (const booking of activeBookings) {
    const legacyTable = booking.table_id
      ? legacyTablesById.get(booking.table_id)
      : undefined;
    const zone = legacyTable ? normalizeZone(legacyTable.section) : null;

    if (legacyTable && zone) {
      legacyAssignmentsByZone[zone].push({ booking, table: legacyTable });
    }
  }

  for (const zone of supportedZoneOrder) {
    legacyAssignmentsByZone[zone].sort((left, right) =>
      compareTableCodes(left.table, right.table),
    );
  }

  const operationalRows = buildExportOperationalRows(activeBookings, input.tables);
  const operationalRowsByZone = Object.fromEntries(
    supportedZoneOrder.map((zone) => [zone, [] as TablePlanOperationalRow[]]),
  ) as Record<TablePlanZoneId, TablePlanOperationalRow[]>;
  const operationalRowsByGroup = Object.fromEntries(
    tablePlanGroups.map((group) => [group.id, [] as TablePlanOperationalRow[]]),
  ) as Record<TablePlanGroupId, TablePlanOperationalRow[]>;

  for (const operationalRow of operationalRows) {
    const zone = resolveTablePlanExportZone(operationalRow.table);

    if (!zone) {
      if (operationalRow.state !== "blocked") {
        throw new Error(
          `Table ${operationalRow.table.table_code} uses unsupported section ${operationalRow.table.section}.`,
        );
      }
      continue;
    }

    operationalRowsByZone[zone].push(operationalRow);
    operationalRowsByGroup[
      getTablePlanGroupId(zone, operationalRow.table.table_code)
    ].push(operationalRow);
  }

  for (const zone of supportedZoneOrder) {
    operationalRowsByZone[zone].sort(compareTablePlanExportRows);
  }
  for (const group of tablePlanGroups) {
    operationalRowsByGroup[group.id].sort(compareTablePlanExportRows);
  }

  const legacyBookingIds = new Set(
    Object.values(legacyAssignmentsByZone)
      .flat()
      .map(({ booking }) => booking.id),
  );
  const unassignedRows = buildUnassignedRows(
    activeBookings,
    operationalRows,
    legacyBookingIds,
  );
  const unassignedRowsByZone = Object.fromEntries(
    supportedZoneOrder.map((zone) => [
      zone,
      unassignedRows.filter((row) => row.zone === zone),
    ]),
  ) as Record<TablePlanZoneId, UnassignedTablePlanRow[]>;

  const lastGroupByZone = Object.fromEntries(
    supportedZoneOrder.map((zone) => [
      zone,
      tablePlanGroups.filter((group) => group.zone === zone).at(-1)!.id,
    ]),
  ) as Record<TablePlanZoneId, TablePlanGroupId>;
  const extraRows = Object.fromEntries(
    tablePlanGroups.map((group) => {
      const trailingRows =
        lastGroupByZone[group.zone] === group.id
          ? legacyAssignmentsByZone[group.zone].length +
            unassignedRowsByZone[group.zone].length
          : 0;

      return [
        group.id,
        Math.max(
          operationalRowsByGroup[group.id].length +
            trailingRows -
            group.baseSlots,
          0,
        ),
      ];
    }),
  ) as Record<TablePlanGroupId, number>;
  const rowOffset = Object.values(extraRows).reduce(
    (total, count) => total + count,
    0,
  );

  insertTableRows(tablePlan, extraRows);
  insertTradexChecklistRow(tablePlan, rowOffset);
  const { groups: groupLayouts, zones: layouts } =
    createTablePlanLayouts(extraRows);
  restoreDynamicMerges(tablePlan, groupLayouts, rowOffset);
  restorePaymentColumnHeaders(tablePlan);

  const customersById = new Map(input.customers.map((customer) => [customer.id, customer]));
  const companiesById = new Map(
    (input.companies ?? []).map((company) => [company.id, company]),
  );
  const paymentsByBookingId = new Map<string, TablePlanPayment[]>();
  const legacyEvidenceByBookingId = new Map(
    (input.legacyPaymentEvidence ?? []).map((evidence) => [
      evidence.booking_id,
      evidence,
    ]),
  );

  for (const payment of input.payments) {
    paymentsByBookingId.set(payment.booking_id, [
      ...(paymentsByBookingId.get(payment.booking_id) ?? []),
      payment,
    ]);
  }

  const notesEntries = Object.fromEntries(
    supportedZoneOrder.map((zone) => [
      zone,
      [] as Array<[string, string, string, string]>,
    ]),
  ) as Record<TablePlanZoneId, Array<[string, string, string, string]>>;
  const populatedFinancialBookingIds = new Set<string>();
  const populatedNoteBookingIds = new Set<string>();
  const renderRowsByZone = Object.fromEntries(
    supportedZoneOrder.map((zone) => {
      const zoneGroups = tablePlanGroups.filter((group) => group.zone === zone);
      const rows = zoneGroups.flatMap((group) => {
        const items: Array<{
          legacyAssignment?: LegacyTablePlanAssignment;
          operationalRow?: TablePlanOperationalRow;
          unassignedRow?: UnassignedTablePlanRow;
        }> = operationalRowsByGroup[group.id].map((operationalRow) => ({
          operationalRow,
        }));

        if (lastGroupByZone[zone] === group.id) {
          items.push(
            ...legacyAssignmentsByZone[zone].map((legacyAssignment) => ({
              legacyAssignment,
            })),
            ...unassignedRowsByZone[zone].map((unassignedRow) => ({
              unassignedRow,
            })),
          );
        }

        return groupLayouts[group.id].dataRows.map(
          (_, index) => items[index] ?? {},
        );
      });

      return [zone, rows];
    }),
  ) as Record<
    TablePlanZoneId,
    Array<{
      legacyAssignment?: LegacyTablePlanAssignment;
      operationalRow?: TablePlanOperationalRow;
      unassignedRow?: UnassignedTablePlanRow;
    }>
  >;

  for (const zone of supportedZoneOrder) {
    const layout = layouts[zone];

    layout.dataRows.forEach((rowNumber, index) => {
      const row = tablePlan.getRow(rowNumber);
      const { operationalRow, legacyAssignment, unassignedRow } =
        renderRowsByZone[zone][index];

      clearTableDataRow(row);

      if (!operationalRow) {
        const assignment = legacyAssignment
          ? {
              allocatedPax: Math.max(
                Number(legacyAssignment.booking.guest_count) || 0,
                0,
              ),
              booking: legacyAssignment.booking,
              label: `UNALLOCATED (${legacyAssignment.table.table_code})`,
            }
          : unassignedRow
            ? {
                allocatedPax: unassignedRow.allocatedPax,
                booking: unassignedRow.booking,
                label: "UNASSIGNED",
              }
            : null;

        if (!assignment) return;

        const { booking } = assignment;
        const customer = booking.customer_id
          ? customersById.get(booking.customer_id)
          : undefined;
        const customerName = getCustomerName(customer);
        const companyName = resolveBookingCompanyName({
          linkedCompany: booking.company_id
            ? companiesById.get(booking.company_id)
            : null,
          storedCompanyName: booking.company_name,
        });
        const operationalNotes = getOperationalNotes(booking, customer);
        const includeBookingDetails = !populatedFinancialBookingIds.has(booking.id);
        row.getCell(2).value = assignment.label;
        populateBookingDataRow(
          row,
          booking,
          companyName,
          customer,
          paymentsByBookingId.get(booking.id) ?? [],
          legacyEvidenceByBookingId.get(booking.id),
          operationalNotes,
          input.configuredZonePrices[zone],
          assignment.allocatedPax,
          includeBookingDetails,
        );
        if (!includeBookingDetails) clearSecondaryBookingFinancials(row);
        populatedFinancialBookingIds.add(booking.id);

        if (operationalNotes && !populatedNoteBookingIds.has(booking.id)) {
          notesEntries[zone].push([
            assignment.label,
            companyName,
            customerName,
            operationalNotes,
          ]);
          populatedNoteBookingIds.add(booking.id);
        }

        return;
      }

      const { booking, table } = operationalRow;
      row.getCell(2).value = neutralizeSpreadsheetFormula(table.table_code);
      row.getCell(3).value = operationalRow.capacityConfigured
        ? operationalRow.capacity
        : null;

      if (!operationalRow.capacityConfigured) {
        row.getCell(notesColumn).value = "CAPACITY NOT CONFIGURED";
      }

      if (operationalRow.state === "blocked") {
        row.getCell(notesColumn).value = neutralizeSpreadsheetFormula(
          ["DISABLED", table.override_notes?.trim()]
            .filter(Boolean)
            .join(" · "),
        );
        return;
      }

      if (!booking) {
        return;
      }

      const customer = booking.customer_id
        ? customersById.get(booking.customer_id)
        : undefined;
      const customerName = getCustomerName(customer);
      const companyName = resolveBookingCompanyName({
        linkedCompany: booking.company_id
          ? companiesById.get(booking.company_id)
          : null,
        storedCompanyName: booking.company_name,
      });
      const operationalNotes = getOperationalNotes(booking, customer);
      const includeBookingDetails = !populatedFinancialBookingIds.has(booking.id);
      populateBookingDataRow(
        row,
        booking,
        companyName,
        customer,
        paymentsByBookingId.get(booking.id) ?? [],
        legacyEvidenceByBookingId.get(booking.id),
        operationalNotes,
        input.configuredZonePrices[zone],
        operationalRow.allocatedPax,
        includeBookingDetails,
        operationalRow.buyoutCoverage,
      );
      if (!includeBookingDetails) clearSecondaryBookingFinancials(row);
      if (operationalRow.mergedTableNumber) {
        row.getCell(notesColumn).value = neutralizeSpreadsheetFormula([
          `Merged table ${operationalRow.mergedTableNumber}`,
          includeBookingDetails ? operationalNotes : "",
        ].filter(Boolean).join("\n"));
      }
      populatedFinancialBookingIds.add(booking.id);

      if (operationalNotes && !populatedNoteBookingIds.has(booking.id)) {
        notesEntries[zone].push([
          table.table_code,
          companyName,
          customerName,
          operationalNotes,
        ]);
        populatedNoteBookingIds.add(booking.id);
      }
    });
  }

  const totalCapacity = supportedZoneOrder.reduce(
    (total, zone) =>
      total +
      operationalRowsByZone[zone].reduce(
        (zoneTotal, row) => zoneTotal + row.capacity,
        0,
      ),
    0,
  );

  updateTablePlanFormulas(tablePlan, layouts, rowOffset, totalCapacity);
  clearIncorrectRedHighlight(tablePlan);
  populateNotesSheet(notes, notesEntries, input.show.date);

  const location = input.show.venue === "johannesburg" ? "JHB" : "CPT";
  tablePlan.getCell("F2").value = `${location} · ${input.show.date} · ${input.show.time.slice(0, 5)}`;
  tablePlan.getColumn(5).width = 30;
  tablePlan.getColumn(6).width = 27.14;
  tablePlan.getColumn(7).width = 20.29;
  tablePlan.getColumn(8).width = 15.28;
  tablePlan.getColumn(9).width = 24;
  tablePlan.getColumn(10).width = 48;
  tablePlan.getColumn(11).width = 53.55;
  tablePlan.getColumn(12).width = 38.86;
  tablePlan.getColumn(13).width = 18;
  tablePlan.getColumn(unclassifiedFullPaidColumn).hidden = true;
  tablePlan.getColumn(unclassifiedFullPaidColumn).width = 18;
  tablePlan.getColumn(unclassifiedPrePaidColumn).hidden = true;
  tablePlan.getColumn(unclassifiedPrePaidColumn).width = 18;
  swapWorksheetColumns(
    tablePlan,
    paymentBreakdownColumn,
    paymentSummaryColumn,
  );
  notes.getColumn(1).width = 6.78;
  notes.getColumn(2).width = 6;
  notes.getColumn(3).width = 30.22;
  notes.getColumn(4).width = 30.22;
  notes.getColumn(5).width = 39.33;

  workbook.calcProperties.fullCalcOnLoad = true;

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
