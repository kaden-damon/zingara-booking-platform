import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ExcelJS from "exceljs";

import {
  applyTablePlanOriginalEvidence,
  buildTablePlanWorkbook,
  type TablePlanBooking,
  type TablePlanCustomer,
  type TablePlanTable,
} from "./tablePlan.ts";

function table(
  id: string,
  code: string,
  bookingId: string | null,
  overrides: Partial<TablePlanTable> = {},
): TablePlanTable {
  return {
    availability_scope: "operational",
    booking_id: bookingId,
    capacity: 6,
    capacity_configured: true,
    id,
    is_override: false,
    is_physical: true,
    merged_from: null,
    merged_parent_id: null,
    override_notes: null,
    section: "middle-ring",
    status: bookingId ? "booked" : "available",
    table_code: code,
    ...overrides,
  };
}

function booking(
  id: string,
  reference: string,
  pax: number,
  tableId: string | null,
  overrides: Partial<TablePlanBooking> = {},
): TablePlanBooking {
  return {
    amount_paid: pax * 50,
    archived_at: null,
    balance_outstanding: pax * 50,
    booking_origin: "data_import",
    booking_reference: reference,
    booking_status: "confirmed",
    customer_id: `customer-${id}`,
    dietary_requirements: null,
    guest_count: pax,
    id,
    notes: null,
    payment_status: "deposit_paid",
    section: "middle-ring",
    table_id: tableId,
    total_amount: pax * 100,
    ...overrides,
  };
}

function customer(id: string, name: string): TablePlanCustomer {
  return {
    dietary_requirements: null,
    email: `${name.toLowerCase().replaceAll(" ", ".")}@example.com`,
    first_name: name,
    id: `customer-${id}`,
    mobile: "+27110000000",
    relationship_notes: null,
    surname: null,
  };
}

function cellNumber(value: ExcelJS.CellValue) {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "result" in value) {
    return typeof value.result === "number" ? value.result : 0;
  }
  return 0;
}

test("audited allocations without a recorded payment method retain bar and gratuity once", async () => {
  const buffer = await buildTablePlanWorkbook({
    bookings: [booking("allocation", "ZNG-ALLOCATION", 29, "table-10", {
      booking_origin: "corporate", amount_paid: 48600, balance_outstanding: 0,
      payment_status: "fully_paid", total_amount: 48600, section: "Private Booths",
      notes: "__zingara_booking_meta__:" + JSON.stringify({ valueAllocation: {
        version: 1, policyApplied: true, ticketAmount: 41760, ticketPaidAmount: 41760,
        ticketGratuityAmount: 5220, ticketGratuityPaidAmount: 5220, barTabAmount: 1620,
      } }),
    })],
    configuredZonePrices: { "golden-circle": 1440, "middle-ring": 1440, "private-booths": 1440, "royal-balcony": 1440 },
    customers: [customer("allocation", "Allocation Guest")], payments: [],
    show: { date: "2026-12-11", id: "show", name: "Show", time: "17:00:00", venue: "johannesburg" },
    tables: [table("table-10", "10", "allocation", { section: "Private Booths", capacity: 30 })],
  });
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan")!;
  let bar = 0, gratuity = 0, outstanding = 0;
  sheet.eachRow((row, index) => { if (index > 3 && row.getCell(8).value === "ZNG-ALLOCATION") {
    bar += cellNumber(row.getCell(25).value); gratuity += cellNumber(row.getCell(24).value);
    outstanding += cellNumber(row.getCell(18).value);
  } });
  assert.equal(bar, 1620); assert.equal(gratuity, 5220); assert.equal(outstanding, 0);
});

