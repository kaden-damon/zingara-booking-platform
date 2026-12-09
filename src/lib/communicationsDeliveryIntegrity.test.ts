import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import { sendZingaraEmail } from "./email/smtp";
import { staffEmailDispatch, loadPersonalEmailSubscriptions } from "./email/staffEmailNotifications";
import { runDailyWaitlistReminder } from "./workflows/dailyWaitlistReminder";
import { runDailyBookingReview, managementReportItems } from "./workflows/dailyBookingReview";
import { sendImmediateReviewAlert, runDailyReviewSummary, loadReviewManagementConfiguration } from "./workflows/reviewManagement";

// Deliberately schema-flexible, isolated relational fixture; never an external client.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
const sent: Row[] = [];
nodemailer.createTransport = (() => ({ sendMail: async (mail: Row) => { sent.push(mail); return { accepted: mail.to }; } })) as typeof nodemailer.createTransport;
process.env.EMAIL_USERNAME = "synthetic-auth@example.invalid";
process.env.EMAIL_PASSWORD = "synthetic-not-a-secret";
process.env.EMAIL_HOST = "never-connected.invalid";
const now = new Date("2026-12-10T08:15:00+02:00");
const owner = "owner", creator = "creator";
const activeSince = "2026-12-01T00:00:00Z";
const permissions = [{ permissions: { key: "bookings:manage" } }, { permissions: { key: "settings:manage" } }];

function fixture() {
  const tables: Record<string, Row[]> = {
    staff_profiles: [
      { id: owner, email: "manager@example.invalid", full_name: "Manager", active: true, role_id: "role", roles: { role_permissions: permissions } },
      { id: creator, email: "creator@example.invalid", full_name: "Creator", active: true, role_id: "role", roles: { role_permissions: permissions } },
    ],
    roles: [{ id: "role", role_permissions: permissions }],
    staff_email_subscriptions: [{ staff_profile_id: owner, notification_key: "daily-booking-review", enabled: false }],
    management_email_notification_routes: ["daily-waitlist-reminder", "new-waitlist-enquiry", "secret-guest-list", "attendance-confirmations", "corporate-enquiry", "invoice-request-reminders", "new-review-alert"].map((key) => ({
      notification_key: key, enabled: true, to_staff_profile_ids: [creator], cc_staff_profile_ids: [owner],
      email_event_settings: { confirmed: true, declined: true }, updated_at: activeSince,
    })),
    daily_booking_review_configuration: [{ id: true, enabled: true, activated_at: activeSince, scheduled_time: "08:00:00", subject: "Daily {{reportDate}}" }],
    review_management_configuration: [{ id: true, daily_enabled: true, immediate_enabled: false, daily_activated_at: activeSince,
      immediate_activated_at: null, daily_time: "08:00:00", daily_recipient_staff_ids: [creator, owner], immediate_recipient_staff_ids: [] }],
    bookings: [false, true].map((corporate, index) => ({ id: `booking-${index}`, booking_reference: corporate ? "CORPORATE-FIXTURE" : "STANDARD-FIXTURE",
      booking_source: corporate ? "corporate" : "online", booking_origin: corporate ? "corporate" : "customer_public", created_by_staff_id: creator,
      company_name: corporate ? "Synthetic Company" : null, customer_id: "customer", show_id: "show", table_id: null, guest_count: 4,
      archived_at: null, booking_status: "confirmed", payment_status: "paid", amount_paid: 100, total_amount: 100, balance_outstanding: 0,
      updated_at: activeSince, public_checkout_superseded_by: null })),
    shows: [{ id: "show", date: "2026-12-18", time: "18:00:00", venue: "cape-town", name: "Synthetic Show" }],
    customers: [{ id: "customer", first_name: "Synthetic", surname: "Guest" }],
    show_tables: [], duplicate_booking_review_dispositions: [], audit_events: [], communications: [], staff_email_notification_deliveries: [],
    daily_booking_review_deliveries: [], review_management_alert_deliveries: [], review_management_daily_deliveries: [],
    review_invitations: [{ id: "invitation", invitation_type: "automated_verified" }],
    guest_reviews: [{ id: "review", invitation_id: "invitation", show_id: "show", submitted_at: "2026-12-09T12:00:00Z", rating: 4,
      review_text: "Synthetic feedback", public_display_name: "Synthetic Guest", moderation_status: "needs_review", venue: "cape-town", verified_guest: true }],
    waitlist_entries: [{ id: "waitlist", guest_count: 4, status: "active", created_at: activeSince, notes: null,
      customer: { first_name: "Synthetic", surname: "Guest", email: "guest@example.invalid", mobile: "000" },
      show: { date: "2026-12-18", time: "18:00:00", venue: "cape-town" } }],
  };
  const claims = new Set<string>();
  const state = { tables, claims, onClaim: () => {}, writes: [] as string[] };
  const client = {
    from(table: string) {
      assert.ok(table in tables, `Unexpected table ${table}`);
      const filters: Array<(row: Row) => boolean> = [];
      let operation = "select", values: Row | Row[], single = false, head = false;
      const q: any = {
        select(_?: string, options?: Row) { head = options?.head === true; return q; },
        eq(key: string, value: unknown) { filters.push((row) => row[key] === value); return q; },
        in(key: string, values: unknown[]) { filters.push((row) => values.includes(row[key])); return q; },
        is(key: string, value: unknown) { return q.eq(key, value); },
        not(key: string, _op: string, value: unknown) { filters.push((row) => row[key] !== value); return q; },
        gte(key: string, value: string) { filters.push((row) => row[key] >= value); return q; },
        lt(key: string, value: string) { filters.push((row) => row[key] < value); return q; },
        order() { return q; }, limit() { return q; }, range() { return q; },
        maybeSingle() { single = true; return q; },
        insert(input: Row | Row[]) { operation = "insert"; values = input; return q; },
        update(input: Row) { operation = "update"; values = input; return q; },
        then(resolve: (value: unknown) => unknown) {
          let rows = tables[table].filter((row) => filters.every((filter) => filter(row)));
          if (operation !== "select") state.writes.push(table);
          if (operation === "insert") {
            rows = (Array.isArray(values) ? values : [values]).map((row) => ({ id: randomUUID(), ...row }));
            if (table === "communications") for (const row of rows) if (row.batch_id) assert.match(row.batch_id, /^[0-9a-f-]{36}$/i, "communications.batch_id must be UUID");
            tables[table].push(...rows);
          }
          if (operation === "update") rows.forEach((row) => Object.assign(row, values));
          return Promise.resolve(resolve({ data: head ? null : single ? rows[0] ?? null : rows, count: rows.length, error: null }));
        },
      };
      return q;
    },
    async rpc(name: string, args: Row) {
      if (name.startsWith("complete_")) return { data: null, error: null };
      const key = `${name}:${args.p_notification_key ?? ""}:${args.p_event_key ?? args.p_review_id ?? args.p_report_date}:${args.p_staff_profile_id ?? ""}`;
      if (claims.has(key)) return { data: null, error: null };
      claims.add(key); state.onClaim();
      return { data: name === "claim_staff_email_notification_delivery" ? randomUUID() : true, error: null };
    },
  } as unknown as SupabaseClient;
  return { ...state, state, client, route: (key: string) => tables.management_email_notification_routes.find((row) => row.notification_key === key)!,
    preference(key: string, enabled: boolean) { const existing = tables.staff_email_subscriptions.find((row) => row.staff_profile_id === owner && row.notification_key === key);
      if (existing) existing.enabled = enabled; else tables.staff_email_subscriptions.push({ staff_profile_id: owner, notification_key: key, enabled }); } };
}

