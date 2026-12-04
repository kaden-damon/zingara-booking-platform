import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  calculateCorporateBuyoutCommercials,
  isActiveCorporateBuyoutState,
  isCorporateBuyoutShowEligible,
  validateCorporateBuyoutGuestTerms,
} from "./corporateBuyouts.ts";

const source = (path: string) =>
  readFile(new URL(path, import.meta.url), "utf8");

test("authorised blackout Buyouts preserve public closure and all other status restrictions", () => {
  assert.equal(isCorporateBuyoutShowEligible("active", false), true);
  assert.equal(isCorporateBuyoutShowEligible("blackout", true), true);
  assert.equal(isCorporateBuyoutShowEligible("blackout", false), false);
  for (const status of ["archived", "venue_closure", "special_event", "inactive", "sold_out"]) {
    assert.equal(isCorporateBuyoutShowEligible(status, true), false);
  }
});

test("all ten approved booking identities may create without system-management privileges", async () => {
  const { default: ts } = await import("typescript");
  const { runInNewContext } = await import("node:vm");
  const { bookingOperationalStaffIds, hasBookingOperationalAuthority } = await import("./bookingOperationalAuthority.ts");
  const route = await source("../app/api/admin/corporate-buyouts/route.ts");
  const ast = ts.createSourceFile("route.ts", route, ts.ScriptTarget.Latest, true);
  const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "canCreate");
  assert.ok(declaration);
  const context = { exports: {} as { allowed: (auth: unknown) => boolean }, hasBookingOperationalAuthority,
    roleRow: (auth: { permissions: string[] }) => auth.permissions, getRolePermissions: (permissions: string[]) => permissions };
  runInNewContext(ts.transpileModule(`${declaration.getText(ast)}\nexports.allowed=canCreate;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, context);
  for (const id of bookingOperationalStaffIds) {
    assert.equal(context.exports.allowed({ staffProfile: { id, active: true }, permissions: ["bookings:manage"] }), true);
    assert.equal(context.exports.allowed({ staffProfile: { id, active: false }, permissions: ["bookings:manage"] }), false);
    assert.equal(context.exports.allowed({ staffProfile: { id, active: true }, permissions: [] }), false);
  }
  assert.equal(context.exports.allowed({ staffProfile: { id: "unrelated", active: true }, permissions: ["bookings:manage"] }), false);
  assert.equal(context.exports.allowed({ staffProfile: { id: "existing-manager", active: true }, permissions: ["bookings:manage", "settings:manage"] }), true);
});

test("atomic creation matches active company associations and authorised blackout access", async () => {
  const sql = await source("../../supabase/migrations/20261204120000_buyout_creation_operational_access.sql");
  assert.match(sql, /s\.user_id=p_actor_auth_user_id and s\.active/);
  assert.match(sql, /p\.key='bookings:manage'/);
  assert.match(sql, /BUYOUT_CREATION_PERMISSION_REQUIRED/);
  assert.match(sql, /customer_company_associations a[\s\S]*a\.removed_at is null/);
  assert.match(sql, /v_show\.status::text='blackout' and public\.has_booking_operational_authority/);
  assert.doesNotMatch(sql, /(update|insert into|delete from) public\.(shows|customers|companies|payments)/i);
});

test("blackout creation includes only recorded owner authority alongside approved Box Office identities", async () => {
  const route = await source("../app/api/admin/corporate-buyouts/route.ts");
  assert.match(route, /hasBookingOperationalAuthority\(auth.staffProfile\) \|\| hasPlatformOwnerBinding\(auth.staffProfile, auth.user\)/);
  const sql = await source("../../supabase/migrations/20261204150000_buyout_owner_and_verified_reopen.sql");
  assert.match(sql, /o.staff_profile_id=p_actor_staff_profile_id/);
  assert.match(sql, /o.auth_user_id=p_actor_auth_user_id and o.authority='platform-owner'/);
});

test("agreed Buyout pricing appends its final evidence without rewriting creation history", async () => {
  const sql = await source("../../supabase/migrations/20261204153000_buyout_agreed_price_append_only_audit.sql");
  const replacement = sql.split("$patch$")[1];
  assert.match(replacement, /insert into public.audit_events/);
  assert.match(replacement, /corporate.buyout.pricing_reconciled/);
  assert.match(replacement, /a.after_values/);
  assert.doesNotMatch(replacement, /update public.audit_events|delete from public.audit_events/);
  assert.match(sql, /BUYOUT_PRICED_AUDIT_FUNCTION_DRIFT/);
});

test("Grand Society and Private Salon gratuity retain their respective original agreed bases", () => {
  const packageTerms = { includedGuestCount: 400, maximumGuestCount: null };
  const grand = calculateCorporateBuyoutCommercials({ guestCount: 400, package: {
    ...packageTerms, baseAmount: 742500, gratuityAmount: 92812.50, vatAmount: 111375, totalAmount: 946687.50,
  } });
  const salon = calculateCorporateBuyoutCommercials({ guestCount: 400, package: {
    ...packageTerms, baseAmount: 590000, gratuityAmount: 73750, vatAmount: 88500, totalAmount: 752250,
  } });
  assert.equal(grand.gratuityAmount, 742500 * 0.125);
  assert.equal(salon.gratuityAmount, 590000 * 0.125);
  const custom = calculateCorporateBuyoutCommercials({ guestCount: 400, customAgreedTotalAmount: 684400,
    package: { ...packageTerms, baseAmount: 590000, gratuityAmount: 73750, vatAmount: 88500, totalAmount: 752250 },
  });
  assert.equal(custom.totalAmount, 684400);
  assert.equal(custom.gratuityAmount, 67098.04);
  assert.notEqual(custom.gratuityAmount, 73750);
});

const packages = [
  [590000, 73750, 88500, 752250],
  [655600, 81950, 98340, 835890],
  [742500, 92812.5, 111375, 946687.5],
] as const;

test("the three fixed packages reconcile exactly", () => {
  for (const [base, gratuity, vat, total] of packages) {
    assert.equal(base + gratuity + vat, total);
    assert.equal(
      calculateCorporateBuyoutCommercials({
        guestCount: 250,
        package: {
          baseAmount: base,
          gratuityAmount: gratuity,
          includedGuestCount: 400,
          maximumGuestCount: null,
          totalAmount: total,
          vatAmount: vat,
        },
      }).totalAmount,
      total,
    );
  }
});

test("250 and 400 guests retain the full fixed package price", () => {
  const packageRow = {
    baseAmount: 590000,
    gratuityAmount: 73750,
    includedGuestCount: 400,
    maximumGuestCount: null,
    totalAmount: 752250,
    vatAmount: 88500,
  };
  assert.equal(calculateCorporateBuyoutCommercials({ guestCount: 250, package: packageRow }).totalAmount, 752250);
  assert.equal(calculateCorporateBuyoutCommercials({ guestCount: 400, package: packageRow }).totalAmount, 752250);
});

test("guests above 400 fail closed without approved quote terms", () => {
  assert.equal(
    validateCorporateBuyoutGuestTerms({
      guestCount: 401,
      includedGuestCount: 400,
      maximumGuestCount: null,
      additionalGuestRate: null,
    }),
    "Add the approved extra-guest rate and maximum to the quote before continuing.",
  );
  assert.equal(
    validateCorporateBuyoutGuestTerms({
      guestCount: 421,
      includedGuestCount: 400,
      maximumGuestCount: 420,
      additionalGuestRate: 1500,
    }),
    "This quote allows up to 420 guests.",
  );
});

test("only active lifecycle states block public sale", () => {
  for (const state of ["provisional", "awaiting_payment", "fully_paid", "confirmed"]) {
    assert.equal(isActiveCorporateBuyoutState(state), true);
  }
  assert.equal(isActiveCorporateBuyoutState("released"), false);
  assert.equal(isActiveCorporateBuyoutState("cancelled"), false);
});

test("migration creates one booking and one buyout with immutable snapshots", async () => {
  const migration = await source("../../supabase/migrations/20261007220000_phase_48_corporate_full_show_buyouts.sql");
  assert.match(migration, /insert into public\.bookings[\s\S]*insert into public\.corporate_buyouts/);
  assert.doesNotMatch(migration, /insert into public\.bookings[\s\S]*insert into public\.bookings/);
  assert.match(migration, /package_snapshot jsonb not null/);
  assert.match(migration, /commercialModel', 'fixed-buyout-package'/);
  assert.match(migration, /corporate_buyouts_one_active_show_idx/);
  assert.match(migration, /corporate_buyouts_idempotency_key_idx/);
});

test("creation snapshots existing entitlement and validates Buyout operational capacity independently", async () => {
  const migration = await source("../../supabase/migrations/20261008090000_phase_48_1a_buyout_existing_booking_review.sql");
  assert.doesNotMatch(migration, /BUYOUT_SHOW_HAS_BOOKINGS/);
  assert.match(migration, /booking_status::text in \('new', 'confirmed', 'pending_payment', 'checked_in'\)/);
  assert.match(migration, /'preExistingBookings', v_preexisting_bookings/);
  assert.match(migration, /'preExistingBookingCount', v_active_booking_count/);
  assert.match(migration, /'preExistingGuestCount', v_active_guest_count/);
  assert.match(migration, /booking_capacity_zone_effective_limit/);
  assert.match(migration, /BUYOUT_OPERATIONAL_CAPACITY_EXCEEDED/);
  assert.doesNotMatch(migration, /update public\.venue_settings/);
});

test("public availability and database insert boundaries both block an active buyout", async () => {
  const [availability, migration, route] = await Promise.all([
    source("./supabase/publicShowAvailability.ts"),
    source("../../supabase/migrations/20261007220000_phase_48_corporate_full_show_buyouts.sql"),
    source("../app/api/shows/route.ts"),
  ]);
  assert.match(availability, /corporate_buyouts/);
  assert.match(availability, /showPubliclyBookable[\s\S]*!hasFullShowBuyout/);
  assert.match(migration, /bookings_public_buyout_guard/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(route, /loadActiveCorporateBuyoutSummaries/);
});

test("unknown zone allocation remains explicit and never creates four bookings", async () => {
  const migration = await source("../../supabase/migrations/20261007220000_phase_48_corporate_full_show_buyouts.sql");
  assert.match(migration, /allocated_guest_count \+ unallocated_guest_count = current_guest_count/);
  assert.match(migration, /'Full Show Buyout', null/);
  assert.match(migration, /zone_allocations = coalesce/);
  assert.doesNotMatch(migration, /guest_count\s*\/\s*4/);
});

test("ticket identities are deferred and only missing approved identities are issued", async () => {
  const migration = await source("../../supabase/migrations/20261007220000_phase_48_corporate_full_show_buyouts.sql");
  assert.match(migration, /'ticketIssuanceDeferred', true/);
  assert.match(migration, /issue_corporate_buyout_tickets_atomic/);
  assert.match(migration, /where not exists \(select 1 from public\.tickets/);
  assert.match(migration, /p_ticket_entitlement_count > v_before\.current_guest_count/);
});

test("release is explicit, revision checked, audited, and payment safe", async () => {
  const migration = await source("../../supabase/migrations/20261007220000_phase_48_corporate_full_show_buyouts.sql");
  assert.match(migration, /release_corporate_buyout_atomic/);
  assert.match(migration, /v_before\.revision <> p_expected_revision/);
  assert.match(migration, /BUYOUT_RELEASE_PAYMENT_REVIEW_REQUIRED/);
  assert.match(migration, /corporate\.buyout\.released/);
  assert.match(migration, /cancel_booking_atomic/);
});

test("payment-driven confirmation is state-safe and independently audited", async () => {
  const migration = await source("../../supabase/migrations/20261007223000_phase_48_buyout_payment_state_audit.sql");
  assert.match(migration, /new\.amount_paid >= new\.total_amount/);
  assert.match(migration, /new\.balance_outstanding = 0/);
  assert.match(migration, /new\.payment_status::text = 'fully_paid'/);
  assert.match(migration, /state in \('provisional','awaiting_payment','fully_paid'\)/);
  assert.match(migration, /corporate\.buyout\.payment_confirmed/);
  assert.match(migration, /insert into public\.audit_events/);
});

test("package configuration supports effective dates and audited version changes", async () => {
  const migration = await source("../../supabase/migrations/20261007224500_phase_48_buyout_package_lifecycle_audit.sql");
  assert.match(migration, /active_from timestamptz/);
  assert.match(migration, /active_until timestamptz/);
  assert.match(migration, /corporate_buyout_packages_active_window_check/);
  assert.match(migration, /corporate\.buyout\.package\.updated/);
  assert.match(migration, /corporate\.buyout\.package\.installed/);
  assert.match(migration, /Disputed terms remain unset/);
});

test("staff UI moves Buyout creation to the selected calendar show", async () => {
  const [ui, admin, route] = await Promise.all([
    source("../app/admin/CorporateBuyoutCreator.tsx"),
    source("../app/admin/page.tsx"),
    source("../app/api/admin/corporate-buyouts/route.ts"),
  ]);
  assert.doesNotMatch(ui, /Choose performance/);
  assert.doesNotMatch(ui, />Group Booking</);
  assert.match(admin, /href="\/book\?staffCheckout=1&bookingType=corporate"/);
  assert.match(admin, /setIsCalendarBuyoutOpen\(true\)/);
  assert.match(admin, /id: calendarBookingShow\.supabaseId \?\? calendarBookingShow\.id/);
  assert.match(ui, /Venue/);
  assert.match(ui, /Date/);
  assert.match(ui, /Time/);
  assert.match(ui, /aria-label="Create Company and Contact"/);
  assert.match(ui, /Review Bookings/);
  assert.match(route, /\.eq\("show_id", showId\)/);
  assert.match(ui, /Create this Buyout\?/);
  assert.match(ui, /Public booking will close for this performance\. Existing bookings will not be changed\./);
  assert.match(ui, /You can still create the Buyout\. These bookings will stay unchanged and need to be moved\./);
  assert.match(ui, /Existing bookings need review/);
  assert.match(ui, /onClick=\{\(\) => setConfirming\(false\)\}/);
});

test("selected-show bootstrap remains bounded and release management remains available", async () => {
  const [route, client, manager] = await Promise.all([
    source("../app/api/admin/corporate-buyouts/route.ts"),
    source("./supabase/corporateBuyouts.ts"),
    source("../app/admin/CorporateBuyoutManager.tsx"),
  ]);
  assert.match(client, /\?showId=/);
  assert.match(route, /if \(showId\)[\s\S]*\.eq\("id", showId\)/);
  assert.match(route, /activeBookingCount: conflicts\.length/);
  assert.match(route, /activeGuestCount: conflicts\.reduce/);
  assert.doesNotMatch(route, /conflicts\.length === 0/);
  assert.match(manager, /Active Buyouts/);
  assert.match(manager, /releaseCorporateBuyout/);
});

test("Buyout review remains derived, bounded, and separate from booking state", async () => {
  const [server, bookingRoute, admin, migration] = await Promise.all([
    source("./supabase/corporateBuyoutsServer.ts"),
    source("../app/api/admin/bookings/route.ts"),
    source("../app/admin/page.tsx"),
    source("../../supabase/migrations/20261008090000_phase_48_1a_buyout_existing_booking_review.sql"),
  ]);
  assert.match(server, /preExistingBookings/);
  assert.match(server, /candidate\?\.show_id === row\.show_id/);
  assert.match(server, /activeBookingStatuses\.has/);
  assert.match(bookingRoute, /loadCorporateBuyoutBookingReviewReasons/);
  assert.match(server, /Existing booking on Buyout show — needs to be moved/);
  assert.match(admin, /reviewCalendarBuyoutBookings/);
  assert.match(admin, /setIsBuyoutReviewMode\(true\)/);
  assert.match(admin, /isBuyoutReviewMode[\s\S]*\? "all"/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /BUYOUT_SHOW_ALREADY_OWNED/);
  assert.match(migration, /pre_existing_bookings/);
  assert.doesNotMatch(migration, /update public\.bookings/);
});

test("Buyout modal bootstrap depends on stable show identity", async () => {
  const ui = await source("../app/admin/CorporateBuyoutCreator.tsx");
  assert.match(ui, /const selectedShowId = selectedShow\?\.id/);
  assert.match(ui, /\[open, selectedShowId, trainingBootstrap\]/);
  assert.doesNotMatch(ui, /\[open, selectedShow\]/);
});

test("show and public calendar surfaces display the dedicated Buyout state", async () => {
  const [admin, publicPage] = await Promise.all([
    source("../app/admin/page.tsx"),
    source("../app/book/page.tsx"),
  ]);
  assert.match(admin, /show\.fullShowBuyout/);
  assert.match(admin, /label: "Buyout"/);
  assert.match(publicPage, /"full-show-buyout": "Buyout"/);
  assert.match(publicPage, /show\.fullShowBuyout/);
});

test("custom agreed Buyout totals and venue package versions remain snapshotted", async () => {
  const result = calculateCorporateBuyoutCommercials({
    customAgreedTotalAmount: 684_400,
    guestCount: 400,
    package: {
      baseAmount: 590_000,
      gratuityAmount: 73_750,
      includedGuestCount: 400,
      maximumGuestCount: null,
      totalAmount: 752_250,
      vatAmount: 88_500,
    },
  });
  assert.equal(result.totalAmount, 684_400);
  assert.equal(
    Math.round(
      (result.baseAmount + result.gratuityAmount + result.vatAmount) * 100,
    ),
    68_440_000,
  );

  const migration = await source(
    "../../supabase/migrations/20261106160000_corporate_buyout_pricing_corrections.sql",
  );
  assert.match(migration, /unique \(venue_key, code, version\)/);
  assert.match(migration, /save_corporate_buyout_package_version_atomic/);
  assert.match(migration, /create_corporate_buyout_priced_atomic/);
  assert.match(migration, /customAgreedPrice/);
  assert.match(migration, /package_snapshot = package_snapshot \|\|/);
});
