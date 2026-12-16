import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  corporateChecklistItems,
  createEmptyCorporateBookingOperations,
  getCorporateOperationsReadiness,
  normalizeCorporateBookingOperations,
} from "./corporateBookingOperations";
import {
  buildCorporateOperationsPdf,
  resolveCorporateBookingCreator,
  type CorporateOperationsContext,
} from "./corporateBookingOperationsServer";

const root = process.cwd();
const migrationPath = `${root}/supabase/migrations/20260928230000_phase_42_corporate_operations_briefs.sql`;
const apiPath = `${root}/src/app/api/admin/corporate-booking-operations/route.ts`;
const panelPath = `${root}/src/app/admin/CorporateBookingOperationsPanel.tsx`;
const adminPath = `${root}/src/app/admin/page.tsx`;

function readyOperations() {
  const operations = createEmptyCorporateBookingOperations();
  operations.eventRequirements = "Welcome drinks and speeches";
  operations.runningOrder = "17:00 arrival\n19:00 show";
  operations.dietaryNotes = "Strict Halaal x2";
  operations.accessibilityNotes = "None";
  operations.gratuityAllocation = "Waiters 9; runners 6; bar 10";
  operations.wristbandDetails = "Orange";
  operations.barServicePlan = "limited";
  operations.operationalBarLimit = 12_000;
  operations.alcoholRestrictions = "No top-shelf alcohol";
  operations.settlementContact = "Richard Osborne";
  for (const item of corporateChecklistItems) {
    operations.checklist[item.id] = { note: "", status: "complete" };
  }
  return operations;
}

function context(): CorporateOperationsContext {
  return {
    bookingId: "booking-1",
    location: "Johannesburg",
    operations: readyOperations(),
    snapshot: {
      addOns: [],
      amountPaid: 42_080,
      barGratuityAmount: 0,
      barTabAmount: 0,
      bookingFeeAmount: 10,
      bookedThrough: "Michael Davis",
      bookingReference: "ZNG-CORP01",
      companyName: "MCT Telecommunications (Pty) Ltd",
      dietaryRequirements: ["Strict Halaal"],
      eventName: "Client function",
      guestCount: 24,
      organiserName: "Lisl Whytock",
      organiserEmail: "lisl@example.com",
      organiserPhone: "+27000000000",
      outstandingAmount: 0,
      paymentStatus: "Fully Paid",
      seating: "Golden Circle 24",
      showDate: "2026-09-04",
      showTime: "17:00",
      tableSummary: "Floor assignment required",
      ticketGratuityAmount: 4_620,
      ticketValue: 36_930,
      totalAmount: 42_080,
      venue: "Johannesburg",
    },
  };
}

test("empty operations are not ready", () => {
  const readiness = getCorporateOperationsReadiness(createEmptyCorporateBookingOperations());
  assert.equal(readiness.function.ready, false);
  assert.equal(readiness.bar.ready, false);
  assert.equal(readiness.checklist.ready, false);
});

test("complete operations resolve all three readiness states", () => {
  const readiness = getCorporateOperationsReadiness(readyOperations());
  assert.equal(readiness.function.ready, true);
  assert.equal(readiness.bar.ready, true);
  assert.equal(readiness.checklist.ready, true);
});

test("readiness does not inspect booking payment, confirmation or table state", () => {
  const source = getCorporateOperationsReadiness.toString();
  assert.doesNotMatch(source, /amountPaid|paymentStatus|tableSummary/);
});

test("limited bar service requires a positive operational limit", () => {
  const operations = readyOperations();
  operations.operationalBarLimit = null;
  assert.equal(getCorporateOperationsReadiness(operations).bar.ready, false);
});

test("no-bar-tab service does not require settlement contact or limit", () => {
  const operations = readyOperations();
  operations.barServicePlan = "no-bar-tab";
  operations.operationalBarLimit = null;
  operations.settlementContact = "";
  assert.equal(getCorporateOperationsReadiness(operations).bar.ready, true);
});

test("open bar service requires a settlement contact", () => {
  const operations = readyOperations();
  operations.barServicePlan = "open";
  operations.settlementContact = "";
  assert.equal(getCorporateOperationsReadiness(operations).bar.ready, false);
});

test("checklist completion accepts not-applicable as reviewed", () => {
  const operations = readyOperations();
  operations.checklist["bar-tab-arranged"].status = "not-applicable";
  assert.equal(getCorporateOperationsReadiness(operations).checklist.ready, true);
});

test("one needs-attention checklist item keeps checklist incomplete", () => {
  const operations = readyOperations();
  operations.checklist.accessibility.status = "needs-attention";
  assert.equal(getCorporateOperationsReadiness(operations).checklist.completed, 8);
});

