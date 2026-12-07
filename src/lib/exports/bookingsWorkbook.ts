import ExcelJS from "exceljs";

import type { BookingsExportRow } from "../bookingsExport";

const gold = "D8C36A";
const warmBlack = "15120D";
const ivory = "FFF8E7";
const currencyFormat = '"R"#,##0.00';
const reportTimezone = "Africa/Johannesburg";

export async function buildTabularWorkbook(input: {
  columns: string[];
  rows: Array<Record<string, string | number | null>>;
  title: string;
  exportedAt: string;
  filterSummary?: string;
  splitCompany?: boolean;
}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Zingara Booking Platform";
  workbook.created = new Date(input.exportedAt);
  const labels: Record<string, string> = { "Customer name": "Contact name", Company: "Company name", Email: "Email address", Mobile: "Mobile number" };
  const companySort = (a: Record<string, string | number | null>, b: Record<string, string | number | null>) =>
    String(a.Company ?? "").replace(/[^\p{L}\p{N}]/gu, "").localeCompare(String(b.Company ?? "").replace(/[^\p{L}\p{N}]/gu, ""), "en-ZA", { sensitivity: "base" }) || String(a["Customer name"] ?? "").localeCompare(String(b["Customer name"] ?? ""));
  const groups = input.splitCompany && input.columns.includes("Company")
    ? [{ name: "Companies", rows: input.rows.filter(r => String(r.Company ?? "").trim()).sort(companySort) },
      { name: "Missing company", rows: input.rows.filter(r => !String(r.Company ?? "").trim()) }]
    : [{ name: "Customers", rows: input.rows }];
  for (const [groupIndex, group] of groups.entries()) {
    if (groupIndex && !group.rows.length) continue;
    const sheet = workbook.addWorksheet(group.name, { views: [{ state: "frozen", ySplit: 6, showGridLines: false }] });
    sheet.properties.defaultRowHeight = 15;
    const lastColumn = Math.max(input.columns.length, 1);
    const reportTitle = input.splitCompany ? "Corporate booking company contacts" : "Customer export";
    sheet.getCell("A2").value = reportTitle;
    sheet.getCell("A2").font = { name: "Helvetica Neue", size: 14, bold: true, color: { argb: warmBlack } };
    sheet.getRow(2).height = 24;
    for (let col = 1; col <= lastColumn; col++) sheet.getCell(2, col).border = { bottom: { style: "thin", color: { argb: gold } } };
    sheet.getCell("A3").value = `Exported ${new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium", timeStyle: "short", timeZone: reportTimezone }).format(new Date(input.exportedAt))} SAST`;
    sheet.getCell("A4").value = safeMetadata(input.filterSummary ?? "All matching customers");
    sheet.getCell("A5").value = `${group.name}: ${group.rows.length.toLocaleString("en-ZA")} records. Total export: ${input.rows.length.toLocaleString("en-ZA")}.`;
    sheet.getRow(4).height = Math.min(60, 15 * Math.max(1, Math.ceil((input.filterSummary?.length ?? 22) / Math.max(40, input.columns.length * 30))));
    for (const row of [3, 4, 5]) {
      if (lastColumn > 1) sheet.mergeCells(row, 1, row, lastColumn);
      sheet.getRow(row).font = { name: "Helvetica Neue", size: 10, color: { argb: "595959" } };
      sheet.getRow(row).alignment = { vertical: "middle", wrapText: true };
    }
    sheet.addTable({ name: `CustomerExport${groupIndex + 1}`, ref: "A6", headerRow: true,
      columns: input.columns.map(c => ({ name: labels[c] ?? c, filterButton: true })),
      rows: group.rows.map(r => input.columns.map(c => r[c] ?? "")),
      style: { theme: "TableStyleLight1", showRowStripes: true },
    });
    sheet.getRow(6).height = 28;
    input.columns.forEach((header, index) => {
      const longest = group.rows.reduce((n, r) => Math.max(n, String(r[header] ?? "").split("\n").reduce((m, line) => Math.max(m, line.length), 0)), (labels[header] ?? header).length);
      const width = Math.min(56, Math.max(input.columns.length === 1 ? 50 : header === "Mobile" ? 22 : 18, longest + 3));
      const column = sheet.getColumn(index + 1); column.width = width;
      column.font = { name: "Helvetica Neue", size: 10 };
      if (header === "Mobile") column.numFmt = "@";
      if (header.endsWith("(ZAR)")) column.numFmt = currencyFormat;
      const cell = sheet.getCell(6, index + 1);
      cell.font = { name: "Helvetica Neue", size: 10, bold: true, color: { argb: warmBlack } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: gold } };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    });
    sheet.getCell("A2").font = { name: "Helvetica Neue", size: 14, bold: true, color: { argb: warmBlack } };
    for (const row of [3, 4, 5]) sheet.getRow(row).font = { name: "Helvetica Neue", size: 10, color: { argb: "595959" } };
    const reportWidth = input.columns.reduce((total, _, i) => total + (sheet.getColumn(i + 1).width ?? 24), 0);
    sheet.getRow(4).height = Math.min(180, 15 * Math.max(1, Math.ceil((input.filterSummary?.length ?? 22) / Math.max(20, reportWidth - 3))));
    group.rows.forEach((values, index) => {
      const row = sheet.getRow(index + 7);
      let lines = 1;
      input.columns.forEach((header, col) => {
        const cell = row.getCell(col + 1), value = values[header];
        cell.alignment = { vertical: "middle", horizontal: typeof value === "number" ? "right" : "left", wrapText: true };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: index % 2 ? "F7F5ED" : "FFFFFF" } };
        lines = Math.max(lines, ...String(value ?? "").split("\n").map(line => Math.ceil(line.length / Math.max(10, (sheet.getColumn(col + 1).width ?? 24) - 3))));
      });
      row.height = Math.min(120, Math.max(15, lines * 15));
    });
    sheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    sheet.pageSetup.printTitlesRow = "1:6";
  }
  return workbook.xlsx.writeBuffer();
}

