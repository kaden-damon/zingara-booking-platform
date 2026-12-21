import assert from "node:assert/strict";
import test from "node:test";
import { maintenanceSecondsRemaining } from "./maintenanceEstimate";
test("countdown stays anchored to activation across refresh and never grants reopening", () => {
  const activation = "2026-12-21T20:00:00Z";
  assert.equal(maintenanceSecondsRemaining(activation, Date.parse(activation)), 1800);
  assert.equal(maintenanceSecondsRemaining(activation, Date.parse("2026-12-21T20:05:00Z")), 1500);
  assert.equal(maintenanceSecondsRemaining(activation, Date.parse("2026-12-21T20:35:00Z")), 0);
  assert.equal(maintenanceSecondsRemaining(null, Date.now()), null);
});
