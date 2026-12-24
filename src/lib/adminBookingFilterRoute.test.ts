import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";
import vm from "node:vm";
import { normalizeStaffVenueScope } from "./staffLocations";
import { resolveBookingCreatedWindow } from "./bookingSalesFilters";
import { expandBookingAddonFilter } from "./bookingAddons";

const source = fs.readFileSync("src/app/api/admin/bookings/route.ts", "utf8");
const ast = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true);
const handler = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "GET")!;
const code = ts.transpileModule(handler.getText(ast).replace("export ", "") + "\n globalThis.handler = GET;", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

test("actual booking GET preserves role permissions, venue scopes and combined SAST filters", async () => {
  for (const permissions of [[], ["tickets:validate"], ["bookings:manage"]]) {
    for (const scope of [[], ["cape-town"], ["johannesburg"], ["all"]]) {
      const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
      const serviceClient = {
        rpc: async (name: string, args: Record<string, unknown>) => { calls.push({ name, args }); return { data: { ids: [], total: 0 }, error: null }; },
        from: (table: string) => { assert.equal(table, "promo_codes"); return { select: () => ({ order: async () => ({ data: [], error: null }) }) }; },
      };
      const context = vm.createContext({ Response, URL, console, resolveBookingCreatedWindow, expandBookingAddonFilter, normalizeStaffVenueScope,
        requireActiveStaff: async () => ({ staffProfile: { roles: { permissions }, venue_scope: scope }, serviceClient }),
        getRolePermissions: (role: { permissions: string[] }) => role.permissions,
        getBookingAddonFilterOptions: () => [], handler: undefined as unknown as (r: Request) => Promise<Response> });
      vm.runInContext(code, context);
      const response = await context.handler(new Request("https://example.invalid/api/admin/bookings?listPage=1&bookingCreatedDateFilter=specific&bookingCreatedSpecificDate=2026-12-16&bookingDate=2027-01-10&kind=corporate&archive=archived&attendance=confirmed&location=johannesburg&paymentStatus=fully-paid&source=data_import&sortKey=name&sortDirection=asc"));
      assert.equal(response.status, permissions.length ? 200 : 403);
      if (!permissions.length) { assert.equal(calls.length, 0); continue; }
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].args.p_authorized_venues, normalizeStaffVenueScope(scope));
      const f = calls[0].args.p_filters as Record<string, unknown>;
      assert.equal(f.createdFrom, "2026-12-15T22:00:00.000Z");
      assert.equal(f.createdToExclusive, "2026-12-16T22:00:00.000Z");
      for (const [key,value] of Object.entries({ bookingDate: "2027-01-10", kind: "corporate", archive: "archived", attendance: "confirmed", location: "johannesburg", paymentStatus: "fully-paid", source: "data_import", sortKey: "name", sortDirection: "asc" })) assert.equal(f[key], value);
    }
  }
});
