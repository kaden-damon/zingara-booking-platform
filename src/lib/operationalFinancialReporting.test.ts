import assert from "node:assert/strict";
import test from "node:test";
import { getOperationalFinancialProjection } from "./bookingAddons.ts";
import { resolveCorporateFunctionBriefFinancials } from "./corporateFunctionBriefFinancials.ts";
import { calculateTablePlanFinancialBreakdown } from "./exports/tablePlanFinance.ts";
import { buildBoxOfficeFinancialReport } from "./boxOfficeFinancialReport.ts";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { getBookingFeeAmount } from "./bookingFees.ts";
import { calculateSavedBookingDeposit, resolveBookingOutstandingBalance } from "./paymentControls.ts";
import { readReductionAllocation } from "./guestReductionPolicy.ts";
import { parseBookingMetadata } from "./payment-links/customerPaymentLinks.ts";
import { getPersistedBookingFeeAmount } from "./bookingFees.ts";
import { buildAuthoritativeBookingInvoiceDraft } from "./xero/bookingInvoice.ts";
import { calculateXeroDocumentTotals } from "./xero/documentMath.ts";

const components = { ticketAmount: 50000, gratuityAmount: 6250, otherAmount: 23625,
  barTabAmount: 0, barGratuityAmount: 2625, discountAmount: 0, forfeitedAmount: 0,
  gratuityForfeitedAmount: 0, refundReviewAmount: 0, gratuityReviewAmount: 0 };
const metadata = { operationalFinancialAgreement: components, addons: [{ id: "corporate-bar-tab",
  kind: "catalogue" as const, name: "Bar Tab", price: 21000, quantity: 1, unitPrice: 21000, pricingType: "priced" as const }] };
const notes = (m: unknown) => "__zingara_booking_meta__:" + JSON.stringify(m);
const input = { addonsTotal: 21000, amountPaid: 79875, bookingOrigin: "corporate", bookingStatus: "confirmed",
  discountAmount: 0, notes: notes(metadata), paymentStatus: "fully_paid", serviceFee: 6250, subtotalAmount: 73625, totalAmount: 79875 };

test("partially paid Table Plans retain saved ticket obligations separately from charged gratuity", () => {
  for (const bookingOrigin of ["customer_public", "corporate", "data_import"]) {
    const projection = getOperationalFinancialProjection({ operationalFinancialAgreement: {
      ...components, ticketAmount: 6160, gratuityAmount: 770.22, otherAmount: 0, barGratuityAmount: 0,
    } }, 6930.22);
    const f = calculateTablePlanFinancialBreakdown({ operationalProjection: projection, bookingOrigin,
      confirmedPaidAmount: 4950, guestCount: 4, paymentStatus: "deposit_paid", totalAmount: 6930.22 }, []);
    assert.equal(f.ticketObligation, 6160);
    assert.equal(f.methodUnknownPaid, 4950);
    assert.equal(f.ticketGratuityAmount, 0);
    assert.equal(f.toPay, 1980.22);
  }
});

