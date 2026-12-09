import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const sql = await readFile(new URL("../../supabase/migrations/20261209130000_authorised_discovery_booth_capacity.sql", import.meta.url), "utf8");

test("Discovery capacity approval is bounded to the exact performance, booking and two seats", () => {
  for (const guard of ["c5939c46-4b17-410e-a06d-40bcf65a4e5f", "b247e9e4-5026-45fb-b1f8-0935327d5335", "ZNG-X6LKCK", "approved_show.date='2026-12-10'", "approved_show.venue='johannesburg'", "approval.seats=2 and approval.approved_maximum=8", "least(coalesce(sum(approval.seats),0),2)"]) assert.ok(sql.includes(guard));
  assert.match(sql, /CAPACITY_FUNCTION_DRIFT/);
  assert.match(sql, /kaden-vanessa-dec11-operational|sum\(approval\.seats\),0\),7/);
});

test("approval retains owner permission, audit, revision-state, lock and duplicate safeguards", () => {
  for (const guard of ["platform_owner_bindings", "staff.active", "permission.key='tables:manage'", "actor_auth_user_id", "evidence.after_values @>", "pg_advisory_xact_lock", "BOOKING_EDIT_LOCKED", "DISCOVERY_BOOKING_STATE_CHANGED", "DISCOVERY_CAPACITY_STATE_CHANGED", "DISCOVERY_APPROVAL_STATE_CHANGED"]) assert.ok(sql.includes(guard));
});

test("public capacity, unrelated records and existing function grants remain untouched", () => {
  assert.match(sql, /booking_capacity_zone_limit\('royal-booths'\)<>138/);
  assert.doesNotMatch(sql, /(?:insert into|update|delete from) public\.(?:bookings|show_tables|venue_tables|venue_settings|payments|tickets)\b/i);
  assert.doesNotMatch(sql, /(?:grant|revoke|disable trigger|session_replication_role)/i);
});