test("all nine source checklist decisions are represented", () => {
  assert.equal(corporateChecklistItems.length, 9);
  assert.deepEqual(corporateChecklistItems.map((item) => item.id), [
    "payment-full", "bar-tab-arranged", "bar-limit-specified", "religious-dietary",
    "general-dietary", "accessibility", "follow-up", "departments-informed",
    "function-sheet-accurate",
  ]);
});

test("normalization trims operational text", () => {
  assert.equal(normalizeCorporateBookingOperations({ runningOrder: "  Arrival  " }).runningOrder, "Arrival");
});

test("normalization limits untrusted long text", () => {
  assert.equal(normalizeCorporateBookingOperations({ runningOrder: "x".repeat(5000) }).runningOrder.length, 4000);
});

test("normalization rejects negative bar limits", () => {
  assert.equal(normalizeCorporateBookingOperations({ operationalBarLimit: -1 }).operationalBarLimit, null);
});

test("normalization rounds bar limits to cents", () => {
  assert.equal(normalizeCorporateBookingOperations({ operationalBarLimit: 12.345 }).operationalBarLimit, 12.35);
});

test("normalization rejects unknown bar service plans", () => {
  assert.equal(normalizeCorporateBookingOperations({ barServicePlan: "free" }).barServicePlan, "not-confirmed");
});

test("normalization rejects unknown checklist status", () => {
  const operations = normalizeCorporateBookingOperations({ checklist: { "payment-full": { status: "maybe" } } });
  assert.equal(operations.checklist["payment-full"].status, "needs-attention");
});

test("function PDF uses booking-derived identity and financial values", () => {
  const pdf = new TextDecoder("latin1").decode(buildCorporateOperationsPdf("function-brief", context()));
  assert.match(pdf, /MCT Telecommunications/);
  assert.match(pdf, /ZNG-CORP01/);
  assert.match(pdf, /R42,080.00/);
  assert.match(pdf, /Payments received/);
  assert.match(pdf, /Total booking obligation/);
  assert.match(pdf, /Outstanding balance/);
  assert.match(pdf, /Tickets/);
  assert.match(pdf, /Show gratuity paid/);
});

test("function PDF separates Bar Tab and its collected gratuity", () => {
  const booking = context();
  booking.snapshot.addOns = [{
    amount: 2900,
    description: "Pre-authorised",
    gratuityPaid: 362.5,
    name: "Bar Tab",
    quantity: 1,
  }];
  booking.snapshot.barGratuityAmount = 362.5;
  booking.snapshot.barTabAmount = 2900;
  const pdf = new TextDecoder("latin1").decode(
    buildCorporateOperationsPdf("function-brief", booking),
  );
  assert.match(pdf, /Bar Tab/);
  assert.match(pdf, /R2,900.00/);
  assert.match(pdf, /R362.50/);
});

test("unpaid Buyout Function Brief exposes package, VAT, charged gratuity and exact balance", () => {
  const booking = context();
  booking.operations = createEmptyCorporateBookingOperations();
  Object.assign(booking.snapshot, {
    packageName: "The Grand Society", packageBaseAmount: 742500, vatAmount: 111375,
    chargedGratuityAmount: 92812.50, ticketGratuityAmount: 0, barGratuityAmount: 0,
    amountPaid: 0, outstandingAmount: 946687.50, totalAmount: 946687.50,
    ticketValue: 853875, bookingFeeAmount: 0,
  });
  const pdf = new TextDecoder("latin1").decode(buildCorporateOperationsPdf("function-brief", booking));
  assert.match(pdf, /The Grand Society/);
  assert.match(pdf, /R742,500.00/);
  for (const value of ["VAT", "R111,375.00", "Gratuity charged", "R92,812.50", "Payments received", "R0.00", "Total booking obligation", "Outstanding balance", "R946,687.50"]) assert.ok(pdf.includes(value), value);
  assert.match(pdf, /\/Count 2/);
});

test("unknown VAT is explicit and financial/add-on overflow is preserved on existing continuation pages", () => {
  const booking = context();
  booking.snapshot.addOns = Array.from({ length: 12 }, (_, i) => ({
    name: `Additional service ${i + 1}`, amount: 100 + i, quantity: 2,
    description: "Approved delivery arrangement", gratuityPaid: 0,
  }));
  const pdf = new TextDecoder("latin1").decode(buildCorporateOperationsPdf("function-brief", booking));
  assert.match(pdf, /VAT: not separately recorded/);
  assert.match(pdf, /Additional service 12/);
  assert.match(pdf, /Financial summary/);
});

test("bar PDF distinguishes operational limit from accounting Bar Tab", () => {
  const pdf = new TextDecoder("latin1").decode(buildCorporateOperationsPdf("bar-brief", context()));
  assert.match(pdf, /R12,000.00 Bar Limit/);
  assert.doesNotMatch(pdf, /Bar tab paid/);
});

