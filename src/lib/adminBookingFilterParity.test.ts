import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { collectBookingFilterIds } from "./exports/bookingFilterPages";

test("Excel includes every page beyond ten thousand without duplicates", async () => {
  const ids = Array.from({ length: 10889 }, (_, i) => `booking-${i}`);
  const pages: number[] = [];
  assert.deepEqual(await collectBookingFilterIds(async page => {
    pages.push(page); return { ids: ids.slice((page - 1) * 10000, page * 10000), total: ids.length };
  }), ids);
  assert.deepEqual(pages, [1, 2]);
  await assert.rejects(collectBookingFilterIds(async page => ({ ids: page === 1 ? ["same"] : ["same"], total: 2 })), /changed while exporting/);
  assert.deepEqual(await collectBookingFilterIds(async () => ({ ids: [], total: 0 })), []);
});

test("removed calendar leaves no hidden booking show filter and preserves remaining dates", () => {
  const page = fs.readFileSync("src/app/admin/page.tsx", "utf8");
  assert.doesNotMatch(page, /\b(?:bookingShowFilter|setBookingShowFilter)\b/);
  assert.doesNotMatch(page, /label="Booking Performance"/);
  for (const label of ["Show Date", "Performance From", "Performance To", "Booking Created Date"])
    assert.ok(page.includes(`label="${label}"`));
  assert.match(page, /show: "all"/);
});

test("Excel uses the same exact-reference archive policy as list requests", () => {
  const source = fs.readFileSync("src/app/api/admin/bookings/export/route.ts", "utf8");
  assert.match(source, /adminBookingListSearchParams\(body.filters\)/);
  assert.match(source, /archive: listParams.get\("archive"\)/);
  assert.match(source, /hideCancelled: listParams.get\("hideCancelled"\) === "1"/);
  assert.match(source, /p_authorized_venues: normalizeStaffVenueScope/);
  assert.match(source, /p_page_size: 10000/);
});

test("SQL identity repair retains scoped query, saved history and all existing filters", () => {
  const migration = fs.readFileSync("supabase/migrations/20261223183000_booking_filter_identity_parity.sql", "utf8");
  assert.match(migration, /pg_get_functiondef/);
  assert.match(migration, /pg_input_is_valid/);
  assert.match(migration, /legacyId/);
  assert.match(migration, /company.trading_name, company.legal_name/);
  assert.doesNotMatch(migration, /update public.bookings|delete from|grant /i);
});
