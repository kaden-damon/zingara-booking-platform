import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { canExportCustomerFields, customerExportColumns, customerExportVenues, deduplicateMarketingCustomers, parseCustomerExportOptions, type CustomerExportOptions } from "./customerExport.ts";
import { loadCustomerExportRows } from "./supabase/customerExportServer.ts";
import { createCsvFromSheet } from "./exports/csv.ts";
import { buildTabularWorkbook } from "./exports/bookingsWorkbook.ts";

type Row = Record<string, unknown>;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const options: CustomerExportOptions = { action: "export", format: "csv", columns: ["id", "name", "email", "bookings", "guests", "value", "recordedPaid", "payments", "refunds", "netPayments", "outstanding", "unitemised"],
  venue: "all", from: "", to: "", kind: "all", scopes: ["all"], selectedIds: null, search: "", archived: "active", marketing: false };
function fixture(extra: Record<string, Row[]> = {}) {
  const customers = [1, 2, 3].map(n => ({ id: id(n), first_name: `Guest ${n}`, surname: "Example", email: `guest${n}@example.test`, preferences: {} }));
  const booking = (n: number, customer: number, venue: string, overrides = {}) => ({ id: id(n), customer_id: id(customer), shows: { date: "2026-12-02", venue }, booking_source: "online", booking_origin: "customer_public", booking_status: "confirmed", payment_status: "fully_paid", guest_count: 2, total_amount: 1000, amount_paid: 1000, balance_outstanding: 0, ...overrides });
  return { customers, bookings: [booking(11, 1, "Cape Town"), booking(12, 1, "Johannesburg", { amount_paid: 600, balance_outstanding: 400 }), booking(13, 2, "Cape Town", { booking_status: "refunded" })],
    payments: [{ id: id(21), booking_id: id(11), amount: 1000, payment_status: "fully_paid" }, { id: id(22), booking_id: id(12), amount: 300, payment_status: "deposit_paid" }, { id: id(23), booking_id: id(13), amount: 1000, payment_status: "refunded" }, { id: id(24), booking_id: id(11), amount: 9999, payment_status: "pending_payment" }],
    payment_refunds: [{ id: id(31), payment_id: id(23), booking_id: id(13), refund_amount: 1000, refund_status: "accepted" }, { id: id(32), payment_id: id(21), booking_id: id(11), refund_amount: 200, refund_status: "processing" }],
    corporate_buyouts: [], companies: [], customer_company_associations: [], ...extra };
}