test("checklist PDF includes the original operational questions and sign-off fields", () => {
  const pdf = new TextDecoder("latin1").decode(buildCorporateOperationsPdf("checklist", context()));
  assert.match(pdf, /Has full payment been received/);
  assert.match(pdf, /Has a bar tab been arranged and paid for/);
  assert.match(pdf, /strict Halaal or Kosher requirements/);
  assert.match(pdf, /Employee Signature/);
  assert.match(pdf, /Manager Signature/);
});

test("PDFs are valid PDF documents", () => {
  for (const kind of ["function-brief", "bar-brief", "checklist"] as const) {
    const pdf = buildCorporateOperationsPdf(kind, context());
    assert.equal(new TextDecoder().decode(pdf.slice(0, 8)), "%PDF-1.4");
    assert.ok(pdf.length > 1_000);
  }
});

test("long operational notes continue without clipping or dropping later sections", () => {
  const longContext = context();
  longContext.operations.runningOrder = "Extended running order detail ".repeat(180);
  longContext.operations.specialRequests = "Special request detail ".repeat(120);
  longContext.operations.dietaryNotes = "Dietary detail ".repeat(120);
  const pdf = new TextDecoder("latin1").decode(buildCorporateOperationsPdf("function-brief", longContext));
  const count = /\/Count (\d+)/.exec(pdf);
  assert.ok(count);
  assert.ok(Number(count[1]) > 2);
  assert.match(pdf, /Special Requests/);
  assert.match(pdf, /Dietaries and Allergies/);
});

test("Function Brief itemises saved allocations without duplicating reconciliation prose", () => {
  const booking = context();
  Object.assign(booking.snapshot, { ticketValue: 61920, ticketGratuityAmount: 7740,
    barTabAmount: 21500, barGratuityAmount: 2500, totalAmount: 93660, amountPaid: 93660,
    bookingFeeAmount: 0, outstandingAmount: 0,
    reductionSummary: "Guest reduction: redundant financial reconciliation paragraph.",
    financialAllocation: { otherAmount: 2500, forfeitedAmount: 0, gratuityForfeitedAmount: 0,
      refundReviewAmount: 0, gratuityReviewAmount: 0 } });
  const before = JSON.stringify(booking);
  const pdf = new TextDecoder("latin1").decode(buildCorporateOperationsPdf("function-brief", booking));
  for (const value of ["R61,920.00", "R7,740.00", "R21,500.00", "R2,500.00", "R93,660.00", "R10,240.00"]) assert.ok(pdf.includes(value), value);
  assert.doesNotMatch(pdf, /Guest reduction:|1 1 0 rg/);
  assert.equal(JSON.stringify(booking), before);
});

test("Function Brief exact repeated instructions appear once and long tokens fit", () => {
  const booking = context();
  const instruction = "Keep the accessible route clear throughout the evening.";
  booking.operations.runningOrder = instruction;
  booking.operations.functionNotes = instruction + "\n" + "W".repeat(600) + "\nFINAL-OPERATIONAL-INSTRUCTION";
  const pdf = new TextDecoder("latin1").decode(buildCorporateOperationsPdf("function-brief", booking));
  assert.equal(pdf.split(instruction).length - 1, 1);
  assert.match(pdf, /FINAL-OPERATIONAL-INSTRUCTION/);
  assert.doesNotMatch(pdf, /W{100}/);
  assert.match(pdf, /Page 1 of/);
});

test("missing operational details stay blank rather than inventing placeholders", () => {
  const emptyContext = context();
  emptyContext.operations = createEmptyCorporateBookingOperations();
  emptyContext.snapshot.bookedThrough = "Not recorded";
  emptyContext.snapshot.tableSummary = "Floor assignment required";
  const barPdf = new TextDecoder("latin1").decode(buildCorporateOperationsPdf("bar-brief", emptyContext));
  assert.doesNotMatch(barPdf, /Not recorded|Floor assignment required|None recorded/);
});

test("each operational PDF retains the exact booking reference", () => {
  const pdf = new TextDecoder("latin1").decode(buildCorporateOperationsPdf("function-brief", context()));
  assert.match(pdf, /ZNG-CORP01/);
});

test("Booked through resolves from immutable booking creator evidence", () => {
  assert.equal(resolveCorporateBookingCreator({
    auditEvents: [{
      action: "booking.create",
      actor_name: "Michael Davis",
      actor_staff_profile_id: "creator-1",
      outcome: "success",
    }],
    createdByStaffId: "creator-1",
    creatorName: "Michael Davis",
  }), "Michael Davis");
});