test("gift bookings show the attendee and purchaser without changing Table Plan financial columns", async () => {
  const buffer = await buildTablePlanWorkbook({
    bookings: [booking("gift", "ZNG-GIFT", 2, "table-300", { notes: '__zingara_booking_meta__:{"attendingGuestName":"Leigh-Ann","customer":{"name":"Marisa"}}' })],
    configuredZonePrices: { "golden-circle": 100, "middle-ring": 100, "private-booths": 100, "royal-balcony": 100 },
    customers: [customer("gift", "Marisa")], payments: [],
    show: { date: "2026-12-01", id: "show-gift", name: "Gift", time: "18:00:00", venue: "cape-town" },
    tables: [table("table-300", "300", "gift")],
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan")!;
  const row = Array.from({ length: sheet.rowCount }, (_, index) => sheet.getRow(index + 1)).find((row) => String(row.getCell(2).value) === "300")!;
  assert.equal(row.getCell(6).value, "Leigh-Ann (Booked by Marisa)");
  assert.equal(row.getCell(4).value, 2);
});

test("Table Plan keeps every permanent table in the original master-template section", async () => {
  const expectedOrder = [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 20,
    21, 22, 23, 24, 200, 201, 202, 203, 204, 205, 206, 207, 208, 209, 210,
    211, 300, 301, 302, 303, 304, 305, 306, 307, 308, 309, 310, 400, 401,
    402, 403, 404, 405, 406, 500, 501, 502, 503, 504, 505, 506, 600, 601,
    602, 603, 604, 605, 606, 607, 608, 609, 900, 901, 800, 801,
  ];
  const tables = expectedOrder.map((code) =>
    table(`table-${code}`, String(code), null, {
      section: code >= 200 ? "middle-ring" : "private-booths",
    }),
  );
  const buffer = await buildTablePlanWorkbook({
    bookings: [],
    configuredZonePrices: {
      "golden-circle": 100,
      "middle-ring": 100,
      "private-booths": 100,
      "royal-balcony": 100,
    },
    customers: [],
    payments: [],
    show: {
      date: "2026-10-30",
      id: "show-master-section-regression",
      name: "Master Section Regression",
      time: "18:00:00",
      venue: "cape-town",
    },
    tables,
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");
  assert.ok(sheet);
  const rows = Array.from(
    { length: sheet.rowCount },
    (_, index) => sheet.getRow(index + 1),
  );
  const exportedTableOrder = rows
    .map((row) => Number(row.getCell(2).value))
    .filter((value) => expectedOrder.includes(value));
  assert.deepEqual(exportedTableOrder, expectedOrder);

  const table400Row = rows.find(
    (row) => String(row.getCell(2).value ?? "") === "400",
  );
  assert.equal(String(table400Row?.getCell(1).value ?? "").trim(), "GOLD CIRCLE");
});

test("Table Plan uses authoritative number families for temporary numeric tables", async () => {
  const buffer = await buildTablePlanWorkbook({
    bookings: [],
    configuredZonePrices: {
      "golden-circle": 100,
      "middle-ring": 100,
      "private-booths": 100,
      "royal-balcony": 100,
    },
    customers: [],
    payments: [],
    show: {
      date: "2026-10-30",
      id: "show-specific-section-regression",
      name: "Show-specific Section Regression",
      time: "18:00:00",
      venue: "cape-town",
    },
    tables: [
      table("temporary-400", "400", null, {
        is_override: true,
        is_physical: false,
        section: "middle-ring",
      }),
    ],
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");
  assert.ok(sheet);
  const rows = Array.from(
    { length: sheet.rowCount },
    (_, index) => sheet.getRow(index + 1),
  );

  const row = rows.find(
    (candidate) => String(candidate.getCell(2).value ?? "") === "400",
  );
  assert.ok(row);
  assert.equal(String(row.getCell(1).value ?? "").trim(), "GOLD CIRCLE");
});

test("Table Plan preserves show-specific sections for named temporary tables", async () => {
  const buffer = await buildTablePlanWorkbook({
    bookings: [],
    configuredZonePrices: {
      "golden-circle": 100,
      "middle-ring": 100,
      "private-booths": 100,
      "royal-balcony": 100,
    },
    customers: [],
    payments: [],
    show: {
      date: "2026-10-30",
      id: "show-specific-named-table-regression",
      name: "Named Temporary Table Regression",
      time: "18:00:00",
      venue: "johannesburg",
    },
    tables: [
      table("temporary-kerry", "Kerry", null, {
        is_override: true,
        is_physical: false,
        section: "middle-ring",
      }),
    ],
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");
  assert.ok(sheet);
  const row = Array.from(
    { length: sheet.rowCount },
    (_, index) => sheet.getRow(index + 1),
  ).find((candidate) => String(candidate.getCell(2).value ?? "") === "Kerry");

  assert.ok(row);
  assert.equal(String(row.getCell(1).value ?? "").trim(), "MIDDLE RING");
});

test("Table Plan keeps every repeated heading yellow when dynamic rows reach row 79", async () => {
  const codes = [
    ...Array.from({ length: 12 }, (_, index) => index + 1),
    ...Array.from({ length: 12 }, (_, index) => index + 14),
    ...Array.from({ length: 15 }, (_, index) => index + 200),
    ...Array.from({ length: 16 }, (_, index) => index + 300),
    ...Array.from({ length: 8 }, (_, index) => index + 400),
    ...Array.from({ length: 7 }, (_, index) => index + 500),
    ...Array.from({ length: 11 }, (_, index) => index + 600),
    900,
    901,
    800,
    801,
  ];
  const buffer = await buildTablePlanWorkbook({
    bookings: [],
    configuredZonePrices: {
      "golden-circle": 100,
      "middle-ring": 100,
      "private-booths": 100,
      "royal-balcony": 100,
    },
    customers: [],
    payments: [],
    show: {
      date: "2026-11-03",
      id: "show-dynamic-heading-regression",
      name: "Dynamic Heading Regression",
      time: "17:00:00",
      venue: "johannesburg",
    },
    tables: codes.map((code) =>
      table(`table-${code}`, String(code), null, {
        section:
          code < 100
            ? "private-booths"
            : code < 400
              ? "middle-ring"
              : code < 700
                ? "golden-circle"
                : "royal-balcony",
      }),
    ),
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");
  assert.ok(sheet);
  assert.equal(sheet.getRow(79).getCell(14).value, "FULL-PYT-CC");

  const headingRows = Array.from(
    { length: sheet.rowCount },
    (_, index) => sheet.getRow(index + 1),
  ).filter((row) => row.getCell(14).value === "FULL-PYT-CC");
  for (const headingRow of headingRows) {
    for (let column = 2; column <= 27; column += 1) {
      assert.equal(headingRow.getCell(column).fill.pattern, "solid");
      assert.equal(headingRow.getCell(column).fill.fgColor?.argb, "FFFFFF99");
    }
  }
});

test("Table Plan preserves authoritative original zone and price evidence", async () => {
  const moved = applyTablePlanOriginalEvidence(
    booking("moved", "MOVED", 4, "table-400", {
      notes: '__zingara_booking_meta__:{"pricePerPerson":1540,"zoneId":"middle-ring"}',
      section: "golden-circle",
    }),
    [{
      action: "booking.create",
      after_values: {
        guest_count: 4,
        notes: '__zingara_booking_meta__:{"pricePerPerson":1360,"zoneId":"middle-ring"}',
        section: "Middle Ring",
      },
      before_values: null,
      created_at: "2026-09-01T10:00:00Z",
      entity_id: "moved",
    }],
  );
  const corporate = applyTablePlanOriginalEvidence(
    booking("corporate-original", "CORP-ORIGINAL", 10, "table-200", {
      notes: '__zingara_booking_meta__:{"pricingProvenance":{"agreedPricePerPerson":1250}}',
      section: "middle-ring",
      zone_entitlements: [
        { pax: 6, zoneId: "middle-ring" },
        { pax: 4, zoneId: "golden-circle" },
      ],
    }),
    [],
  );
  const buffer = await buildTablePlanWorkbook({
    bookings: [moved, corporate],
    configuredZonePrices: {
      "golden-circle": 1_540,
      "middle-ring": 1_360,
      "private-booths": 1_440,
      "royal-balcony": 1_250,
    },
    customers: [customer("moved", "Moved Guest"), customer("corporate-original", "Corporate Original")],
    payments: [],
    show: {
      date: "2026-10-14",
      id: "show-history",
      name: "History Test",
      time: "17:00:00",
      venue: "johannesburg",
    },
    tables: [
      table("table-400", "400", "moved", { section: "golden-circle" }),
      table("table-200", "200", "corporate-original"),
      table("table-401", "401", "corporate-original", { section: "golden-circle" }),
    ],
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");
  assert.ok(sheet);
  const rows = Array.from({ length: sheet.rowCount }, (_, index) => sheet.getRow(index + 1));
  const movedRow = rows.find((row) => row.getCell(8).value === "MOVED");
  const corporateRow = rows.find((row) => row.getCell(8).value === "CORP-ORIGINAL");

  assert.equal(movedRow?.getCell(9).value, "Middle Ring");
  assert.equal(movedRow?.getCell(13).value, 1_360);
  assert.equal(movedRow?.getCell(13).numFmt, '"R" #,##0.00;[Red]"-R" #,##0.00;"R" 0.00');
  assert.equal(corporateRow?.getCell(9).value, "Middle Ring: 6; Golden Circle: 4");
  assert.equal(corporateRow?.getCell(13).value, 1_250);
});

test("Table Plan exports physical claims with singular booking totals", async () => {
  const bookings = [
    booking("one", "ONE", 4, "table-1", {
      notes: '__zingara_booking_meta__:{"depositPercentage":50,"paymentOption":"deposit"}',
    }),
    booking("two", "TWO", 10, "table-2"),
    booking("five", "FIVE", 30, "merged-five", {
      notes: "Birthday dinner | Final Dineplan source: workbook row 1 | Source fingerprint: abc",
    }),
    booking("temp", "TEMP", 2, "temp-1"),
    booking("queue", "QUEUE", 3, null),
    booking("released", "RELEASED", 2, "released-table"),
    booking("balcony", "BALCONY", 2, "table-800", {
      notes: "Balcony note",
      section: "royal-balcony",
    }),
  ];
  const tables = [
    table("table-1", "1", "one"),
    table("table-2", "2", "two"),
    table("table-10", "10", "two"),
    table("released-table", "11", null),
    table("temp-1", "TEMP-1", "temp", { is_physical: false }),
    table("table-800", "800", "balcony", { section: "royal-balcony" }),
    table("merged-five", "20+21+22+23+24", "five", {
      capacity: 30,
      is_physical: false,
      merged_from: ["table-20", "table-21", "table-22", "table-23", "table-24"],
    }),
    ...[20, 21, 22, 23, 24].map((code) =>
      table(`table-${code}`, String(code), null, {
        merged_parent_id: "merged-five",
        status: "disabled",
      }),
    ),
    ...[406, 500, 505, 506, 600].map((code) =>
      table(`table-${code}`, String(code), null, {
        section: "golden-circle",
      }),
    ),
  ];
  const customers = [
    customer("one", "Single Guest"),
    customer("two", "Two Table Guest"),
    customer("five", "Five Table Guest"),
    customer("temp", "Temporary Guest"),
    customer("queue", "Queue Guest"),
    customer("released", "Released Guest"),
    customer("balcony", "Balcony Guest"),
  ];
  const buffer = await buildTablePlanWorkbook({
    bookings,
    configuredZonePrices: {
      "golden-circle": 100,
      "middle-ring": 100,
      "private-booths": 100,
      "royal-balcony": 100,
    },
    customers,
    payments: [
      {
        amount: 500,
        booking_id: "two",
        method: "card",
        notes: null,
        payment_status: "deposit_paid",
        payment_type: "deposit",
      },
    ],
    show: {
      date: "2026-09-10",
      id: "show-1",
      name: "Test Show",
      time: "17:00:00",
      venue: "johannesburg",
    },
    tables,
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");
  const notes = workbook.getWorksheet("Notes");

  assert.ok(sheet);
  assert.ok(notes);
  const rows = Array.from({ length: sheet.rowCount }, (_, index) => sheet.getRow(index + 1));
  const bookingRows = rows.filter((row) => String(row.getCell(6).value ?? "").includes("Guest"));
  const tableCodes = rows
    .map((row) => String(row.getCell(2).value ?? ""))
    .filter((value) => /^(?:\d+|TEMP-1)$/.test(value));

  assert.deepEqual(tableCodes.slice(0, 4), ["1", "2", "10", "11"]);
  assert.deepEqual(
    tableCodes.filter((value) => ["20", "21", "22", "23", "24"].includes(value)),
    ["20", "21", "22", "23", "24"],
  );
  const rowForTable = (tableCode: string) =>
    rows.find((row) => String(row.getCell(2).value ?? "") === tableCode)!
      .number;
  const capacitySubtotals = rows.filter((row) => {
    const value = row.getCell(3).value;
    return (
      value &&
      typeof value === "object" &&
      "formula" in value &&
      /^SUM\(C\d+:C\d+\)$/.test(String(value.formula))
    );
  });
  const subtotalAfter = (rowNumber: number) =>
    capacitySubtotals.find((row) => row.number > rowNumber)!;
  const subtotal400 = subtotalAfter(rowForTable("406"));
  const subtotal500 = subtotalAfter(rowForTable("500"));
  const subtotal600 = subtotalAfter(rowForTable("600"));

  assert.ok(rowForTable("406") < subtotal400.number);
  assert.ok(subtotal400.number < rowForTable("500"));
  assert.ok(rowForTable("500") < rowForTable("505"));
  assert.ok(rowForTable("505") < rowForTable("506"));
  assert.ok(rowForTable("506") < subtotal500.number);
  assert.ok(subtotal500.number < rowForTable("600"));
  assert.ok(rowForTable("600") < subtotal600.number);
  assert.notEqual(subtotal400.number, subtotal500.number);
  assert.notEqual(subtotal500.number, subtotal600.number);
  assert.equal(cellNumber(subtotal400.getCell(3).value), 6);
  assert.equal(cellNumber(subtotal500.getCell(3).value), 18);
  assert.equal(cellNumber(subtotal600.getCell(3).value), 6);
  assert.equal(tableCodes.some((value) => value.includes("+")), false);
  for (const code of ["20", "21", "22", "23", "24"]) {
    assert.match(String(sheet.getRow(rowForTable(code)).getCell(10).value), /Merged table 20\+21\+22\+23\+24/);
  }
  assert.equal(
    bookingRows.filter((row) => row.getCell(6).value === "Single Guest").length,
    1,
  );
  assert.equal(
    bookingRows.filter((row) => row.getCell(6).value === "Two Table Guest").length,
    2,
  );
  assert.equal(
    bookingRows.filter((row) => row.getCell(6).value === "Five Table Guest").length,
    5,
  );
  assert.deepEqual(
    bookingRows
      .filter((row) => row.getCell(6).value === "Two Table Guest")
      .map((row) => cellNumber(row.getCell(4).value)),
    [6, 4],
  );
  assert.equal(
    bookingRows.reduce((total, row) => total + cellNumber(row.getCell(4).value), 0),
    53,
  );
  assert.equal(
    bookingRows
      .filter((row) => row.getCell(6).value === "Two Table Guest")
      .reduce((total, row) => total + cellNumber(row.getCell(15).value), 0),
    500,
  );
  const twoTableRows = bookingRows.filter(
    (row) => row.getCell(6).value === "Two Table Guest",
  );
  assert.deepEqual(
    Array.from({ length: 19 }, (_, index) => twoTableRows[1].getCell(7 + index).value),
    Array(19).fill(null),
  );
  assert.equal(
    bookingRows.find((row) => row.getCell(6).value === "Single Guest")
      ?.getCell(12).value,
    "Paid R200 · Outstanding R200",
  );
  assert.equal(twoTableRows[0].getCell(8).value, "TWO");
  assert.equal(twoTableRows[0].getCell(9).value, "Middle Ring");
  assert.equal(twoTableRows[0].getCell(10).value, null);
  assert.equal(twoTableRows[0].getCell(12).value, "Paid R500 · Outstanding R500");
  assert.match(String(twoTableRows[0].getCell(11).value), /^Deposit/);
  assert.equal(twoTableRows[1].getCell(8).value, null);
  assert.equal(twoTableRows[1].getCell(11).value, null);
  assert.equal(twoTableRows[1].getCell(12).value, null);
  const unknownMethodRow = bookingRows.find(
    (row) => row.getCell(6).value === "Single Guest",
  );
  assert.ok(unknownMethodRow);
  assert.deepEqual(
    [14, 15, 16, 17].map((column) => cellNumber(unknownMethodRow.getCell(column).value)),
    [0, 0, 0, 0],
  );
  assert.equal(cellNumber(unknownMethodRow.getCell(18).value), 200);
  assert.equal(sheet.getRow(3).getCell(10).value, "NOTES");
  assert.deepEqual(
    Array.from({ length: 9 }, (_, index) => sheet.getRow(3).getCell(5 + index).value),
    ["COMPANY", "BOOKER", "CONTACT", "BOOKING REF", "ORIGINAL ZONE", "NOTES", "PAYMENT SUMMARY", "PAYMENT BREAKDOWN", "ORIGINAL PRICE"],
  );
  assert.deepEqual(
    Array.from({ length: 14 }, (_, index) =>
      String(sheet.getRow(3).getCell(14 + index).value ?? "").trim(),
    ),
    [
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
    ],
  );
  assert.equal(sheet.getRow(3).getCell(19).value, "MEDIA");
  assert.equal(sheet.getRow(3).getCell(20).value, "TRADEX");
  assert.equal(sheet.getColumn(19).width, 12);
  assert.equal(sheet.getColumn(20).width, 12);
  assert.equal(sheet.columnCount, 29);
  assert.equal(sheet.getColumn(8).width, 15.28);
  assert.equal(sheet.getColumn(9).width, 24);
  assert.equal(sheet.getColumn(10).width, 48);
  assert.equal(sheet.getColumn(11).width, 38.86);
  assert.equal(sheet.getColumn(12).width, 53.55);
  assert.equal(sheet.getRow(3).getCell(11).numFmt, '"R "#,##0.00');
  assert.equal(sheet.getRow(3).getCell(11).border.right?.style, "medium");
  assert.equal(sheet.getRow(3).getCell(12).border.left?.style, "thin");
  assert.equal(sheet.getColumn(13).width, 18);
  assert.equal(
    rows.find((row) => row.getCell(2).value === "11")?.getCell(13).value,
    null,
  );
  assert.equal(
    rows.some(
      (row) =>
        row.getCell(2).value === "11" && row.getCell(6).value === "Released Guest",
    ),
    false,
  );
  assert.equal(
    bookingRows.filter((row) => row.getCell(6).value === "Released Guest")[0]
      ?.getCell(2).value,
    "UNASSIGNED",
  );
  assert.equal(
    bookingRows.filter((row) => row.getCell(6).value === "Queue Guest")[0]
      ?.getCell(2).value,
    "UNASSIGNED",
  );
  assert.equal(
    bookingRows.filter((row) => row.getCell(6).value === "Temporary Guest")[0]
      ?.getCell(2).value,
    "TEMP-1",
  );
  const noteText = notes.getSheetValues().flat(Infinity).join(" | ");
  assert.equal(notes.getCell("A1").value, "Table notes: 10 September 2026");
  assert.match(noteText, /Birthday dinner/);
  assert.match(noteText, /Balcony Guest.*Balcony note/);
  assert.doesNotMatch(noteText, /Dineplan|fingerprint/i);
  assert.doesNotMatch(
    workbook.worksheets.flatMap((worksheet) => worksheet.getSheetValues()).flat(Infinity).join(" | "),
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  );
  const tableTotalsRow = rows.find((row) => {
    const value = row.getCell(14).value;
    return value && typeof value === "object" && "formula" in value && /^SUM\(N4:N\d+\)$/.test(String(value.formula));
  });
  assert.ok(tableTotalsRow);
  assert.deepEqual(
    Array.from({ length: 13 }, (_, index) => {
      const value = tableTotalsRow.getCell(14 + index).value;
      return value && typeof value === "object" && "formula" in value
        ? String(value.formula).slice(0, 5)
        : "";
    }),
    Array(13).fill("SUM(N").map((value, index) => index === 0 ? value : `SUM(${String.fromCharCode(78 + index)}`),
  );
  const checklistPaxRow = rows.find((row) => row.getCell(6).value === "PAX COUNT");
  assert.ok(checklistPaxRow);
  assert.match(
    String((checklistPaxRow.getCell(10).value as ExcelJS.CellFormulaValue).formula),
    /^SUM\(D\d+\)$/,
  );
  assert.equal(checklistPaxRow.getCell(11).value, null);
  assert.ok(sheet.model.merges.some((merge) => /^F\d+:J\d+$/.test(merge)));
});

test("Table Plan keeps operational temporary tables whose codes resemble legacy placeholders", async () => {
  const buffer = await buildTablePlanWorkbook({
    bookings: [
      booking("temporary", "TEMPORARY", 6, "temporary-gc16", {
        booking_origin: "admin_staff",
        section: "golden-circle",
      }),
      booking("legacy", "LEGACY", 4, "legacy-gc1", {
        section: "golden-circle",
      }),
    ],
    configuredZonePrices: {
      "golden-circle": 100,
      "middle-ring": 100,
      "private-booths": 100,
      "royal-balcony": 100,
    },
    customers: [
      customer("temporary", "Temporary Guest"),
      customer("legacy", "Legacy Guest"),
    ],
    payments: [],
    show: {
      date: "2026-09-05",
      id: "show-temporary-placeholder-code",
      name: "Temporary Table Export Test",
      time: "17:00:00",
      venue: "johannesburg",
    },
    tables: [
      table("temporary-gc16", "GC16", "temporary", {
        availability_scope: "operational",
        capacity: 6,
        is_override: true,
        is_physical: false,
        section: "golden-circle",
      }),
      table("legacy-gc1", "GC1", null, {
        availability_scope: "public",
        capacity: 4,
        is_override: false,
        is_physical: false,
        section: "golden-circle",
      }),
    ],
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");

  assert.ok(sheet);
  const rows = Array.from(
    { length: sheet.rowCount },
    (_, index) => sheet.getRow(index + 1),
  );
  const temporaryRow = rows.find(
    (row) => String(row.getCell(2).value ?? "") === "GC16",
  );
  const legacyRow = rows.find(
    (row) => String(row.getCell(2).value ?? "") === "UNALLOCATED (GC1)",
  );

  assert.ok(temporaryRow);
  assert.equal(temporaryRow.getCell(3).value, 6);
  assert.equal(temporaryRow.getCell(4).value, 6);
  assert.equal(temporaryRow.getCell(6).value, "Temporary Guest");
  assert.equal(temporaryRow.getCell(8).value, "TEMPORARY");
  assert.ok(legacyRow);
  assert.equal(legacyRow.getCell(6).value, "Legacy Guest");
});

test("Table Plan applies Jacques's approved operational columns to every seating area", async () => {
  const fixtures = [
    { id: "booth", code: "1", section: "private-booths", status: "deposit_paid", paid: 550, outstanding: 1_430, expected: "Deposit" },
    { id: "full-one", code: "200", section: "middle-ring", status: "fully_paid", paid: 1_000, outstanding: 0, pax: 1, expected: "Full Payment for Show & Meal" },
    { id: "full-two", code: "201", section: "middle-ring", status: "fully_paid", paid: 2_000, outstanding: 0, pax: 2, expected: "Full Payment for Show & Meal" },
    { id: "full-four", code: "202", section: "middle-ring", status: "fully_paid", paid: 4_000, outstanding: 0, pax: 4, expected: "Full Payment for Show & Meal" },
    { id: "full-five", code: "203", section: "middle-ring", status: "fully_paid", paid: 5_000, outstanding: 0, pax: 5, expected: "Full Payment for Show & Meal" },
    { id: "full-six", code: "204", section: "middle-ring", status: "fully_paid", paid: 6_000, outstanding: 0, pax: 6, expected: "Full Payment for Show & Meal + Gratuity" },
    { id: "full-seven", code: "205", section: "middle-ring", status: "fully_paid", paid: 7_000, outstanding: 0, pax: 7, expected: "Full Payment for Show & Meal + Gratuity" },
    { id: "full-eight", code: "206", section: "middle-ring", status: "fully_paid", paid: 8_000, outstanding: 0, pax: 8, expected: "Full Payment for Show & Meal + Gratuity" },
    { id: "golden", code: "400", section: "golden-circle", status: "comp_vip", paid: 0, outstanding: 0, expected: "Complimentary, Dinner show comps, drinks and gratuity to be paid by client" },
    { id: "zero", code: "401", section: "golden-circle", status: "pending_payment", paid: 0, outstanding: 0, total: 0, expected: "Unpaid" },
    { id: "balcony", code: "800", section: "royal-balcony", status: "pending_payment", paid: 0, outstanding: 2_000, expected: "Unpaid" },
  ];
  const bookings = fixtures.map((fixture) => booking(
    fixture.id,
    `REF-${fixture.id.toUpperCase()}`,
    fixture.pax ?? 2,
    `table-${fixture.id}`,
    {
      amount_paid: fixture.paid,
      balance_outstanding: fixture.outstanding,
      booking_status: "confirmed",
      notes: `Operational note for ${fixture.id}`,
      payment_status: fixture.status,
      section: fixture.section,
      total_amount: fixture.total ?? fixture.paid + fixture.outstanding,
    },
  ));
  const customers = fixtures.map((fixture) => ({
    ...customer(fixture.id, `${fixture.id} Guest`),
    email: `${fixture.id}@private.example.com`,
  }));
  const tables = fixtures.map((fixture) => table(
    `table-${fixture.id}`,
    fixture.code,
    fixture.id,
    { capacity: Math.max(fixture.pax ?? 2, 6), section: fixture.section },
  ));
  const buffer = await buildTablePlanWorkbook({
    bookings,
    configuredZonePrices: {
      "golden-circle": 1_000,
      "middle-ring": 1_000,
      "private-booths": 1_000,
      "royal-balcony": 1_000,
    },
    customers,
    payments: [],
    show: {
      date: "2026-10-03",
      id: "show-approved-format",
      name: "Approved Format",
      time: "17:00:00",
      venue: "johannesburg",
    },
    tables,
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");

  assert.ok(sheet);
  for (const fixture of fixtures) {
    const row = Array.from({ length: sheet.rowCount }, (_, index) => sheet.getRow(index + 1))
      .find((candidate) => candidate.getCell(8).value === `REF-${fixture.id.toUpperCase()}`);
    assert.ok(row, fixture.id);
    assert.equal(
      row.getCell(10).value,
      `Operational note for ${fixture.id}`,
    );
    assert.ok(String(row.getCell(11).value).startsWith(fixture.expected));
    assert.doesNotMatch(String(row.getCell(11).value), /REF-|@|note/i);
    assert.match(String(row.getCell(12).value), /^Paid R/);
    assert.doesNotMatch(String(row.getCell(12).value), /Dinner show comps/);
    assert.match(String(row.getCell(7).value), /\+27110000000$/);
  }
  const workbookText = workbook.worksheets
    .flatMap((worksheet) => worksheet.getSheetValues())
    .flat(Infinity)
    .join(" | ");
  assert.doesNotMatch(workbookText, /private\.example\.com|@example\.com/i);
});

test("Table Plan emits one payment summary for a multi-zone Corporate booking", async () => {
  const corporateBooking = booking("corporate", "CORPORATE", 8, "table-200", {
    amount_paid: 2_000,
    balance_outstanding: 6_000,
    booking_origin: "admin_manual",
    company_id: "company-authoritative",
    company_name: "Older Company Snapshot",
    notes: '__zingara_booking_meta__:{"depositPercentage":25,"paymentOption":"deposit"}',
    total_amount: 8_000,
    zone_entitlements: [
      { pax: 4, zoneId: "middle-ring" },
      { pax: 4, zoneId: "golden-circle" },
    ],
  });
  const buffer = await buildTablePlanWorkbook({
    bookings: [corporateBooking],
    companies: [
      {
        id: "company-authoritative",
        legal_name: "Authoritative Company (Pty) Ltd",
        trading_name: "Authoritative Company",
      },
    ],
    configuredZonePrices: {
      "golden-circle": 1_000,
      "middle-ring": 1_000,
      "private-booths": 1_000,
      "royal-balcony": 1_000,
    },
    customers: [customer("corporate", "Corporate Guest")],
    payments: [],
    show: {
      date: "2026-09-10",
      id: "show-corporate",
      name: "Corporate Test Show",
      time: "17:00:00",
      venue: "johannesburg",
    },
    tables: [
      table("table-200", "200", "corporate"),
      table("table-400", "400", "corporate", {
        section: "golden-circle",
      }),
    ],
  });
  const workbook = new ExcelJS.Workbook();

  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");

  assert.ok(sheet);
  const rows = Array.from({ length: sheet.rowCount }, (_, index) =>
    sheet.getRow(index + 1),
  ).filter((row) => row.getCell(6).value === "Corporate Guest");

  assert.equal(rows.length, 2);
  assert.equal(rows[0].getCell(5).value, "Authoritative Company");
  assert.equal(rows[0].getCell(6).value, "Corporate Guest");
  assert.equal(
    rows.filter(
      (row) =>
        row.getCell(12).value ===
        "Paid R2,000 · Outstanding R6,000",
    ).length,
    1,
  );
  assert.equal(
    rows.filter((row) => String(row.getCell(11).value).startsWith("Deposit")).length,
    1,
  );
  assert.equal(rows.filter((row) => row.getCell(8).value == null).length, 1);
  assert.equal(rows.filter((row) => row.getCell(11).value == null).length, 1);
  assert.equal(rows.filter((row) => row.getCell(12).value == null).length, 1);
  assert.equal(
    rows.reduce((total, row) => total + cellNumber(row.getCell(4).value), 0),
    8,
  );
});

test("Table Plan labels an unallocated Full Show Buyout without inventing table allocations", async () => {
  const buyout = booking("buyout", "BUYOUT", 400, null, {
    amount_paid: 684_400,
    balance_outstanding: 0,
    booking_origin: "corporate",
    company_id: "company-vodacom",
    company_name: "Vodacom",
    notes: '__zingara_booking_meta__:{"operationalNotes":"R531000 (Ticket & Show) | R79650 (VAT) | R73750 (Gratuity) | 37 Strcitly halaal guests at R9250","serviceFeeAmount":73750}',
    payment_status: "fully_paid",
    section: "Full Show Buyout",
    service_fee: 73_750,
    subtotal_amount: 610_650,
    total_amount: 684_400,
  });
  const buffer = await buildTablePlanWorkbook({
    bookings: [buyout],
    companies: [
      {
        id: "company-vodacom",
        legal_name: "Vodacom (Pty) Ltd",
        trading_name: "Vodacom",
      },
    ],
    configuredZonePrices: {
      "golden-circle": 1_000,
      "middle-ring": 1_000,
      "private-booths": 1_000,
      "royal-balcony": 1_000,
    },
    customers: [customer("buyout", "Vodacom Booker")],
    payments: [],
    show: {
      date: "2026-11-06",
      id: "show-vodacom",
      name: "Vodacom Buyout",
      time: "17:00:00",
      venue: "johannesburg",
    },
    tables: [
      table("table-1", "1", null, { section: "private-booths" }),
      table("table-200", "200", null),
      table("table-400", "400", null, { section: "golden-circle" }),
      table("table-800", "800", null, { section: "royal-balcony" }),
      table("disabled-401", "401", null, {
        section: "golden-circle",
        status: "disabled",
      }),
    ],
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");
  assert.ok(sheet);

  const rows = Array.from({ length: sheet.rowCount }, (_, index) =>
    sheet.getRow(index + 1),
  );
  const operationalRows = ["1", "200", "400", "800"].map((tableCode) =>
    rows.find((row) => String(row.getCell(2).value ?? "") === tableCode),
  );
  assert.equal(operationalRows.every(Boolean), true);
  assert.deepEqual(
    operationalRows.map((row) => row?.getCell(5).value),
    ["Vodacom", "Vodacom", "Vodacom", "Vodacom"],
  );
  assert.deepEqual(
    operationalRows.map((row) => cellNumber(row!.getCell(4).value)),
    [0, 0, 0, 0],
  );
  assert.equal(
    operationalRows.filter((row) => row?.getCell(8).value === "BUYOUT").length,
    1,
  );
  assert.equal(
    operationalRows.filter(
      (row) =>
        row?.getCell(12).value ===
        [
          "Ticket & Show R531,000.00 · VAT R79,650.00",
          "Gratuity R73,750.00",
          "Total Paid R684,400.00 · Outstanding R0.00",
        ].join("\n"),
    ).length,
    1,
  );
  assert.equal(
    operationalRows.reduce(
      (total, row) => total + cellNumber(row!.getCell(28).value),
      0,
    ),
    684_400,
  );
  assert.equal(
    operationalRows.reduce(
      (total, row) => total + cellNumber(row!.getCell(29).value),
      0,
    ),
    0,
  );
  assert.equal(
    operationalRows.reduce(
      (total, row) => total + cellNumber(row!.getCell(24).value),
      0,
    ),
    73_750,
  );
  assert.equal(
    operationalRows.reduce(
      (total, row) => total + cellNumber(row!.getCell(22).value),
      0,
    ),
    37,
  );
  const disabledRow = rows.find(
    (row) => String(row.getCell(2).value ?? "") === "401",
  );
  assert.equal(disabledRow?.getCell(5).value, null);
  assert.match(String(disabledRow?.getCell(10).value ?? ""), /DISABLED/);
  assert.equal(sheet.getColumn(28).hidden, true);
  assert.equal(sheet.getColumn(29).hidden, true);

  const tableTotalsRow = rows.find((row) =>
    String((row.getCell(28).value as ExcelJS.CellFormulaValue | null)?.formula ?? "").startsWith("SUM(AB4:AB"),
  );
  assert.ok(tableTotalsRow);
  assert.equal(cellNumber(tableTotalsRow.getCell(28).value), 684_400);
  assert.equal(cellNumber(tableTotalsRow.getCell(29).value), 0);

  const totalFullPaidRow = rows.find(
    (row) => row.getCell(6).value === "TOTAL FULL-PAID AMOUNT",
  );
  const boxOfficeTotalRow = rows.find(
    (row) => row.getCell(6).value === "BOX 0FFICE TOTAL RECEIVED ",
  );
  const ticketGratuityRow = rows.find(
    (row) => row.getCell(6).value === "T/GRT-PAID ",
  );
  assert.equal(cellNumber(totalFullPaidRow?.getCell(10).value), 684_400);
  assert.equal(cellNumber(boxOfficeTotalRow?.getCell(10).value), 684_400);
  assert.equal(cellNumber(ticketGratuityRow?.getCell(10).value), 73_750);
});

test("Table Plan keeps operational notes and writes the exact COMP wording into Payment Summary", async () => {
  const buffer = await buildTablePlanWorkbook({
    bookings: [
      booking("comp-notes", "COMP-NOTES", 4, "table-400", {
        amount_paid: 0,
        balance_outstanding: 0,
        notes:
          '__zingara_booking_meta__:{"operationalNotes":"Comp guest note"}',
        payment_status: "comp_vip",
        section: "golden-circle",
        supplemental_operational_notes: [
          "Corporate special request",
          "Comp guest note",
        ],
        total_amount: 4_000,
      }),
    ],
    configuredZonePrices: {
      "golden-circle": 1_000,
      "middle-ring": 1_000,
      "private-booths": 1_000,
      "royal-balcony": 1_000,
    },
    customers: [customer("comp-notes", "Comp Guest")],
    payments: [],
    show: {
      date: "2026-10-29",
      id: "show-comp-notes",
      name: "COMP Notes Test",
      time: "17:00:00",
      venue: "cape-town",
    },
    tables: [
      table("table-400", "400", "comp-notes", {
        section: "golden-circle",
      }),
    ],
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");
  const notes = workbook.getWorksheet("Notes");

  assert.ok(sheet);
  assert.ok(notes);
  const row = Array.from({ length: sheet.rowCount }, (_, index) =>
    sheet.getRow(index + 1),
  ).find((candidate) => candidate.getCell(8).value === "COMP-NOTES");
  assert.ok(row);
  assert.equal(row.getCell(10).value, "Comp guest note | Corporate special request");
  assert.equal(row.getCell(12).value, "Paid R0 · Outstanding R0");
  assert.equal(
    row.getCell(11).value,
    "Complimentary, Dinner show comps, drinks and gratuity to be paid by client",
  );
  const noteText = notes.getSheetValues().flat(Infinity).join(" | ");
  assert.match(noteText, /Comp guest note \| Corporate special request/);
  assert.equal(noteText.match(/Comp guest note/g)?.length, 1);
});

test("Table Plan lets retained Dineplan evidence override damaged COMP classifications", async () => {
  const buffer = await buildTablePlanWorkbook({
    bookings: [
      booking("paid-standard", "PAID-STANDARD", 4, "table-200", {
        amount_paid: 0,
        balance_outstanding: 0,
        payment_status: "comp_vip",
        total_amount: 0,
      }),
      booking("paid-corporate", "PAID-CORPORATE", 8, "table-201", {
        amount_paid: 0,
        balance_outstanding: 0,
        booking_origin: "data_import",
        payment_status: "comp_vip",
        total_amount: 0,
      }),
      booking("genuine-comp", "GENUINE-COMP", 3, "table-202", {
        amount_paid: 0,
        balance_outstanding: 0,
        payment_status: "comp_vip",
        total_amount: 0,
      }),
    ],
    configuredZonePrices: {
      "golden-circle": 1_000,
      "middle-ring": 1_000,
      "private-booths": 1_000,
      "royal-balcony": 1_000,
    },
    customers: [
      customer("paid-standard", "Paid Standard"),
      customer("paid-corporate", "Paid Corporate"),
      customer("genuine-comp", "Genuine Comp"),
    ],
    legacyPaymentEvidence: [
      {
        booking_id: "paid-standard",
        complimentary: false,
        full_card_amount: 4_000,
        full_eft_amount: 0,
        pre_paid_card_amount: 0,
        pre_paid_eft_amount: 0,
        source_ticket_amount: 4_000,
      },
      {
        booking_id: "paid-corporate",
        complimentary: false,
        full_card_amount: 0,
        full_eft_amount: 8_000,
        pre_paid_card_amount: 0,
        pre_paid_eft_amount: 0,
        source_ticket_amount: 8_000,
      },
      {
        booking_id: "genuine-comp",
        complimentary: true,
        complimentary_amount: 1_650,
        full_card_amount: 0,
        full_eft_amount: 0,
        pre_paid_card_amount: 0,
        pre_paid_eft_amount: 0,
        source_ticket_amount: 0,
      },
    ],
    payments: [],
    show: {
      date: "2026-10-30",
      id: "show-dineplan-classification",
      name: "Dineplan Classification",
      time: "17:00:00",
      venue: "johannesburg",
    },
    tables: [
      table("table-200", "200", "paid-standard"),
      table("table-201", "201", "paid-corporate"),
      table("table-202", "202", "genuine-comp"),
    ],
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");
  assert.ok(sheet);
  const rows = Array.from({ length: sheet.rowCount }, (_, index) => sheet.getRow(index + 1));
  const paidStandard = rows.find((row) => row.getCell(8).value === "PAID-STANDARD");
  const paidCorporate = rows.find((row) => row.getCell(8).value === "PAID-CORPORATE");
  const genuineComp = rows.find((row) => row.getCell(8).value === "GENUINE-COMP");

  assert.match(String(paidStandard?.getCell(11).value), /^Full Payment for Show & Meal/);
  assert.equal(paidStandard?.getCell(14).value, 4_000);
  assert.equal(paidStandard?.getCell(21).value, 0);
  assert.equal(
    String(paidCorporate?.getCell(11).value).split("\n")[0],
    "Full Payment for Show & Meal + Gratuity",
  );
  assert.equal(paidCorporate?.getCell(17).value, 8_000);
  assert.equal(paidCorporate?.getCell(21).value, 0);
  assert.equal(
    genuineComp?.getCell(11).value,
    "Complimentary, Dinner show comps, drinks and gratuity to be paid by client",
  );
  assert.equal(genuineComp?.getCell(21).value, 1_650);
});

test("Table Plan places all R0 COMP cash-up values in distinct columns for both venues", async () => {
 for (const venue of ["johannesburg", "cape-town"]) {
  const buffer = await buildTablePlanWorkbook({
    bookings: [
      booking("standard", "STANDARD-COMP", 2, "table-399", {
        amount_paid: 0,
        balance_outstanding: 0,
        booking_origin: "admin_staff",
        notes:
          '__zingara_booking_meta__:{"agreedPriceSource":"complimentary","complimentaryCategory":"standard","depositPercentage":100,"paymentOption":"full"}',
        payment_status: "comp_vip",
        section: "golden-circle",
        total_amount: 0,
      }),
      booking("media", "MEDIA-COMP", 4, "table-400", {
        amount_paid: 0,
        balance_outstanding: 0,
        booking_origin: "admin_staff",
        notes:
          '__zingara_booking_meta__:{"agreedPriceSource":"complimentary","complimentaryCategory":"media","depositPercentage":100,"paymentOption":"full"}',
        payment_status: "comp_vip",
        section: "golden-circle",
        total_amount: 0,
      }),
      booking("tradex", "TRADEX-COMP", 3, "table-401", {
        amount_paid: 0,
        balance_outstanding: 0,
        booking_origin: "admin_staff",
        notes:
          '__zingara_booking_meta__:{"agreedPriceSource":"complimentary","complimentaryCategory":"tradex","depositPercentage":100,"paymentOption":"full"}',
        payment_status: "comp_vip",
        section: "golden-circle",
        total_amount: 0,
      }),
    ],
    configuredZonePrices: {
      "golden-circle": 1_000,
      "middle-ring": 1_000,
      "private-booths": 1_000,
      "royal-balcony": 1_000,
    },
    customers: [
      customer("standard", "Standard Guest"),
      customer("media", "Media Guest"),
      customer("tradex", "Tradex Guest"),
    ],
    payments: [],
    show: {
      date: "2026-11-05",
      id: "show-comp-categories",
      name: "COMP Categories",
      time: "17:00:00",
      venue,
    },
    tables: [
      table("table-399", "399", "standard", { section: "golden-circle" }),
      table("table-400", "400", "media", { section: "golden-circle" }),
      table("table-401", "401", "tradex", { section: "golden-circle" }),
    ],
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");
  assert.ok(sheet);
  const rows = Array.from({ length: sheet.rowCount }, (_, index) => sheet.getRow(index + 1));
  const standardRow = rows.find((row) => row.getCell(8).value === "STANDARD-COMP");
  const mediaRow = rows.find((row) => row.getCell(8).value === "MEDIA-COMP");
  const tradexRow = rows.find((row) => row.getCell(8).value === "TRADEX-COMP");
  assert.ok(standardRow);
  assert.ok(mediaRow);
  assert.ok(tradexRow);
  assert.equal(
    standardRow.getCell(11).value,
    "Complimentary, Dinner show comps, drinks and gratuity to be paid by client",
  );
  assert.equal(standardRow.getCell(19).value, 0);
  assert.equal(standardRow.getCell(20).value, 0);
  assert.equal(standardRow.getCell(21).value, 1_100);
  assert.equal(standardRow.getCell(18).value, 0);
  assert.equal(
    mediaRow.getCell(11).value,
    "Complimentary, Dinner show comps, drinks and gratuity to be paid by client",
  );
  assert.equal(mediaRow.getCell(19).value, 2_200);
  assert.equal(mediaRow.getCell(20).value, 0);
  assert.equal(mediaRow.getCell(21).value, 0);
  assert.equal(mediaRow.getCell(15).value, 0);
  assert.equal(mediaRow.getCell(18).value, 0);
  assert.equal(
    tradexRow.getCell(11).value,
    "Complimentary, Dinner show comps, drinks and gratuity to be paid by client",
  );
  assert.equal(tradexRow.getCell(19).value, 0);
  assert.equal(tradexRow.getCell(20).value, 1_650);
  assert.equal(tradexRow.getCell(21).value, 0);
  assert.equal(tradexRow.getCell(18).value, 0);
  assert.equal(sheet.getCell("F122").value, "MEDIA ");
  assert.equal(sheet.getCell("F123").value, "TRADEX");
  assert.equal(sheet.getCell("F124").value, "COMPS");
  assert.equal(cellNumber(sheet.getCell("J122").value), 2_200);
  assert.equal(cellNumber(sheet.getCell("J123").value), 1_650);
  assert.equal(cellNumber(sheet.getCell("J124").value), 1_100);
 }
});

test("Table Plan route remains batched and includes report-critical booking state", () => {
  const route = readFileSync(
    new URL("../../app/api/admin/analytics/table-plan/route.ts", import.meta.url),
    "utf8",
  );

  assert.match(route, /show_tables/);
  assert.match(route, /zone_entitlements/);
  assert.match(route, /applyTablePlanOriginalEvidence/);
  assert.match(route, /audit_events/);
  assert.match(route, /companies/);
  assert.match(route, /corporate_requests/);
  assert.match(route, /corporate_booking_operations/);
  assert.match(route, /company_id,company_name/);
  assert.match(route, /await Promise\.all\(\[/);
  assert.doesNotMatch(route, /\.not\("table_id",\s*"is",\s*null\)/);
});

test("Table Plan exports explicit custom meals, excluding delivery and financial lines", async () => {
  for (const venue of ["cape-town", "johannesburg"]) {
    const b = booking("custom-meal", "CUSTOM-MEAL", 6, "table-500", {
      notes: "__zingara_booking_meta__:" + JSON.stringify({ addons: [
        { id: "custom-meal", name: "Strictly Halaal Meal", kind: "custom", quantity: 2, price: 500, unitPrice: 250 },
        { id: "custom-kosher", name: "Kosher Meal", kind: "custom", quantity: 1, price: 500, unitPrice: 500 },
        { id: "custom-delivery", name: "Halaal Delivery", kind: "custom", quantity: 3, price: 500 },
        { id: "custom-charge", name: "Strictly Halaal financial charge", kind: "custom", quantity: 4, price: 500 },
      ] }),
    });
    const original = JSON.stringify(b);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await buildTablePlanWorkbook({
      bookings: [b], customers: [customer("custom-meal", "Custom Guest")], payments: [],
      configuredZonePrices: { "golden-circle": 100, "middle-ring": 100, "private-booths": 100, "royal-balcony": 100 },
      show: { date: "2026-12-20", id: "custom-show", name: "Show", time: "18:00:00", venue },
      tables: [table("table-500", "500", "custom-meal")],
    }));
    const sheet = workbook.getWorksheet("Table Plan")!;
    const row = Array.from({ length: sheet.rowCount }, (_, i) => sheet.getRow(i + 1)).find(r => r.getCell(8).value === "CUSTOM-MEAL")!;
    assert.equal(row.getCell(22).value, 2);
    assert.equal(row.getCell(23).value, 1);
    assert.equal(JSON.stringify(b), original);
  }
});

test("Table Plan exports authoritative dietary quantities without clearing yellow headings", async () => {
  const dietaryBooking = booking("dietary", "DIETARY", 4, "table-500", {
    dietary_requirements:
      "Vegetarian: 4, Vegan: 2, Strictly Halaal: 2, Kosher: 3",
    notes:
      '__zingara_booking_meta__:{"addons":[{"id":"dietary-strictly-halaal","kind":"catalogue","name":"Strictly Halaal","price":500,"quantity":2,"unitPrice":250},{"id":"dietary-kosher","kind":"catalogue","name":"Kosher","price":1500,"quantity":3,"unitPrice":500}]}',
    section: "golden-circle",
  });
  const buffer = await buildTablePlanWorkbook({
    bookings: [dietaryBooking],
    configuredZonePrices: {
      "golden-circle": 1_000,
      "middle-ring": 1_000,
      "private-booths": 1_000,
      "royal-balcony": 1_000,
    },
    customers: [customer("dietary", "Dietary Guest")],
    legacyPaymentEvidence: [{
      booking_id: "dietary",
      complimentary: false,
      full_card_amount: 0,
      full_eft_amount: 0,
      halaal_meals_amount: 999,
      kosher_meals_amount: 999,
      pre_paid_card_amount: 0,
      pre_paid_eft_amount: 0,
    }],
    payments: [],
    show: {
      date: "2026-11-10",
      id: "show-dietary",
      name: "Dietary Test",
      time: "19:30:00",
      venue: "johannesburg",
    },
    tables: [table("table-500", "500", "dietary", { section: "golden-circle" })],
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Table Plan");
  assert.ok(sheet);
  const dietaryRow = Array.from(
    { length: sheet.rowCount },
    (_, index) => sheet.getRow(index + 1),
  ).find((row) => row.getCell(8).value === "DIETARY");
  assert.ok(dietaryRow);
  assert.equal(dietaryRow.getCell(22).value, 2);
  assert.equal(dietaryRow.getCell(23).value, 3);
  assert.equal(dietaryRow.getCell(22).numFmt, "0");
  assert.equal(dietaryRow.getCell(23).numFmt, "0");
  const exportedDietarySummary = Array.from(
    { length: sheet.rowCount },
    (_, index) => sheet.getRow(index + 1),
  ).some((row) =>
    row.values.some((value) =>
      String(value ?? "").includes(
        "Vegetarian: 4, Vegan: 2, Strictly Halaal: 2, Kosher: 3",
      ),
    ),
  );
  assert.equal(exportedDietarySummary, true);
  const capeTownBuffer = await buildTablePlanWorkbook({
    bookings: [dietaryBooking],
    configuredZonePrices: {
      "golden-circle": 1_000,
      "middle-ring": 1_000,
      "private-booths": 1_000,
      "royal-balcony": 1_000,
    },
    customers: [customer("dietary", "Dietary Guest")],
    legacyPaymentEvidence: [],
    payments: [],
    show: {
      date: "2026-11-10",
      id: "show-dietary-cpt",
      name: "Dietary Test Cape Town",
      time: "18:00:00",
      venue: "cape-town",
    },
    tables: [table("table-500", "500", "dietary", { section: "golden-circle" })],
  });
  const capeTownWorkbook = new ExcelJS.Workbook();
  await capeTownWorkbook.xlsx.load(capeTownBuffer);
  const capeTownSheet = capeTownWorkbook.getWorksheet("Table Plan");
  assert.ok(capeTownSheet);
  const capeTownDietaryRow = Array.from(
    { length: capeTownSheet.rowCount },
    (_, index) => capeTownSheet.getRow(index + 1),
  ).find((row) => row.getCell(8).value === "DIETARY");
  assert.ok(capeTownDietaryRow);
  assert.equal(capeTownDietaryRow.getCell(22).value, 2);
  assert.equal(capeTownDietaryRow.getCell(23).value, 3);
  const headingRows = Array.from(
    { length: sheet.rowCount },
    (_, index) => sheet.getRow(index + 1),
  ).filter((row) => row.getCell(14).value === "FULL-PYT-CC");
  assert.ok(headingRows.length > 1);
  for (const headingRow of headingRows) {
    for (let column = 2; column <= 27; column += 1) {
      assert.equal(headingRow.getCell(column).fill.pattern, "solid");
      assert.equal(headingRow.getCell(column).fill.fgColor?.argb, "FFFFFF99");
    }
  }
});
