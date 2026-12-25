import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function source(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("ordinary Bookings uses a bounded server page while export remains complete", async () => {
  const [page, route, exportRoute, migration] = await Promise.all([
    source("../app/admin/page.tsx"),
    source("../app/api/admin/bookings/route.ts"),
    source("../app/api/admin/bookings/export/route.ts"),
    source("../../supabase/migrations/20261007193000_phase_47_1_server_paginated_bookings.sql"),
  ]);

  assert.match(page, /getBookingsPage\(getActiveBookingListFilters\(\),/);
  assert.doesNotMatch(page, /const bookingsRequest = loadBookingList\(\)/);
  assert.match(route, /Math\.min\(100,/);
  assert.match(route, /pageMetadata\.ids\.length === 0/);
  assert.match(
    migration,
    /offset \(select \(page_number - 1\) \* page_size from input\)/,
  );
  assert.match(migration, /count\(\*\) from candidates/);
  assert.match(exportRoute, /p_page_size: 10000/);
});

test("Floor assignment saves directly through the stale-safe atomic pathway", async () => {
  const page = await source("../app/admin/page.tsx");
  const prepare = page.slice(
    page.indexOf("async function assignFloorQueuedBooking"),
    page.indexOf("async function sendTicket"),
  );
  assert.match(prepare, /!canManageBookings \|\| isBookingReadOnly\(booking.reference\)/);
  assert.match(prepare, /floorAssignmentInFlightRef.current.has/);
  assert.match(prepare, /await assignCorporateFloorPlan/);
  assert.match(prepare, /expectedUpdatedAt: booking.updatedAt/);
  assert.match(prepare, /tableIds: \[authoritativeTableId\]/);
  assert.match(prepare, /await refreshAssignedShowState/);
  const route = await source("../app/api/admin/floor-capacity-plan/route.ts");
  assert.match(route, /requireActiveStaff/);
  assert.match(route, /assign_corporate_booking_zone_tables_atomic/);
});
