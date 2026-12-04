import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { toAuditEvent, type AuditEventRow } from "./auditTrail.ts";

test("staff audit presentation retains immutable prior email without displaying it", () => {
  const row = { entity_reference: "previous@example.invalid", before_values: { email: "previous@example.invalid", role: "Super Admin" }, after_values: { email: "current@example.invalid" } } as unknown as AuditEventRow;
  const shown = toAuditEvent(row, "current@example.invalid");
  assert.equal(shown.entityReference, "current@example.invalid");
  assert.equal(shown.beforeValues.email, "Previous staff email retained in audit evidence");
  assert.equal(shown.beforeValues.role, "Super Admin");
  assert.equal(shown.afterValues.email, "current@example.invalid");
  assert.equal(row.before_values?.email, "previous@example.invalid");
  assert.equal(toAuditEvent(row).beforeValues.email, "previous@example.invalid");
});

test("acceptance and review attribution reuse existing identity and preserve access guards", async () => {
  const source = (path: string) => readFile(new URL(path, import.meta.url), "utf8");
  const register = await source("../app/api/admin/platform-governance/acceptance-register/route.ts");
  assert.match(register, /row\.id === acceptance\.staff_profile_id && row\.user_id === acceptance\.actor_auth_user_id/);
  assert.match(register, /email: staff\?\.email \|\| acceptance\.actor_email/);
  assert.match(register, /isPlatformOwnerIdentity/);
  for (const path of ["../app/api/admin/reviews/route.ts", "../app/api/admin/platform-feedback/route.ts"]) {
    const route = await source(path);
    assert.match(route, /staff:staff_profiles\(full_name,email\)/);
    assert.match(route, /displayReply/);
    assert.match(route, /requireActiveStaff/);
  }
  const audit = await source("../app/api/admin/audit-trail/route.ts");
  assert.match(audit, /row\.entity_type === "staff" && row\.entity_id/);
  assert.match(audit, /Audit Trail access is restricted/);
});
