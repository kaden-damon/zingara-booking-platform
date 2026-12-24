import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { expandBookingAddonFilter, getBookingAddonFilterOptions, normalizeBookingAddonFilter, normalizeInternalBookingAddons } from "./bookingAddons.ts";
import { getRestrictedDietaryQuantities, enforceDietaryAddonOrdering } from "./dietaryAddonOrdering.ts";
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
  assert.match(exported, /const filters = body.filters/);
  assert.match(exported, /addons: expandBookingAddonFilter\(filters.addons\)/);
  for (const source of [route, exported]) {
    assert.match(source, /get_admin_booking_page/);
    assert.match(source, /p_authorized_venues/);
  }
  assert.match(page, /addons: bookingAddonFilter/);
  assert.match(page, /All Add-ons/);
  assert.match(page, /style=\{\{ minHeight: "1.25rem" \}\}/);
  assert.match(page, /setBookingAddonFilter\(\[\]\)/);
});

test("equivalent labels group without merging unspecified meals, surcharges or delivery", () => {
  const options = getBookingAddonFilterOptions(["Strictly Halaal Meal", "Halaal Meals", "Halaal Meal", "Halaal Delivery", "Halaal Meal Surcharge", "Kosher financial charge", "Pre-paid bar tab", "Prepaid Bar tab", "Tarot Reading · R450"]);
  assert.equal(options.filter(x => x.label === "Strictly Halaal").length, 1);
  assert.equal(options.filter(x => x.label === "Halaal Meal").length, 1);
  assert.equal(options.filter(x => x.label === "Prepaid Bar Tab").length, 1);
  const keys = expandBookingAddonFilter(["Strictly Halaal"]);
  assert.ok(keys.includes("strictly halaal meal"));
  for (const name of ["halaal meal", "halaal friendly", "halaal delivery", "strictly halaal financial charge"]) assert.ok(!keys.includes(name));
});

test("custom explicit meals share dietary readers and cutoff without changing financial lines", () => {
  const meal = { id: "custom-meal", name: "Strictly Halaal Meal", quantity: 3, price: 720, unitPrice: 240 };
  const financial = { id: "custom-charge", name: "Strictly Halaal financial charge", quantity: 1, price: 720 };
  const snapshot = JSON.stringify([meal, financial]);
  assert.deepEqual(getRestrictedDietaryQuantities([meal, financial]), { "dietary-strictly-halaal": 3, "dietary-kosher": 0 });
  const blocked = enforceDietaryAddonOrdering({ date: "2026-12-18", time: "18:00", now: new Date("2026-12-17T12:00:00Z"), requestedAddons: [meal, financial] });
  assert.deepEqual(blocked.addons, [financial]);
  const existing = [{ ...meal, quantity: 1 }, { ...meal, id: "custom-second", quantity: 1 }];
  const retained = enforceDietaryAddonOrdering({ date: "2026-12-18", time: "18:00", now: new Date("2026-12-17T12:00:00Z"), existingAddons: existing, requestedAddons: [meal, financial] });
  assert.equal(getRestrictedDietaryQuantities(retained.addons)["dietary-strictly-halaal"], 2);
  assert.equal(JSON.stringify([meal, financial]), snapshot);
});

test("new duplicate custom catalogue choices are prevented but historical lines and legitimate custom prices survive", () => {
  const existing = { id: "custom-meal", name: "Strictly Halaal Meal", quantity: 3, price: 720, unitPrice: 240 };
  assert.throws(() => normalizeInternalBookingAddons([existing], { allowCustomPricing: true }), /existing add-ons/);
  const saved = normalizeInternalBookingAddons([existing], { allowCustomPricing: true, existingAddons: [existing] });
  assert.equal(saved[0].name, existing.name);
  assert.equal(saved[0].price, 720);
  assert.throws(() => normalizeInternalBookingAddons([{ ...existing, description: "Separately agreed special service" }], { allowCustomPricing: true }), /existing add-ons/);
  const custom = { id: "custom-service", name: "Delivery", quantity: 2, price: 120, unitPrice: 60 };
  assert.equal(normalizeInternalBookingAddons([custom], { allowCustomPricing: true })[0].price, 120);
  assert.throws(() => normalizeInternalBookingAddons([custom, { ...custom, id: "custom-duplicate" }], { allowCustomPricing: true }), /already exists|already listed/);
});