test("Booked through never falls back to a later unrelated actor", () => {
  assert.equal(resolveCorporateBookingCreator({
    auditEvents: [{
      action: "booking.create",
      actor_name: "Later Editor",
      actor_staff_profile_id: "editor-2",
      outcome: "success",
    }],
    createdByStaffId: "creator-1",
    creatorName: null,
  }), "Not recorded");
});

test("database stores only operational fields beside booking id", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.doesNotMatch(sql, /company_name|guest_count|show_date|amount_paid|total_amount/);
  assert.match(sql, /booking_id uuid primary key references public\.bookings/);
});

test("database record is one-to-one with the booking", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /booking_id uuid primary key/);
});

test("save requires Corporate booking provenance", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /booking_source <> 'corporate-direct'/);
  assert.match(sql, /NOT_CORPORATE_BOOKING/);
});

test("save is revision protected", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /p_expected_revision/);
  assert.match(sql, /OPERATIONS_CHANGED/);
});

test("save and immutable audit occur in one database function", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /insert into public\.corporate_booking_operations[\s\S]*insert into public\.audit_events/);
});

test("service-only data access is enforced", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /revoke all on public\.corporate_booking_operations from public, anon, authenticated/);
  assert.match(sql, /grant execute[\s\S]*to service_role/);
});

test("API requires active staff and booking management permission", async () => {
  const api = await readFile(apiPath, "utf8");
  assert.match(api, /requireActiveStaff\(request\)/);
  assert.match(api, /bookings:manage/);
});

test("API applies venue scope", async () => {
  const api = await readFile(apiPath, "utf8");
  assert.match(api, /normalizeStaffVenueScope/);
  assert.match(api, /outside your assigned location/);
});

test("exports are private and never cached", async () => {
  const api = await readFile(apiPath, "utf8");
  assert.match(api, /private, no-store/);
  assert.match(api, /application\/pdf/);
});

test("all three PDFs are routed through one live context loader", async () => {
  const api = await readFile(apiPath, "utf8");
  assert.match(api, /loadCorporateOperationsContext/);
  assert.match(api, /buildCorporateOperationsPdf\(document, context\)/);
});

test("panel is Corporate-only and lazy within Booking Details", async () => {
  const admin = await readFile(adminPath, "utf8");
  assert.match(admin, /isCorporateBooking && \(\s*<CorporateBookingOperationsPanel/);
  assert.match(admin, /bookingReference=\{booking\.reference\}/);
});

test("panel does not add polling or an Admin boot request", async () => {
  const panel = await readFile(panelPath, "utf8");
  assert.doesNotMatch(panel, /setInterval|setTimeout|poll/);
  assert.match(panel, /useEffect[\s\S]*getCorporateBookingOperations\(props\.bookingReference\)/);
});

test("panel exposes all three source documents", async () => {
  const panel = await readFile(panelPath, "utf8");
  assert.match(panel, /Function Brief/);
  assert.match(panel, /Bar Brief/);
  assert.match(panel, /Checklist/);
});

test("panel has no communication or automatic email action", async () => {
  const panel = await readFile(panelPath, "utf8");
  assert.doesNotMatch(panel, /sendEmail|communication|mailer|recipient/i);
});

test("accounting Bar Tab remains read-only in the operational editor", async () => {
  const panel = await readFile(panelPath, "utf8");
  assert.match(panel, /Accounting Bar Tab remains derived from the booking/);
  assert.doesNotMatch(panel, /update\("barTabAmount"/);
});

test("approved selectable-text renderer powers Xero and Corporate PDFs", async () => {
  const [xeroWorkspace, server, corporatePdf, xeroPdf] = await Promise.all([
    readFile(`${root}/src/app/admin/XeroWorkspace.tsx`, "utf8"),
    readFile(`${root}/src/lib/corporateBookingOperationsServer.ts`, "utf8"),
    readFile(`${root}/src/lib/corporateBookingOperationsPdf.ts`, "utf8"),
    readFile(`${root}/src/lib/xero/documentPdf.ts`, "utf8"),
  ]);
  assert.match(xeroWorkspace, /createXeroDocumentPdf/);
  assert.match(xeroPdf, /export function createXeroDocumentPdf[\s\S]*return buildPdf/);
  assert.match(xeroPdf, /export function buildZingaraDocumentPdf[\s\S]*return buildPdf/);
  assert.match(server, /buildCorporateOperationalPdf/);
  assert.match(corporatePdf, /ZingaraDocumentCanvas/);
  assert.match(corporatePdf, /buildZingaraDocumentPdf/);
});

test("Table Plan and payment source files are untouched by the feature", async () => {
  const status = await readFile(`${root}/src/lib/exports/tablePlanFinance.ts`, "utf8");
  assert.match(status, /barTabPaidAmount/);
  assert.doesNotMatch(status, /corporate_booking_operations/);
});