test("unknown attendance pricing never hides an authorised manual financial editor", () => {
  const source = readFileSync("src/app/api/admin/bookings/reconciliation/route.ts", "utf8");
  assert.match(source, /financialComponents: financialAuthority \? agreed\?\.components/);
  assert.doesNotMatch(source, /financialAuthority && !reductionBasis\.preserveFinancials/);
  const page = readFileSync("src/app/admin/page.tsx", "utf8");
  assert.equal((page.match(/void openFinancialReconciliation\(booking\)/g) ?? []).length, 1);
  const overview = page.slice(page.indexOf('<summary className="cursor-pointer font-semibold text-zinc-300">Full price breakdown'), page.indexOf('<BookingDocumentsSection'));
  assert.match(overview, /canReconcileBookings/);
  assert.match(overview, /Edit Agreed Price/);
  assert.match(overview, /disabled=\{bookingIsReadOnly/);
});

test("Corporate conversion preserves reviewed components rather than labelling the whole total tickets", () => {
  const path = "src/app/api/admin/corporate-requests/convert/route.ts", source = readFileSync(path, "utf8");
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  let expression: ts.Expression | undefined;
  function visit(n: ts.Node) { if (ts.isVariableDeclaration(n) && n.name.getText(ast) === "booking") expression = n.initializer; ts.forEachChild(n, visit); }
  visit(ast); assert.ok(expression);
  for (const additionalAmount of [0, 800]) {
    const financialReconciliation = { ticketObligation: 36960, gratuityAmount: 4620, additionalAmount,
      totalObligation: 41580 + additionalAmount, amountPaid: 41580 + additionalAmount, outstandingAmount: 0, paymentMethod: "EFT" };
    const context = { exports: {} as { booking?: { subtotalPrice: number; serviceFeeAmount: number; addonsTotal: number; pricePerPerson: number; totalPrice: number } }, financialReconciliation,
      reconciledPaymentStatus: "fully-paid", reconciledPaymentBasis: "invoice-paid", authoritativeClientBooking: { partySize: 24, serviceFeeAmount: 0, addonsTotal: 0 } };
    runInNewContext(ts.transpileModule("exports.booking=" + expression.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, context);
    const b = context.exports.booking!;
    assert.equal(b.serviceFeeAmount, 4620); assert.equal(b.addonsTotal, additionalAmount);
    assert.equal(b.subtotalPrice - b.addonsTotal, 36960); assert.equal(b.pricePerPerson, 1540);
    assert.equal(b.totalPrice, 41580 + additionalAmount);
  }
});

test("Maureen: corrected saved agreement agrees across reporting readers without interpreting notes", () => {
  const c = { ...components, ticketAmount: 36960, gratuityAmount: 4620, otherAmount: 0, barGratuityAmount: 0 };
  const m = { operationalFinancialAgreement: c, addons: [] };
  const f = resolveCorporateFunctionBriefFinancials({ ...input, subtotalAmount: 36960, serviceFee: 4620,
    addonsTotal: 0, totalAmount: 41580, amountPaid: 41580, notes: notes(m) });
  assert.equal(f.ticketValue, 36960); assert.equal(f.ticketGratuityPaid, 4620);
  assert.equal(f.barGratuityPaid, 0); assert.equal(f.barTabAmount, 0); assert.equal(f.bookingFeeAmount, 0);
  const table = calculateTablePlanFinancialBreakdown({ confirmedPaidAmount: 41580, guestCount: 24,
    totalAmount: 41580, paymentStatus: "fully_paid", operationalProjection: getOperationalFinancialProjection(m, 41580) }, []);
  assert.equal(table.ticketObligation, 36960); assert.equal(table.ticketGratuityAmount, 4620);
  const unchanged = resolveCorporateFunctionBriefFinancials({ ...input, subtotalAmount: 41580, serviceFee: 0,
    addonsTotal: 0, totalAmount: 41580, amountPaid: 41580, notes: notes({ operationalNotes: "R4620 paid in gratuity." }) });
  assert.equal(unchanged.ticketGratuityPaid, 0, "notes are evidence to review, not an automatic calculation");
});

test("new invoice drafts share saved ticket and separate gratuity components without changing issued documents", () => {
  for (const discount of [0, 100]) {
    const m = { ...metadata, operationalFinancialAgreement: { ...components, discountAmount: discount } };
    const draft = buildAuthoritativeBookingInvoiceDraft({ ...input, totalAmount: 79875 - discount,
      bookingReference: "SYNTHETIC", bookingNotes: notes(m), bookingFeeAmount: 10, revenueCategory: "corporate" });
    assert.equal(calculateXeroDocumentTotals(draft.lines, "inclusive").totalCents, (79875 - discount) * 100);
    assert.deepEqual(draft.lines.filter(l => l.mappingCategory === "gratuity").map(l => l.unitPrice), ["6250.00", "2625.00"]);
    assert.equal(draft.lines.find(l => l.mappingCategory === "corporate")?.unitPrice, "50000.00");
    assert.equal(draft.lines.some(l => l.mappingCategory === "booking_fee"), false);
  }
});

test("Vineyard: current saved show and drinks gratuities are separate, never inferred twice", () => {
  const f = resolveCorporateFunctionBriefFinancials(input);
  assert.equal(f.ticketValue, 50000); assert.equal(f.ticketGratuityPaid, 6250);
  assert.equal(f.barTabAmount, 21000); assert.equal(f.barGratuityPaid, 2625);
  assert.equal(f.chargedGratuityAmount, 8875);
  assert.equal(f.ticketValue + f.ticketGratuityPaid + f.barTabAmount + f.barGratuityPaid, 79875);
});

test("Table Plan uses the same saved components, not an old catalogue or imported price", () => {
  const f = calculateTablePlanFinancialBreakdown({ confirmedPaidAmount: 79875, guestCount: 40,
    totalAmount: 79875, paymentStatus: "fully_paid", operationalProjection: getOperationalFinancialProjection(metadata, 79875) }, []);
  assert.equal(f.ticketObligation, 50000); assert.equal(f.ticketGratuityAmount, 6250);
  assert.equal(f.barTabPaidAmount, 21000); assert.equal(f.barGratuityAmount, 2625);
  assert.equal(f.totalPaid, 50000); assert.equal(f.toPay, 0);
});

test("explicit zero drinks gratuity is respected rather than inferred at 12.5 percent", () => {
  const m = { ...metadata, operationalFinancialAgreement: { ...components, otherAmount: 21000, barGratuityAmount: 0 } };
  const f = resolveCorporateFunctionBriefFinancials({ ...input, totalAmount: 77250, notes: notes(m) });
  assert.equal(f.ticketGratuityPaid, 6250); assert.equal(f.barGratuityPaid, 0); assert.equal(f.ticketValue, 50000);
});

test("older combined gratuity agreements retain existing historical split rules", () => {
  const { barGratuityAmount: ignored, ...oldComponents } = components; void ignored;
  const m = { ...metadata, operationalFinancialAgreement: { ...oldComponents, otherAmount: 21000, gratuityAmount: 8875 } };
  const f = resolveCorporateFunctionBriefFinancials({ ...input, serviceFee: 8875, notes: notes(m) });
  assert.equal(f.ticketGratuityPaid, 6250); assert.equal(f.barGratuityPaid, 2625); assert.equal(f.ticketValue, 50000);
});

test("unsettled gratuity is charged, never described as already paid", () => {
  const f = resolveCorporateFunctionBriefFinancials({ ...input, amountPaid: 10000, paymentStatus: "deposit_paid" });
  assert.equal(f.ticketValue, 50000); assert.equal(f.ticketGratuityPaid, 0);
  assert.equal(f.barGratuityPaid, 0); assert.equal(f.chargedGratuityAmount, 8875);
  const tableInput = { confirmedPaidAmount: 10000, guestCount: 40, totalAmount: 79875, paymentStatus: "deposit_paid" };
  const original = calculateTablePlanFinancialBreakdown(tableInput, []);
  const projected = calculateTablePlanFinancialBreakdown({ ...tableInput, operationalProjection: getOperationalFinancialProjection(metadata, 79875) }, []);
  assert.deepEqual(projected, { ...original, ticketObligation: 50000 },
    "saved ticket revenue changes neither partial receipt allocations nor the whole booking balance");
});

test("stale agreements and later cancellation allocations retain existing precedence", () => {
  assert.equal(getOperationalFinancialProjection(metadata, 80000), null);
  assert.equal(getOperationalFinancialProjection({ ...metadata, valueAllocation: {} }, 79875), null);
  const m = { ...metadata, operationalFinancialAgreement: { ...components, otherAmount: 23500 } };
  assert.equal(getOperationalFinancialProjection(m, 79875), null);
});

test("negotiated additional charges are shown at saved values without fabricating catalogue prices", () => {
  const m = { ...metadata, operationalFinancialAgreement: { ...components, otherAmount: 10000, barGratuityAmount: 0 } };
  const f = resolveCorporateFunctionBriefFinancials({ ...input, totalAmount: 66250, notes: notes(m) });
  assert.equal(f.ticketValue, 50000); assert.equal(f.barTabAmount, 0);
  assert.equal(f.addOns.reduce((s, a) => s + a.amount, 0), 10000);
});

test("only explicitly recorded fees within agreed other charges are itemised, never added twice", () => {
  const m = { ...metadata, pricingProvenance: { bookingFeeAmount: 10 },
    operationalFinancialAgreement: { ...components, otherAmount: 23635 } };
  const p = getOperationalFinancialProjection(m as Parameters<typeof getOperationalFinancialProjection>[0], 79885)!;
  assert.equal(p.bookingFeeAmount, 10);
  const f = resolveCorporateFunctionBriefFinancials({ ...input, totalAmount: 79885, notes: notes(m) });
  assert.equal(f.bookingFeeAmount, 10); assert.equal(f.ticketValue, 50000);
  assert.equal(f.addOns.reduce((s, a) => s + a.amount, 0), 21000);
  assert.equal(getOperationalFinancialProjection(metadata, 79875)?.bookingFeeAmount, 0);
});

test("actual Booking Details projection uses the saved agreement without changing receipts", () => {
  const path = "src/app/admin/page.tsx", source = readFileSync(path, "utf8");
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "getBookingFinancials")!;
  const context = { exports: {} as { invoke?: (b: unknown) => { ticketAmount: number; agreedAllocation: Record<string, number>; amountPaid: number } },
    getOperationalFinancialProjection, getBookingFeeAmount, resolveBookingOutstandingBalance, calculateSavedBookingDeposit,
    getBookingPaymentStatus: () => "fully-paid" };
  runInNewContext(ts.transpileModule(fn.getText(ast) + "\nexports.invoke=getBookingFinancials;", {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, context);
  const result = context.exports.invoke!({ ...metadata, totalPrice: 79875, subtotalPrice: 73625,
    addonsTotal: 21000, amountPaid: 79875, balanceDue: 0, serviceFeeAmount: 6250, source: "corporate-direct" });
  assert.equal(result.ticketAmount, 50000); assert.equal(result.amountPaid, 79875);
  assert.equal(result.agreedAllocation.ticketGratuityAmount, 6250);
  assert.equal(result.agreedAllocation.barTabAmount, 21000); assert.equal(result.agreedAllocation.otherAmount, 2625);
});

test("actual financial-report API mapping and exports retain agreed ticket revenue and cash", () => {
  const path = "src/app/api/admin/financial-reports/box-office/route.ts", source = readFileSync(path, "utf8");
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  let expression: ts.Expression | undefined;
  function visit(n: ts.Node) { if (ts.isVariableDeclaration(n) && n.name.getText(ast) === "bookings") expression = n.initializer; ts.forEachChild(n, visit); }
  visit(ast); assert.ok(expression);
  const raw = { id: "fixture", customer_id: "customer", show_id: "show", booking_reference: "FIXTURE",
    company_name: "Fixture Company", addons_total: 21000, amount_paid: 79875, balance_outstanding: 0,
    booking_origin: "corporate", booking_source: "corporate-direct", booking_status: "confirmed", payment_status: "fully_paid",
    created_at: "2026-12-09T12:00:00Z", guest_count: 40, section: "Royal Balcony", service_fee: 6250,
    subtotal_amount: 73625, total_amount: 79875, discount_amount: 0, notes: input.notes };
  const context = { exports: {} as { rows?: Parameters<typeof buildBoxOfficeFinancialReport>[0]["bookings"] }, rawBookings: [raw],
    locationByShow: new Map([["show", "cape-town"]]), permittedLocations: new Set(["cape-town"]), customerById: new Map(),
    number: (v: unknown) => Number(v) || 0, readReductionAllocation, getOperationalFinancialProjection, parseBookingMetadata, getPersistedBookingFeeAmount };
  runInNewContext(ts.transpileModule("exports.rows=" + expression.getText(ast), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, context);
  const report = buildBoxOfficeFinancialReport({ audits: [], bookings: context.exports.rows!, refunds: [],
    filters: { bookingType: "all", location: "all", from: "2026-12-09", to: "2026-12-09" },
    payments: [{ id: "receipt", bookingId: "fixture", amount: 79875, createdAt: raw.created_at, processedAt: raw.created_at,
      method: "manual_eft", paymentStatus: "fully_paid", paymentType: "full_payment", providerTransactionId: null,
      providerGrossAmount: 0, transactionFeeAmount: 0 }] });
  assert.equal(report.revenue.ticketSubtotal, 50000); assert.equal(report.revenue.serviceCharge, 6250);
  assert.equal(report.revenue.addons, 23625); assert.equal(report.cash.grossCashReceived, 79875);
  assert.equal(report.successfulPayments.rows[0].ticketSaleAmount, 50000);
  assert.equal(report.successfulPayments.rows[0].showGratuity, 6250);
});