test.beforeEach(() => { sent.length = 0; });

test("SMTP is never reached for disabled, empty or unverifiable dispatch gates", async () => {
  for (const dispatch of [async () => false as const, async () => ({ to: [] }), async () => { throw Error("settings unavailable"); }]) {
    assert.equal((await sendZingaraEmail({ to: "guest@example.invalid", message: "test", dispatch })).ok, false);
  }
  assert.equal(sent.length, 0);
});
test("SMTP uses latest recipients and preserves approved From independently of authentication", async () => {
  assert.equal((await sendZingaraEmail({ to: "stale@example.invalid", message: "test", dispatch: async () => ({ to: ["current@example.invalid"] }) })).ok, true);
  assert.deepEqual(sent[0].to, ["current@example.invalid"]); assert.equal(sent[0].from.address, "bookings@zingara.co.za");
});
test("routed workflow OFF and attendance YES/NO controls independently gate dispatch", async () => {
  const f = fixture(); const route = f.route("attendance-confirmations");
  route.enabled = false; assert.equal(await staffEmailDispatch(f.client, "attendance-confirmations")(), false);
  route.enabled = true; route.email_event_settings.confirmed = false;
  assert.equal(await staffEmailDispatch(f.client, "attendance-confirmations", { event: "confirmed" })(), false);
  assert.ok(await staffEmailDispatch(f.client, "attendance-confirmations", { event: "declined" })());
});
test("personal waitlist OFF removes management CC without removing other staff", async () => {
  const f = fixture(); f.preference("new-waitlist-enquiry", false);
  assert.deepEqual(await staffEmailDispatch(f.client, "new-waitlist-enquiry")(), { to: ["creator@example.invalid"], cc: [] });
});
test("management copy preferences default OFF and remain distinct from personal daily reports", async () => {
  const f = fixture(); const prefs = await loadPersonalEmailSubscriptions(f.client, owner);
  for (const key of ["daily-booking-review", "management-standard-booking-reviews", "management-corporate-booking-reviews"]) assert.equal(prefs.find((row) => row.key === key)?.enabled, false);
});
test("future daily Waitlist send uses durable UUID communication linkage and deduplicates", async () => {
  const f = fixture(); f.preference("daily-waitlist-reminder", false);
  assert.equal((await runDailyWaitlistReminder(f.client, now)).sent, true);
  assert.equal(sent.length, 1); assert.deepEqual(sent[0].cc, []);
  assert.equal(f.tables.communications[0].status, "sent");
  assert.equal((await runDailyWaitlistReminder(f.client, now)).sent, false); assert.equal(sent.length, 1);
});
test("Waitlist disabled after claim suppresses queued dispatch without sending", async () => {
  const f = fixture(); f.state.onClaim = () => { f.route("daily-waitlist-reminder").enabled = false; };
  assert.equal((await runDailyWaitlistReminder(f.client, now)).sent, false);
  assert.equal(sent.length, 0); assert.equal(f.tables.communications[0].status, "suppressed");
});
test("organisation Daily Booking Review OFF prevents all creator and management reports", async () => {
  const f = fixture(); f.tables.daily_booking_review_configuration[0].enabled = false;
  await runDailyBookingReview(f.client, now); assert.equal(sent.length, 0); assert.equal(f.claims.size, 0);
});
test("Kaden-style opt-out leaves creator report intact without management copies", async () => {
  const f = fixture(); await runDailyBookingReview(f.client, now);
  assert.equal(sent.length, 1); assert.deepEqual(sent[0].to, ["creator@example.invalid"]); assert.deepEqual(sent[0].cc, []);
  assert.ok(f.writes.every((table) => ["audit_events", "communications", "staff_email_notification_deliveries"].includes(table)));
});
for (const corporate of [false, true]) test(`${corporate ? "Corporate" : "Standard"} management copy contains only the independently selected booking category`, async () => {
  const f = fixture(); f.preference(corporate ? "management-corporate-booking-reviews" : "management-standard-booking-reviews", true);
  await runDailyBookingReview(f.client, now); assert.equal(sent.length, 2);
  const copy = sent.find((mail) => mail.to[0] === "manager@example.invalid")!;
  assert.ok(copy.text.includes(corporate ? "CORPORATE-FIXTURE" : "STANDARD-FIXTURE"));
  assert.ok(!copy.text.includes(corporate ? "STANDARD-FIXTURE" : "CORPORATE-FIXTURE"));
});
test("daily booking organisation disable after claim blocks the pending report", async () => {
  const f = fixture(); f.state.onClaim = () => { f.tables.daily_booking_review_configuration[0].enabled = false; };
  await runDailyBookingReview(f.client, now); assert.equal(sent.length, 0);
});
test("creator personal opt-out does not disable independently requested management copies", async () => {
  const f = fixture(); f.tables.staff_email_subscriptions.push({ staff_profile_id: creator, notification_key: "daily-booking-review", enabled: false });
  f.preference("management-corporate-booking-reviews", true);
  await runDailyBookingReview(f.client, now);
  assert.equal(sent.length, 1); assert.deepEqual(sent[0].to, ["manager@example.invalid"]);
  assert.ok(sent[0].text.includes("CORPORATE-FIXTURE")); assert.ok(!sent[0].text.includes("STANDARD-FIXTURE"));
});
test("immediate review canonical route overrides obsolete conflicting configuration", async () => {
  const f = fixture(); f.route("new-review-alert").enabled = false;
  f.tables.review_management_configuration[0].immediate_enabled = true;
  assert.equal((await loadReviewManagementConfiguration(f.client)).immediateEnabled, false);
  assert.equal((await sendImmediateReviewAlert(f.client, "review")).sent, false); assert.equal(sent.length, 0);
});
test("enabled immediate review route sends once even if obsolete switch was OFF", async () => {
  const f = fixture(); assert.equal((await sendImmediateReviewAlert(f.client, "review")).sent, true);
  await sendImmediateReviewAlert(f.client, "review"); assert.equal(sent.length, 1);
});
test("review alert switched OFF after claim cannot leave as a pending send", async () => {
  const f = fixture(); f.state.onClaim = () => { f.route("new-review-alert").enabled = false; };
  assert.equal((await sendImmediateReviewAlert(f.client, "review")).sent, false); assert.equal(sent.length, 0);
});
test("daily guest-review summary respects personal opt-out without removing other staff", async () => {
  const f = fixture(); f.preference("daily-review-summary", false);
  assert.equal((await runDailyReviewSummary(f.client, now)).sent, true);
  assert.deepEqual(sent[0].to, ["creator@example.invalid"]); assert.deepEqual(sent[0].cc, []);
});
test("daily guest-review summary organisation OFF prevents pending sends", async () => {
  const f = fixture(); f.tables.review_management_configuration[0].daily_enabled = false;
  assert.equal((await runDailyReviewSummary(f.client, now)).sent, false); assert.equal(sent.length, 0);
});
test("category selection never changes source report items", () => {
  const items = [{ corporate: false }, { corporate: true }] as Parameters<typeof managementReportItems>[0];
  assert.equal(managementReportItems(items, false, false).length, 0); assert.equal(items.length, 2);
});
