import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function pageSource() {
  return readFile(new URL("../app/admin/page.tsx", import.meta.url), "utf8");
}

test("Admin boot requests lean booking and show data without eager histories or table inventory", async () => {
  const page = await pageSource();
  const loadBookingList = page.slice(
    page.indexOf("async function loadBookingList"),
    page.indexOf("async function loadBookingDetails"),
  );
  const loadAdminData = page.slice(
    page.indexOf("async function loadAdminData"),
    page.indexOf("async function restoreAdminSession"),
  );

  assert.match(loadBookingList, /includeHistory: false/);
  assert.doesNotMatch(loadBookingList, /getBookingHistories|hydrateBookingHistories/);
  assert.match(loadAdminData, /getShowsWithTables\(\{ metadataOnly: true \}\)/);
  assert.doesNotMatch(loadAdminData, /refreshLiveCustomerRecords/);
});

test("Admin boot paints configured show metadata before payment summaries", async () => {
  const page = await pageSource();
  const loadAdminData = page.slice(
    page.indexOf("async function loadAdminData"),
    page.indexOf("async function restoreAdminSession"),
  );

  assert.match(
    loadAdminData,
    /const showShellRequest = Promise\.all\(\[[\s\S]*getShowsWithTables\(\{ metadataOnly: true \}\)[\s\S]*getVenueSettings\(\)/,
  );
  assert.ok(
    loadAdminData.indexOf("await showShellRequest") <
      loadAdminData.indexOf("await dashboardDataRequest"),
  );
  assert.ok(
    loadAdminData.indexOf("setIsShowsLoading(false)") <
      loadAdminData.lastIndexOf("setIsCalendarSummariesLoading(false)"),
  );
  assert.match(loadAdminData, /setVenueSettings\(nextVenueSettings\)/);
  assert.doesNotMatch(
    loadAdminData,
    /getPayments\(/,
    "Admin boot must not hydrate the complete payment ledger",
  );
});

test("Admin payment rows are bounded to the visible booking population", async () => {
  const [page, paymentClient, paymentRoute] = await Promise.all([
    pageSource(),
    readFile(new URL("./supabase/payments.ts", import.meta.url), "utf8"),
    readFile(
      new URL("../app/api/admin/payments/route.ts", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(page, /getPayments\(\{ references \}\)/);
  assert.match(page, /loadPaymentsForBookings\(nextBookings\)/);
  assert.match(page, /loadPaymentsForBookings\(nextShowBookings\)/);
  assert.match(paymentClient, /searchParams\.append\("reference", reference\)/);
  assert.match(paymentClient, /\.slice\(0, 100\)/);
  assert.match(paymentRoute, /getAll\("reference"\)/);
  assert.match(paymentRoute, /\.in\("reference", references\)/);
  assert.match(paymentRoute, /\.in\("booking_id", bookingIds\)/);
  assert.match(paymentRoute, /rows\.set\(payment.id, payment\)/);
  assert.match(paymentRoute, /requireActiveStaff\(request\)/);
});

test("calendar never presents partial occupancy or financial summaries as authoritative", async () => {
  const page = await pageSource();

  assert.match(
    page,
    /disabled=\{[\s\S]{0,160}isCalendarSummariesLoading \|\|[\s\S]{0,120}showCalendarOccupancyError/,
  );
  assert.match(page, /Financial summary loading/);
  assert.match(page, /occupancy loading/);
  assert.match(page, /isShowCalendarOccupancyLoading[\s\S]{0,240}`… \/ \$\{chip\.capacity\}`/);
  assert.match(page, /occupancyUnavailable[\s\S]{0,120}`— \/ \$\{chip\.capacity\}`/);
});

test("selected-show operations load only that show's bookings", async () => {
  const page = await pageSource();
  const refreshStart = page.indexOf("async function refreshSelectedShowTables");
  const selectedShowEffect = page.slice(
    refreshStart - 1000,
    refreshStart + 5000,
  );

  assert.doesNotMatch(page, /async function refreshCalendarTables/);
  assert.match(
    page,
    /const authoritativeSelectedShowId = useMemo\([\s\S]{0,260}getOperationalShowIdentityValues\(show\)\.includes\(selectedShowId\)/,
  );
  assert.match(
    page,
    /return selectedShow\?\.supabaseId \?\? selectedShowId/,
  );
  assert.match(selectedShowEffect, /tableShow: selectedShowId/);
  assert.match(
    selectedShowEffect,
    /getBookings\(\{[\s\S]{0,100}showId: authoritativeSelectedShowId,[\s\S]{0,100}throwOnError: true/,
  );
  assert.doesNotMatch(selectedShowEffect, /getBookings\(\)/);
});

test("Floor hides counts until authoritative selected-show data loads and exposes retry on failure", async () => {
  const page = await pageSource();

  assert.match(
    page,
    /selectedShowFloorLoadState\.showId === selectedShowId[\s\S]{0,160}selectedShowFloorLoadState\.status === "loaded"/,
  );
  assert.match(page, /Floor details couldn't be loaded\. Try again\./);
  assert.match(page, /role=\{selectedShowFloorDataError \? "alert" : "status"\}/);
  assert.match(
    page,
    /setSelectedShowFloorLoadState\(\{[\s\S]{0,180}status: "loading"[\s\S]{0,180}setSelectedShowFloorLoadRevision\(\(revision\) => revision \+ 1\)/,
  );
  assert.match(
    page,
    /selectedShowFloorDataReady && floorManagementZones/,
  );
});

test("Booking Details paints authoritative core data before secondary table inventory", async () => {
  const page = await pageSource();
  const details = page.slice(
    page.indexOf("async function loadBookingDetails"),
    page.indexOf("function openBookingDetails"),
  );

  assert.ok(
    details.indexOf("setExpandedBookingReference(reference)") <
      details.indexOf("getShowsWithTables({ tableShow: detailedBooking.showId })"),
  );
  assert.match(details, /bookingDetailTableLoadRequestRef/);
  assert.match(details, /mergeTablesForShows/);
});

test("customer CRM hydration is deferred until the authenticated Customers workspace opens", async () => {
  const page = await pageSource();

  assert.match(
    page,
    /activeAdminTab === "customers" && canViewCustomerWorkspace/,
  );
  assert.match(
    page,
    /requiresBookingHistories =\s*activeAdminTab === "customers" && crmDirectoryView === "customers"/,
  );
});

test("calendar occupancy and finance share one bounded server aggregate", async () => {
  const page = await pageSource();

  assert.match(page, /getShowCalendarOccupancy\(/);
  assert.match(page, /setShowCalendarOccupancyByShowZone\(nextOccupancy\)/);
  assert.match(page, /payload\.financialSummaries\.forEach/);
  assert.match(page, /setShowCalendarFinancialsByShow\(nextFinancials\)/);
  assert.doesNotMatch(page, /const showCalendarFinancialsByShow = useMemo\(/);
  assert.match(
    page,
    /showCalendarOccupancyByShowZone\.get\([\s\S]{0,100}show\.supabaseId \?\? show\.id[\s\S]{0,100}zone\.id/,
  );
  assert.match(
    page,
    /showCalendarFinancialsByShow\.get\(show\.supabaseId \?\? show\.id\)/,
  );
});