function clientFor(data: Record<string, Row[]>) {
  const calls: string[] = [];
  const client = {
    rpc: async (name: string, args: { p_page: number; p_page_size: number; p_search: string; p_archived: string }) => {
      calls.push(name);
      let matches = data.customers.filter(c => !c.merged_into_customer_id);
      if (args.p_search) matches = matches.filter(c => String(c.first_name).includes(args.p_search));
      if (args.p_archived !== "all") matches = matches.filter(c => Boolean((c.preferences as Row)?.archivedAt) === (args.p_archived === "archived"));
      return { data: { total: matches.length, ids: matches.slice((args.p_page - 1) * args.p_page_size, args.p_page * args.p_page_size).map(c => c.id) }, error: null };
    },
    from: (table: string) => {
      calls.push(table); let rows = [...(data[table] ?? [])];
      const builder = {
        select: () => builder,
        in: (key: string, values: unknown[]) => { rows = rows.filter(r => values.includes(r[key])); return builder; },
        is: (key: string, value: unknown) => { rows = rows.filter(r => (r[key] ?? null) === value); return builder; },
        eq: (key: string, value: unknown) => { rows = rows.filter(r => r[key] === value); return builder; },
        order: () => { rows.sort((a, b) => String(a.id).localeCompare(String(b.id))); return builder; },
        range: (from: number, to: number) => { rows = rows.slice(from, to + 1); return builder; },
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
      }; return builder;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

test("validates columns, formats, date ranges and selected UUIDs; rejects empty selection", () => {
  assert.deepEqual(parseCustomerExportOptions(options), options);
  assert.deepEqual(parseCustomerExportOptions({ ...options, scopes: undefined }).scopes, ["all"]);
  for (const changes of [{ scopes: [] }, { scopes: ["all", "booked"] }, { scopes: ["invalid"] }, { columns: [] }, { columns: ["password"] }, { format: "pdf" }, { from: "2026-02-30" }, { from: "2026-12-03", to: "2026-12-02" }, { selectedIds: [] }, { selectedIds: ["bad"] }]) {
    assert.throws(() => parseCustomerExportOptions({ ...options, ...changes }));
  }
});

test("venue permissions fail closed and aliases reuse existing normalisation", () => {
  assert.deepEqual(customerExportVenues(["Cape Town"], "all"), ["cape-town"]);
  assert.throws(() => customerExportVenues([], "all"));
  assert.throws(() => customerExportVenues(["cape-town"], "johannesburg"));
});

test("export permission does not extend CRM bulk downloads to ticket-scanning or read-only roles", () => {
  for (const permissions of [[], ["tickets:validate"], ["crm:read"]]) assert.equal(canExportCustomerFields(permissions, options), false);
  assert.equal(canExportCustomerFields(["bookings:manage"], options), true);
  assert.equal(canExportCustomerFields(["bookings:manage"], { ...options, columns: ["dietary"] }), false);
  assert.equal(canExportCustomerFields(["bookings:manage", "crm:read"], { ...options, columns: ["dietary"] }), true);
  assert.equal(canExportCustomerFields(["bookings:manage", "crm:read"], { ...options, marketing: true }), false);
  assert.equal(canExportCustomerFields(["bookings:manage", "crm:read", "communications:manage"], { ...options, marketing: true }), true);
});

test("one row per customer: value, ledger payments, accepted refunds and outstanding remain distinct", async () => {
  const { client } = clientFor(fixture()); const rows = await loadCustomerExportRows(client, options, ["all"]);
  assert.equal(rows.length, 3);
  const a = rows[0], b = rows[1];
  assert.equal(a[customerExportColumns.bookings], 2); assert.equal(a[customerExportColumns.value], 2000);
  assert.equal(a[customerExportColumns.payments], 1300); assert.equal(a[customerExportColumns.recordedPaid], 1600);
  assert.equal(a[customerExportColumns.unitemised], 300); assert.equal(a[customerExportColumns.outstanding], 400);
  assert.equal(b[customerExportColumns.value], 0); assert.equal(b[customerExportColumns.payments], 1000);
  assert.equal(b[customerExportColumns.refunds], 1000); assert.equal(b[customerExportColumns.netPayments], 0);
});

test("scope filters financial totals and contacts, never exposing other-venue-only customers", async () => {
  const data = fixture(); data.bookings.push({ ...data.bookings[1], id: id(14), customer_id: id(3) });
  const { client } = clientFor(data); const rows = await loadCustomerExportRows(client, { ...options, scopes: ["booked"] }, ["cape-town"]);
  assert.equal(rows.length, 1); assert.equal(rows[0][customerExportColumns.value], 1000);
  assert.equal(rows[0][customerExportColumns.outstanding], 0);
});

test("unpaid native export cannot subtract a deposit that has not been received", async () => {
  const data = fixture();
  Object.assign(data.bookings[0], { booking_origin: "admin_staff", booking_source: "admin", booking_status: "pending_payment", payment_status: "pending_payment", total_amount: 21600, amount_paid: 0, balance_outstanding: 13350 });
  data.bookings = [data.bookings[0]]; data.payments = []; data.payment_refunds = [];
  const { client } = clientFor(data);
  const rows = await loadCustomerExportRows(client, { ...options, selectedIds: [id(1)] }, ["all"]);
  assert.equal(rows[0][customerExportColumns.outstanding], 21600);
  assert.equal(rows[0][customerExportColumns.payments], 0);
  assert.equal(rows[0][customerExportColumns.recordedPaid], 0);
  assert.equal(data.bookings[0].balance_outstanding, 13350);
});

test("selected customers intersect search/date/type filters and include no invisible unselected IDs", async () => {
  const data = fixture(); data.bookings[0].booking_origin = "corporate";
  const { client } = clientFor(data);
  const rows = await loadCustomerExportRows(client, { ...options, selectedIds: [id(1), id(2)], search: "Guest 1", kind: "corporate", from: "2026-12-01", to: "2026-12-03" }, ["all"]);
  assert.equal(rows.length, 1); assert.equal(rows[0][customerExportColumns.bookings], 1);
  await assert.rejects(loadCustomerExportRows(client, { ...options, from: "2026-12-03" }, ["all"]), /No customers match/);
});

test("buyout and complimentary filters reuse saved entitlements without multiplying bookings", async () => {
  const data = fixture({ corporate_buyouts: [{ id: id(70), booking_id: id(11) }] });
  data.bookings[1].payment_status = "comp_vip";
  const { client } = clientFor(data);
  for (const kind of ["buyout", "comp"] as const) {
    const rows = await loadCustomerExportRows(client, { ...options, kind }, ["all"]);
    assert.equal(rows.length, 1); assert.equal(rows[0][customerExportColumns.bookings], 1);
  }
});

test("all result pages export completely; no query per customer, and too-large results fail without truncation", async () => {
  const customers = Array.from({ length: 1201 }, (_, n) => ({ id: id(n + 1), first_name: "Guest", preferences: {} }));
  const { client, calls } = clientFor(fixture({ customers, bookings: [] }));
  const rows = await loadCustomerExportRows(client, { ...options, columns: ["id"] }, ["all"]);
  assert.equal(rows.length, 1201); assert.equal(new Set(rows.map(r => r[customerExportColumns.id])).size, 1201);
  assert.equal(calls.filter(c => c === "search_customer_crm_page").length, 3);
  assert.equal(calls.filter(c => c === "customers").length, 5); // includes end-of-page probes
  const huge = clientFor(fixture({ customers: Array.from({ length: 20001 }, (_, n) => ({ id: id(n + 1), preferences: {} })) }));
  await assert.rejects(loadCustomerExportRows(huge.client, options, ["all"]), /20,000/);
});

test("marketing preferences cannot masquerade as verified consent", async () => {
  const data = fixture(); data.customers[0].preferences = { marketingPreference: "subscribed" };
  await assert.rejects(loadCustomerExportRows(clientFor(data).client, { ...options, marketing: true }, ["all"]), /verified email-marketing consent/);
});

test("marketing output normalises email and excludes unknown/conflicting consent without merging CRM", () => {
  const rows = [{ id: "b", email: " HELLO@example.test ", verifiedConsent: true }, { id: "a", email: "hello@EXAMPLE.test", verifiedConsent: true }, { id: "c", email: "no@example.test", verifiedConsent: false }];
  assert.deepEqual(deduplicateMarketingCustomers(rows).map(r => r.id), ["a"]);
  assert.equal(deduplicateMarketingCustomers([...rows, { id: "d", email: "hello@example.test", verifiedConsent: false }]).length, 0);
  assert.equal(rows.length, 3);
});

test("companies are de-duplicated separately from money; missing optional values remain blank", async () => {
  const data = fixture({ companies: [{ id: id(50), legal_name: "Company" }], customer_company_associations: [{ id: id(60), customer_id: id(1), company_id: id(50) }, { id: id(61), customer_id: id(1), company_id: id(50) }] });
  const rows = await loadCustomerExportRows(clientFor(data).client, { ...options, columns: ["company", "mobile", "value"] }, ["all"]);
  assert.equal(rows[0].Company, "Company"); assert.equal(rows[0].Mobile, ""); assert.equal(rows[0][customerExportColumns.value], 2000);
});

test("CSV/XLSX retain Unicode, commas, newlines, quotes and numeric values without formulas", async () => {
  const columns = ["Name", "Amount"], rows = [{ Name: 'Zoë, "Guest"\nLine', Amount: -12.5 }, { Name: " =HYPERLINK(\"bad\")", Amount: 0 }];
  const csv = createCsvFromSheet({ columns, rows });
  assert.match(csv, /Zoë, ""Guest""/); assert.match(csv, /' =HYPERLINK/); assert.match(csv, /,-12.5/);
  const buffer = await buildTabularWorkbook({ columns, rows, title: "Customers", exportedAt: "2026-11-24T10:00:00Z" });
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  assert.equal(workbook.worksheets[0].getCell("A7").value, rows[0].Name);
  assert.equal(workbook.worksheets[0].getCell("A8").type, ExcelJS.ValueType.String);
  assert.equal(workbook.worksheets[0].getCell("B7").value, -12.5);
});

test("actual Corporate customers exclude cancelled-only, refunded-only and enquiry-only profiles", async () => {
  const data = fixture(); data.bookings.forEach(b => b.booking_source = "corporate-direct");
  data.bookings[0].booking_status = "cancelled"; data.bookings[1].booking_status = "cancelled";
  await assert.rejects(loadCustomerExportRows(clientFor(data).client, { ...options, kind: "corporate", scopes: ["booked"] }, ["all"]), /No customers match/);
  data.bookings[1].booking_status = "pending_payment";
  const rows = await loadCustomerExportRows(clientFor(data).client, { ...options, kind: "corporate", scopes: ["booked"] }, ["all"]);
  assert.equal(rows.length, 1); assert.equal(rows[0][customerExportColumns.bookings], 1);
  assert.equal(rows[0][customerExportColumns.value], 1000);
});

test("Corporate export includes imported company evidence, archived bookings, Buyouts and Corporate COMP", async () => {
  const data = fixture({ corporate_buyouts: [{ id: id(70), booking_id: id(12) }] });
  Object.assign(data.bookings[0], { booking_origin: "data_import", booking_source: "admin", company_name: "Historical Company", archived_at: "2026-01-01", notes: '__zingara_booking_meta__:{"importSource":{"workbook":"Original.xlsx"}}' });
  Object.assign(data.bookings[2], { booking_status: "confirmed", booking_source: "corporate-direct", payment_status: "comp_vip" });
  const rows = await loadCustomerExportRows(clientFor(data).client, { ...options, kind: "corporate" }, ["all"]);
  assert.equal(rows.length, 2); assert.equal(rows[0][customerExportColumns.bookings], 2);
  assert.equal(rows[1][customerExportColumns.bookings], 1);
  const standard = await loadCustomerExportRows(clientFor(data).client, { ...options, kind: "standard" }, ["all"]).catch(() => []);
  assert.equal(standard.length, 0);
});

test("booking companies recover names per relationship without duplicating financial totals", async () => {
  const data = fixture(); data.bookings = data.bookings.slice(0, 2);
  Object.assign(data.bookings[0], { booking_source: "corporate-direct", company_name: "Company A" });
  Object.assign(data.bookings[1], { booking_source: "corporate-direct", company_name: "Company B" });
  const rows = await loadCustomerExportRows(clientFor(data).client, { ...options, kind: "corporate", columns: ["company", "name", "value", "payments"] }, ["all"]);
  assert.deepEqual(rows.map(r => r.Company), ["Company A", "Company B"]);
  assert.equal(rows.reduce((s,r) => s + Number(r[customerExportColumns.value]), 0), 2000);
  assert.equal(rows.reduce((s,r) => s + Number(r[customerExportColumns.payments]), 0), 1300);
  const oneColumn = await loadCustomerExportRows(clientFor(data).client, { ...options, kind: "corporate", columns: ["email"] }, ["all"]);
  assert.deepEqual(Object.keys(oneColumn[0]), ["Email"]); assert.equal(oneColumn.length, 1);
});

test("converted enquiry evidence can fill company/contact details but cannot include unconverted enquiries", async () => {
  const data = fixture({ corporate_requests: [{ id: id(90), company_name: "Converted Company", contact_name: "Actual Contact", email: "contact@example.test" }, { id: id(91), company_name: "Enquiry only" }] });
  data.bookings = [{ ...data.bookings[0], corporate_request_id: id(90) }];
  data.customers[0].email = "";
  const rows = await loadCustomerExportRows(clientFor(data).client, { ...options, kind: "corporate", scopes: ["booked"], columns: ["company", "name", "email"] }, ["all"]);
  assert.deepEqual(rows, [{ Company: "Converted Company", "Customer name": "Actual Contact", Email: "contact@example.test" }]);
});

test("only proven duplicate people consolidate, distinct people sharing a mailbox remain, no CRM mutation", async () => {
  const data = fixture(); data.bookings = [];
  data.customers[0].first_name = "Person"; data.customers[1].first_name = "Person";
  data.customers[1].email = data.customers[0].email;
  const before = JSON.stringify(data);
  const rows = await loadCustomerExportRows(clientFor(data).client, { ...options, columns: ["name", "email"] }, ["all"]);
  assert.equal(rows.length, 2); assert.equal(JSON.stringify(data), before);
  data.customers[1].first_name = "Different person";
  assert.equal((await loadCustomerExportRows(clientFor(data).client, { ...options, columns: ["email"] }, ["all"])).length, 3);
  data.customers[1].first_name = "Person";
  for (const c of data.customers.slice(0,2)) Object.assign(c, { email: "Unknown", mobile: "Not supplied" });
  assert.equal((await loadCustomerExportRows(clientFor(data).client, { ...options, columns: ["name"] }, ["all"])).length, 3);
});

test("All Contacts includes loaded Corporate profiles, cancelled bookings and unconverted enquiries without CRM writes", async () => {
  const data = fixture({ companies: [{ id: id(50), legal_name: "Loaded Company" }], customer_company_associations: [{ id: id(60), customer_id: id(3), company_id: id(50) }],
    corporate_requests: [{ id: id(90), company_name: "Enquiry Company", contact_name: "Interested Guest", email: "interested@example.test", contact_number: "0821234567", preferred_event_date: "2026-12-20" },
      { id: id(91), company_name: "Converted", contact_name: "Do not add", preferred_event_date: "2026-12-20" }] });
  data.bookings.forEach(b => b.booking_source = "corporate-direct");
  data.bookings[0].booking_status = "cancelled"; data.bookings[1].booking_status = "pending_payment";
  data.bookings[0].company_name = "Converted";
  data.bookings[1].company_name = "Converted";
  data.bookings[1].corporate_request_id = id(91);
  data.bookings = data.bookings.slice(0, 2);
  const before = JSON.stringify(data);
  const exportOptions = { ...options, kind: "corporate" as const, columns: ["company", "name", "mobile", "bookings", "value"] as CustomerExportOptions["columns"] };
  const rows = await loadCustomerExportRows(clientFor(data).client, exportOptions, ["all"]);
  assert.equal(rows.length, 3);
  assert.equal(rows.find(r => r.Company === "Loaded Company")?.[customerExportColumns.bookings], 0);
  assert.equal(rows.find(r => r.Company === "Enquiry Company")?.Mobile, "0821234567");
  assert.equal(rows.some(r => r["Customer name"] === "Do not add"), false);
  assert.equal(JSON.stringify(data), before);
  const union = await loadCustomerExportRows(clientFor(data).client, { ...exportOptions, scopes: ["pending", "cancelled"] }, ["all"]);
  assert.equal(union.length, 1); assert.equal(union[0][customerExportColumns.bookings], 2);
  const cancelled = await loadCustomerExportRows(clientFor(data).client, { ...exportOptions, scopes: ["cancelled"] }, ["all"]);
  assert.equal(cancelled[0][customerExportColumns.value], 0);
  const pending = await loadCustomerExportRows(clientFor(data).client, { ...exportOptions, scopes: ["pending"] }, ["all"]);
  assert.equal(pending[0][customerExportColumns.bookings], 1);
  const enquiries = await loadCustomerExportRows(clientFor(data).client, { ...exportOptions, scopes: ["enquiries"] }, ["all"]);
  assert.equal(enquiries.length, 1); assert.equal(enquiries[0][customerExportColumns.value], 0);
  await assert.rejects(loadCustomerExportRows(clientFor(data).client, { ...exportOptions, scopes: ["enquiries"], selectedIds: [id(1)] }, ["all"]), /No customers match/);
  await assert.rejects(loadCustomerExportRows(clientFor(data).client, { ...exportOptions, scopes: ["enquiries"] }, ["cape-town"]), /No customers match/);
  await assert.rejects(loadCustomerExportRows(clientFor(data).client, { ...exportOptions, scopes: ["enquiries"], from: "2027-01-01" }, ["all"]), /No customers match/);
  await assert.rejects(loadCustomerExportRows(clientFor(data).client, { ...exportOptions, marketing: true }, ["all"]), /verified email-marketing consent/);
});

test("enquiry archive/search filters and proven duplicates share the existing export safeguards", async () => {
  const data = fixture({ bookings: [], companies: [{ id: id(50), legal_name: "Company" }], corporate_requests: [
    { id: id(90), contact_customer_id: id(1), company_name: "Company", contact_name: "Guest 1 Example", email: "guest1@example.test", preferred_event_date: "2026-12-10" },
    { id: id(91), company_name: "Archive", contact_name: "Archived Contact", archived_at: "2026-12-01", preferred_event_date: "2026-12-10" },
  ] });
  data.customers[0].company_id = id(50);
  const o = { ...options, kind: "corporate" as const, columns: ["company", "name", "bookings"] as CustomerExportOptions["columns"] };
  const rows = await loadCustomerExportRows(clientFor(data).client, o, ["all"]);
  assert.equal(rows.length, 1); assert.equal(rows[0][customerExportColumns.bookings], 0);
  const archived = await loadCustomerExportRows(clientFor(data).client, { ...o, archived: "archived", scopes: ["enquiries"] }, ["all"]);
  assert.equal(archived[0].Company, "Archive");
  const search = await loadCustomerExportRows(clientFor(data).client, { ...o, archived: "all", scopes: ["enquiries"], search: "Archived" }, ["all"]);
  assert.equal(search.length, 1); assert.equal(search[0].Company, "Archive");
});

test("Corporate profile discovery pages the small association catalogue once, not every unrelated CRM batch", async () => {
  const customers = Array.from({ length: 1201 }, (_, n) => ({ id: id(n + 1), first_name: `Guest ${n}`, preferences: {} }));
  const data = fixture({ customers, bookings: [], companies: [{ id: id(9000), legal_name: "Loaded Company" }], customer_company_associations: [{ id: id(9001), customer_id: id(1), company_id: id(9000) }] });
  const { client, calls } = clientFor(data);
  const rows = await loadCustomerExportRows(client, { ...options, kind: "corporate", columns: ["company", "name"] }, ["all"]);
  assert.equal(rows.length, 1); assert.equal(rows[0].Company, "Loaded Company");
  assert.equal(calls.filter(c => c === "customer_company_associations").length, 1);
});

test("All Contacts retains separately loaded company relationships without copying another companys booking value", async () => {
  const data = fixture({ companies: [{ id: id(50), legal_name: "Loaded Company" }] });
  data.customers[0].company_id = id(50);
  data.bookings = [{ ...data.bookings[0], booking_source: "corporate-direct", company_name: "Booked Company" }];
  const rows = await loadCustomerExportRows(clientFor(data).client, { ...options, kind: "corporate", columns: ["company", "name", "value"] }, ["all"]);
  assert.deepEqual(rows.map(r => r.Company), ["Booked Company", "Loaded Company"]);
  assert.equal(rows[0][customerExportColumns.value], 1000); assert.equal(rows[1][customerExportColumns.value], 0);
  const booked = await loadCustomerExportRows(clientFor(data).client, { ...options, kind: "corporate", scopes: ["booked"], columns: ["company"] }, ["all"]);
  assert.deepEqual(booked, [{ Company: "Booked Company" }]);
});

test("Excel respects columns, sorts company names and separates missing companies with branded tables", async () => {
  const columns = ["Company", "Customer name", "Mobile"];
  const buffer = await buildTabularWorkbook({ columns, rows: [
    { Company: "Zulu", "Customer name": "Zoe", Mobile: "+27821234567" },
    { Company: "", "Customer name": "Missing", Mobile: "0820000000" },
    { Company: "Alpha", "Customer name": "Anne", Mobile: "0821234567" },
  ], title: "Customers", exportedAt: "2026-12-07T10:00:00Z", splitCompany: true, filterSummary: "Location: All locations; Booking type: corporate" });
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  assert.deepEqual(workbook.worksheets.map(s => s.name), ["Companies", "Missing company"]);
  const sheet = workbook.worksheets[0];
  assert.equal(sheet.getCell("A7").value, "Alpha"); assert.equal(sheet.getCell("A8").value, "Zulu");
  assert.equal(sheet.getCell("C7").value, "0821234567"); assert.equal(sheet.getCell("C7").numFmt, "@");
  assert.equal(sheet.getCell("B6").value, "Contact name"); assert.equal(sheet.columnCount, 3);
  assert.match(String(sheet.getCell("A4").value), /corporate/); assert.match(String(sheet.getCell("A5").value), /2 records.*3/);
  assert.equal(sheet.getCell("A2").font.size, 14); assert.equal(sheet.getCell("A7").font.size, 10);
  assert.equal(sheet.getTables().length, 1); assert.equal(sheet.views[0].showGridLines, false);
  assert.equal((sheet.views[0] as ExcelJS.WorksheetViewFrozen).ySplit, 6);
  assert.equal(workbook.worksheets[1].getCell("B7").value, "Missing");
});
