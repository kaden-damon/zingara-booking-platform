import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const page = source("../app/admin/page.tsx");

function functions(text: string, names: string[], globals: Record<string, unknown>) {
  const file = ts.createSourceFile("fixture.ts", text, ts.ScriptTarget.Latest, true);
  const selected = file.statements.filter((node) =>
    ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text),
  );
  assert.equal(selected.length, names.length);
  const code = selected.map((node) => node.getText(file).replace(/^export /, "")).join("\n");
  const context = vm.createContext({ ...globals });
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return context;
}

function waitlistFixture(rows: unknown[], shows: unknown[], failShows = false) {
  const calls: string[] = [];
  const client = { from(table: string) {
    calls.push(table);
    const result = { data: table === "shows" ? shows : rows, error: table === "shows" && failShows ? new Error("lookup failed") : null };
    return { select() { return this; }, order: async () => result, then(resolve: (result: unknown) => void) { resolve(result); } };
  } };
  const context = functions(source("./supabase/waitlistServer.ts"), ["parseShowNotes", "parseWaitlistNotes", "toDemoWaitlistStatus", "getWaitlistRows", "getShowRows", "toDemoWaitlistEntry", "loadWaitlistEntries"], {
    waitlistMetadataPrefix: "__zingara_waitlist_meta__:", showMetadataPrefix: "__zingara_show_meta__:",
    getDisplayZoneTitle: (_id: unknown, title: string) => title,
  });
  return { calls, load: () => context.loadWaitlistEntries(client) };
}

test("404 waitlist entries share one show read instead of 404 repeated reads", async () => {
  const rows = Array.from({ length: 404 }, (_, index) => ({ id: String(index), show_id: "show", guest_count: index + 1, status: "active", notes: '__zingara_waitlist_meta__:{"id":"saved","customer":{"name":"Synthetic Guest"},"communicationHistory":[{"subject":"Retain"}],"desiredZoneTitle":"Middle Ring"}' }));
  const fixture = waitlistFixture(rows, [{ id: "show", notes: '__zingara_show_meta__:{"legacyId":"legacy-show"}' }]);
  const entries = await fixture.load();
  assert.deepEqual(fixture.calls, ["waitlist_entries", "shows"]);
  assert.equal(entries.length, 404);
  assert.equal(entries[403].partySize, 404);
  assert.equal(entries[0].showId, "legacy-show");
  assert.equal(entries[0].customer.name, "Synthetic Guest");
  assert.equal(entries[0].communicationHistory[0].subject, "Retain");
});

test("waitlist mapping preserves malformed/missing show fallback and statuses", async () => {
  const fixture = waitlistFixture([
    { id: "raw", show_id: "missing", guest_count: 2, status: "cancelled", notes: "Retain operational note", desired_section: "Private Booths" },
    { id: "converted", show_id: "invalid", guest_count: 3, status: "converted", notes: null },
  ], [{ id: "invalid", notes: "__zingara_show_meta__:broken" }]);
  const entries = await fixture.load();
  assert.equal(entries[0].showId, "missing");
  assert.equal(entries[0].notes, "Retain operational note");
  assert.equal(entries[0].status, "removed");
  assert.equal(entries[1].showId, "invalid");
  assert.equal(entries[1].status, "converted");
});

test("empty waitlist does not query shows and lookup failure is not masked", async () => {
  const empty = waitlistFixture([], []);
  assert.equal((await empty.load()).length, 0);
  assert.deepEqual(empty.calls, ["waitlist_entries"]);
  const failed = waitlistFixture([{ show_id: "show" }], [], true);
  await assert.rejects(failed.load(), /lookup failed/);
});

test("refund readiness uses the requested booking while retaining the full-list caller", async () => {
  const filters: Array<[string, unknown]> = [];
  const context = functions(source("../app/api/admin/bookings/refund/route.ts"), ["loadRefundReadinessPayments"], { readinessPageSize: 1000, readinessBatchConcurrency: 4 });
  const client = { from() {
    const query = { select() { return query; }, eq(key: string, value: unknown) { filters.push([key, value]); return query; }, not() { return query; }, gt() { return query; }, order() { return query; }, range() { return query; }, then(resolve: (result: unknown) => void) { resolve({ data: [], count: 0, error: null }); } };
    return query;
  } };
  await context.loadRefundReadinessPayments(client, "FIXTURE");
  assert.ok(filters.some(([key, value]) => key === "bookings.booking_reference" && value === "FIXTURE"));
  filters.length = 0;
  await context.loadRefundReadinessPayments(client);
  assert.ok(!filters.some(([key]) => key === "bookings.booking_reference"));
  const route = source("../app/api/admin/bookings/refund/route.ts");
  assert.ok(route.indexOf("canProcessRefund(", route.indexOf("export async function GET")) < route.indexOf("const payments = await loadRefundReadinessPayments"));
});

