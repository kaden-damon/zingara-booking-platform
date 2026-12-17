import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { getAdminHomeCopy, getAdminNavigation } from "./adminNavigation.ts";
import { hasPermission, type StaffSession } from "./zingaraAccess.ts";

const noAccess = {
  canManageCommunications: false,
  canManageSettings: false,
  canManageWaitlist: false,
  canViewAnalytics: false,
  canViewBookingManagement: false,
  canViewCrm: false,
  canViewOperationsWorkspace: false,
};

test("daily navigation is derived from existing access without granting capabilities", () => {
  const navigation = getAdminNavigation({
    ...noAccess,
    canManageCommunications: true,
    canManageWaitlist: true,
    canViewBookingManagement: true,
    canViewCrm: true,
  });

  assert.deepEqual(
    navigation.primary.map((item) => item.label),
    ["Home", "Bookings", "Floor & Arrivals", "Customers"],
  );
  assert.deepEqual(
    navigation.more.map((item) => item.label),
    ["Communications", "Reviews", "System", "Academy"],
  );
});

test("Finance sees reports without irrelevant booking or Floor destinations", () => {
  const navigation = getAdminNavigation({ ...noAccess, canViewAnalytics: true });

  assert.deepEqual(
    navigation.primary.map((item) => item.label),
    ["Home", "Reports"],
  );
  assert.deepEqual(
    navigation.more.map((item) => item.label),
    ["System", "Academy"],
  );
});

test("Floor staff retain booking lookup and Floor while CRM and reports stay hidden", () => {
  const navigation = getAdminNavigation({
    ...noAccess,
    canViewBookingManagement: true,
    canViewOperationsWorkspace: true,
  });

  assert.deepEqual(
    navigation.primary.map((item) => item.label),
    ["Home", "Bookings", "Floor & Arrivals"],
  );
});

test("Management retains daily work, CRM, reports and relevant More destinations", () => {
  const navigation = getAdminNavigation({
    ...noAccess,
    canManageCommunications: true,
    canManageWaitlist: true,
    canViewAnalytics: true,
    canViewBookingManagement: true,
    canViewCrm: true,
    canViewOperationsWorkspace: true,
  });

  assert.deepEqual(
    navigation.primary.map((item) => item.label),
    ["Home", "Bookings", "Floor & Arrivals", "Customers", "Reports"],
  );
  assert.equal(navigation.more.some((item) => item.label === "Reviews"), true);
  assert.equal(navigation.more.some((item) => item.label === "Settings"), false);
});

test("Super Admin retains every shell destination", () => {
  const navigation = getAdminNavigation({
    canManageCommunications: true,
    canManageSettings: true,
    canManageWaitlist: true,
    canViewAnalytics: true,
    canViewBookingManagement: true,
    canViewCrm: true,
    canViewOperationsWorkspace: true,
  });

  assert.deepEqual(
    [...navigation.primary, ...navigation.more].map((item) => item.id),
    [
      "overview",
      "bookings",
      "operations",
      "customers",
      "analytics",
      "communications",
      "reviews",
      "settings",
      "platform-operations",
      "academy",
    ],
  );
});

test("Home guidance follows existing role responsibilities", () => {
  assert.match(getAdminHomeCopy("box-office"), /Bookings, payments/);
  assert.match(getAdminHomeCopy("floor-manager"), /Arrivals, check-in/);
  assert.match(getAdminHomeCopy("finance"), /Payments, outstanding/);
});

test("Box Office customer access follows saved booking authority, without Reports or Settings", () => {
  const staff: StaffSession = {
    id: "fixture", name: "Staff", username: "staff", venueId: "all",
    role: "box-office-staff",
    permissions: ["bookings:manage", "communications:manage", "tickets:validate", "waitlist:manage"],
  };
  const canManageBookings = hasPermission(staff, "bookings:manage");
  const canViewCrm = hasPermission(staff, "crm:read");
  const navigation = getAdminNavigation({
    ...noAccess,
    canManageCommunications: hasPermission(staff, "communications:manage"),
    canManageWaitlist: hasPermission(staff, "waitlist:manage"),
    canViewBookingManagement: canManageBookings,
    canViewCrm: canManageBookings || canViewCrm,
    canViewAnalytics: hasPermission(staff, "analytics:read"),
  });
  assert.equal(canViewCrm, false);
  assert.deepEqual(navigation.primary.map(item => item.label), ["Home", "Bookings", "Floor & Arrivals", "Customers"]);
  assert.deepEqual(navigation.more.map(item => item.label), ["Communications", "Reviews", "System", "Academy"]);
});

test("saved empty permissions override the role default", () => {
  const staff: StaffSession = {
    id: "fixture", name: "Staff", username: "staff", venueId: "all",
    role: "box-office-staff", permissions: [],
  };
  assert.equal(hasPermission(staff, "bookings:manage"), false);
  assert.equal(hasPermission(staff, "crm:read"), false);
});

test("actual Admin entry points agree with the existing customer API, retaining strict communication gates", () => {
  const page = readFileSync(new URL("../app/admin/page.tsx", import.meta.url), "utf8");
  const api = readFileSync(new URL("../app/api/admin/customer-management/route.ts", import.meta.url), "utf8");
  assert.match(page, /const canViewCustomerWorkspace = canManageBookings \|\| canViewCrm;/);
  assert.match(page, /canViewCrm: canViewCustomerWorkspace,/);
  assert.match(page, /activeAdminTab === "customers" && canViewCustomerWorkspace/);
  assert.equal((page.match(/canViewCustomerWorkspace/g) ?? []).length, 5);
  assert.match(api, /permissions.includes\("crm:read"\) \|\| permissions.includes\("bookings:manage"\)/);
  assert.match(page, /if \(!customerId \|\| !canViewCrm\)/);
  assert.match(page, /if \(!canViewCrm \|\| !canManageCommunications/);
  assert.ok(/const canViewAnalytics = hasPermission\(\s*currentStaff,\s*"analytics:read",?\s*\)/.test(page));
});
