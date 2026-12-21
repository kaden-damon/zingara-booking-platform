import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { requirePublicMaintenanceAvailable } from "./platformMaintenance";

const read = (path: string) => readFileSync(path, "utf8");
const route = read("src/app/api/admin/platform-operations/route.ts");
test("Operations never treats a bounded unordered booking sample as an outstanding total", () => {
  assert.match(route, /rpc\("platform_operations_payment_evidence"\)/);
  assert.doesNotMatch(route, /bookingRows\.filter/);
  const sql = read("supabase/migrations/20261221220000_platform_operations_payment_evidence.sql");
  assert.match(sql, /'payfastInProgress',null/);
  assert.match(sql, /'awaitingProviderConfirmation',null/);
  assert.match(sql, /archived_at is null/);
  assert.match(sql, /public_checkout_expires_at>now\(\)/);
  assert.match(sql, /revoke all.*from public,anon,authenticated/);
  assert.doesNotMatch(sql, /\b(insert into|update|delete from)\b/i);
});
test("staff presence cannot create anonymous customer journeys", () => {
  assert.match(route, /session\.session_type === "public" && session\.journey_id && !eventsByJourney/);
  assert.match(route, /event\.route\?\.startsWith\("\/admin"\)/);
});
test("ticket and delivery milestones never infer completion from booking lifecycle", () => {
  assert.match(route, /\["Tickets Ready", false\]/);
  assert.match(route, /\["Confirmation Sent", false\]/);
  assert.doesNotMatch(route, /communicationSent/);
  assert.match(route, /intersection\("payment_confirmed", "booking_reserved"\)/);
  assert.match(route, /operations: \["confirm_payfast_itn"\]/);
});
test("configuration-only checks are not presented as measured provider availability", () => {
  const source = read("src/app/api/admin/system-status/route.ts");
  assert.match(source, /Configured \/ unverified/);
  assert.match(source, /provider availability and payment processing are not verified/);
  assert.match(source, /Configuration only/);
});
test("six Operations sections retain advanced tools behind disclosure", () => {
  const source = read("src/app/admin/page.tsx");
  for (const label of ["Platform Overview", "Live Activity", "Bookings &amp; Payments", "System Health &amp; Performance", "Advanced Tools"]) assert.ok(source.includes(label));
  assert.match(read("src/app/admin/SystemMaintenancePanel.tsx"), /Maintenance Controls/);
  assert.match(source, /<details[^>]*>[\s\S]*Advanced Tools[\s\S]*Run Cleanup Now[\s\S]*Query Refund Status/);
});
test("both venues block payment starts during maintenance and reopen without calling a provider", async () => {
  for (const venue of ["cape-town", "johannesburg"]) {
    for (const enabled of [false, true, false]) {
      const client = { from(table: string) {
        assert.equal(table, "platform_preferences");
        return { select() { return this; }, eq() { return this; }, async maybeSingle() {
          return { data: { config: { public: { enabled, scope: "full", message: venue } } }, error: null };
        } };
      } };
      const response = await requirePublicMaintenanceAvailable(client as never, "payment");
      assert.equal(response?.status ?? null, enabled ? 503 : null);
    }
  }
});