test("refund reads require the existing finance authority and an open booking", () => {
  assert.match(page, /!canRefundBookings \|\| !expandedBookingReference/);
  assert.match(page, /id: currentStaff\?\.staffProfileId, active: Boolean\(currentStaff\)/);
  assert.match(page, /refund\?bookingReference=\$\{encodeURIComponent\(expandedBookingReference\)\}/);
  assert.match(page, /\[currentStaff\?\.id, canRefundBookings, expandedBookingReference, refundEligibilityRefreshKey\]/);
});

test("independent dashboard results are not held behind the slowest lookup", () => {
  const start = page.indexOf("const applyDashboardData");
  const end = page.indexOf("async function restoreAdminSession", start);
  const loader = page.slice(start, end);
  for (const [load, setter] of [["getCorporateRequests", "setCorporateRequests"], ["getTemplates", "setCommunicationTemplates"], ["getWaitlistEntries", "setWaitlist"], ["getStaffProfiles", "setStaffProfiles"], ["getAvailableRoles", "setStaffRoles"]]) {
    assert.ok(loader.includes(`applyDashboardData(${load}(), ${setter})`));
  }
  assert.match(loader, /isMounted && showLoadRequestId === showLoadRequestRef\.current/);
  assert.match(loader, /await dashboardDataRequest/);
});

test("financial editor acknowledges loading, deduplicates clicks and clears in finally", () => {
  const start = page.indexOf("async function openFinancialReconciliation");
  const end = page.indexOf("async function openGuestCountReconciliation", start);
  const loader = page.slice(start, end);
  assert.ok(loader.indexOf("setFinancialEditorLoadingReference(booking.reference)") < loader.indexOf("await loadBookingReconciliationDetails"));
  assert.match(loader, /if \(financialEditorLoadRef\.current\) return/);
  assert.match(loader, /finally \{[\s\S]*financialEditorLoadRef.current = false[\s\S]*setFinancialEditorLoadingReference\(""\)/);
  assert.match(page, /aria-busy=\{financialEditorLoadingReference === booking.reference\}/);
});

test("report writers are imported only by existing download actions", () => {
  assert.doesNotMatch(page, /import \{[^}]*createXlsxBlob[^}]*\} from/);
  assert.doesNotMatch(page, /function createZipBlob|function createReportPdfBlob|function createXlsxBlob/);
  assert.equal((page.match(/await import\("@\/lib\/exports\/adminReportDocuments"\)/g) ?? []).length, 4);
  assert.match(page, /formatValue: formatExportValueForPdf/);
});

test("financial loading becomes visible immediately and duplicate clicks cannot race", async () => {
  const marker = page.indexOf("async function openFinancialReconciliation");
  const text = page.slice(marker, page.indexOf("async function openGuestCountReconciliation", marker));
  let finish: (value: unknown) => void = () => {};
  const pending = new Promise((resolve) => { finish = resolve; });
  let reads = 0;
  const loading: string[] = [];
  const opened: unknown[] = [];
  const ref = { current: false };
  const context = functions(text, ["openFinancialReconciliation"], {
    financialEditorLoadRef: ref,
    setFinancialEditorLoadingReference: (value: string) => loading.push(value),
    loadBookingReconciliationDetails: () => { reads += 1; return pending; },
    setFinancialReconciliation: (value: unknown) => opened.push(value),
  });
  const first = context.openFinancialReconciliation({ reference: "FIXTURE" });
  await context.openFinancialReconciliation({ reference: "FIXTURE" });
  assert.equal(reads, 1);
  assert.deepEqual(loading, ["FIXTURE"]);
  finish({ booking: { amountPaid: 24480, totalAmount: 30387.50 } });
  await first;
  assert.equal(opened.length, 1);
  assert.deepEqual(loading, ["FIXTURE", ""]);
  assert.equal(ref.current, false);
});