export const bookingsExportHeaders = [
  "Booking Reference",
  "Customer Name",
  "Company",
  "Email",
  "Mobile",
  "Booking Type",
  "Venue",
  "Performance Date",
  "Show Time",
  "Guests",
  "Seating Section",
  "Table / Floor State",
  "Booking Status",
  "Archive State",
  "Payment Status",
  "Booking Value",
  "Amount Paid",
  "Outstanding",
  "Complimentary",
  "Booking Source",
  "Created By",
  "Created Date",
  "Last Updated",
  "Replacement / Current Reference",
  "Cancellation Reason",
  "Attention",
] as const;

export function bookingsExportFilename(generatedAt: string) {
  const date = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: reportTimezone,
    year: "numeric",
  }).format(new Date(generatedAt));
  return `Zingara_Bookings_${date}.xlsx`;
}

function safeMetadata(value: string) {
  const trimmed = value.trim().slice(0, 2000);
  return /^[=+\-@]/.test(trimmed) ? `'${trimmed}` : trimmed;
}

function performanceDate(value: string) {
  return new Date(`${value}T12:00:00+02:00`);
}

function johannesburgExcelDateTime(value: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      day: "2-digit",
      hour: "2-digit",
      hour12: false,
      minute: "2-digit",
      month: "2-digit",
      second: "2-digit",
      timeZone: reportTimezone,
      year: "numeric",
    })
      .formatToParts(new Date(value))
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );

  return new Date(
    Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour === 24 ? 0 : parts.hour,
      parts.minute,
      parts.second,
    ),
  );
}

export async function buildBookingsWorkbook(input: {
  exportedAt: string;
  exportedBy: string;
  filterSummary: string;
  rows: BookingsExportRow[];
}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Zingara Booking Platform";
  workbook.created = new Date(input.exportedAt);

  const sheet = workbook.addWorksheet("Bookings");
  const headerRow = sheet.getRow(1);
  headerRow.values = [...bookingsExportHeaders];
  headerRow.font = { bold: true, color: { argb: warmBlack } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: gold },
  };
  headerRow.alignment = { vertical: "middle", wrapText: true };
  headerRow.height = 30;

  for (const booking of input.rows) {
    const row = sheet.addRow([
      booking.bookingReference,
      booking.customerName,
      booking.company,
      booking.email,
      booking.mobile,
      booking.bookingType,
      booking.venue,
      performanceDate(booking.performanceDate),
      booking.showTime,
      booking.guestCount,
      booking.seatingSection,
      booking.floorState,
      booking.bookingStatus,
      booking.archiveState,
      booking.paymentStatus,
      booking.bookingValue,
      booking.amountPaid,
      booking.outstanding,
      booking.complimentary,
      booking.bookingSource,
      booking.createdBy,
      johannesburgExcelDateTime(booking.createdAt),
      johannesburgExcelDateTime(booking.lastUpdated),
      booking.replacementReference,
      booking.cancellationReason,
      booking.attention,
    ]);
    row.alignment = { vertical: "top", wrapText: true };
  }

  sheet.getColumn(8).numFmt = "dd mmm yyyy";
  sheet.getColumn(10).numFmt = "0";
  for (const column of [16, 17, 18]) sheet.getColumn(column).numFmt = currencyFormat;
  for (const column of [22, 23]) sheet.getColumn(column).numFmt = "dd mmm yyyy hh:mm";
  [
    20, 28, 26, 30, 20, 16, 12, 18, 12, 10, 30, 24, 18, 15, 18, 18, 18,
    18, 16, 22, 24, 22, 22, 30, 28, 24,
  ].forEach((width, index) => {
    sheet.getColumn(index + 1).width = width;
  });
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: bookingsExportHeaders.length },
  };

  const info = workbook.addWorksheet("Export Info");
  info.getColumn(1).width = 22;
  info.getColumn(2).width = 110;
  info.addRow(["ZINGARA BOOKINGS EXPORT"]);
  info.mergeCells("A1:B1");
  info.getCell("A1").font = { bold: true, color: { argb: ivory }, size: 16 };
  info.getCell("A1").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: warmBlack },
  };
  info.addRow(["Exported At", johannesburgExcelDateTime(input.exportedAt)]);
  info.addRow(["Exported By", safeMetadata(input.exportedBy)]);
  info.addRow(["Active Filters", safeMetadata(input.filterSummary)]);
  info.addRow(["Result Count", input.rows.length]);
  info.getColumn(2).alignment = { vertical: "top", wrapText: true };
  info.getCell("B2").numFmt = "dd mmm yyyy hh:mm";
  info.getColumn(1).font = { bold: true };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
