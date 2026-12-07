import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { expandBookingAddonFilter, getBookingAddonFilterOptions, normalizeBookingAddonFilter } from "./bookingAddons.ts";
import { adminBookingListSearchParams, type AdminBookingListFilters } from "./adminBookingList.ts";

test("catalogue options include both dietary types, ordinary items and recorded historical/custom items", () => {
  const options = getBookingAddonFilterOptions(["Strictly Halaal", "Historical Hotbox", "  historical   hotbox  ", "Future Add-on"]);
  assert.equal(options.filter(x => x.value === "historical hotbox").length, 1);
  for (const label of ["Strictly Halaal", "Kosher", "Tarot Reading", "Bar Tab", "Future Add-on"]) {
    assert.ok(options.some(x => x.label === label), label);
  }
});

test("multiple selections expand canonical IDs without guessing different dietary names", () => {
  assert.deepEqual(normalizeBookingAddonFilter(["Kosher", " kosher ", "Strictly  Halaal"]), ["kosher", "strictly halaal"]);
  const keys = expandBookingAddonFilter(["Strictly Halaal", "Historical Hotbox"]);
  assert.ok(keys.includes("dietary-strictly-halaal"));
  assert.ok(keys.includes("historical hotbox"));
  assert.ok(!keys.includes("halaal meal"));
  assert.deepEqual(expandBookingAddonFilter(undefined), []);
  for (const value of ["Kosher", [null], [""], Array(101).fill("Kosher")]) {
    assert.throws(() => normalizeBookingAddonFilter(value));
  }
});

test("list requests retain all other filters and encode the same selected values used by export", () => {
  const filters = { addons: ["kosher", "strictly halaal"], search: "ZNG-TEST123", page: 2, pageSize: 10 } as AdminBookingListFilters;
  const query = adminBookingListSearchParams(filters);
  assert.deepEqual(JSON.parse(query.get("addons")!), filters.addons);
  assert.equal(query.get("listPage"), "2");
  assert.equal(query.get("archive"), "all");
});

test("both booking lists and complete Excel export pass add-ons to the existing permission-scoped paging function", async () => {
  const route = await readFile(new URL("../app/api/admin/bookings/route.ts", import.meta.url), "utf8");
  const exported = await readFile(new URL("../app/api/admin/bookings/export/route.ts", import.meta.url), "utf8");
  const page = await readFile(new URL("../app/admin/page.tsx", import.meta.url), "utf8");
  assert.match(route, /addons = expandBookingAddonFilter/);
  assert.match(exported, /addons: expandBookingAddonFilter\(body.filters.addons\)/);
  for (const source of [route, exported]) {
    assert.match(source, /get_admin_booking_page/);
    assert.match(source, /p_authorized_venues/);
  }
  assert.match(page, /addons: bookingAddonFilter/);
  assert.match(page, /All Add-ons/);
  assert.match(page, /style=\{\{ minHeight: "1.25rem" \}\}/);
  assert.match(page, /setBookingAddonFilter\(\[\]\)/);
});
