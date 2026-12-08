import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { PayFastRefundRequestError, queryPayFastRefundAvailability } from "./payfast/refunds";

const config = { configured: true, mode: "live" as const, apiUrl: "https://fixture.invalid", merchantId: "fixture", merchantKey: "fixture", passphrase: "fixture", returnUrl: "", cancelUrl: "", notifyUrl: "", onsiteProcessUrl: "", processUrl: "", validateUrl: "" };

test("refund availability preserves provider envelope error and HTTP status", async () => {
  await assert.rejects(queryPayFastRefundAvailability("fixture", config, async () =>
    new Response(JSON.stringify({ status: "failed", data: { response: false, message: "Refund API access is disabled" } }), { status: 403 })),
  (error: unknown) => error instanceof PayFastRefundRequestError && error.message === "Refund API access is disabled" && error.httpStatus === 403 && error.definiteRejection);
});

test("non-JSON provider failures retain HTTP classification without rendering HTML", async () => {
  await assert.rejects(queryPayFastRefundAvailability("fixture", config, async () => new Response("<html>Unavailable</html>", { status: 503 })),
    (error: unknown) => error instanceof PayFastRefundRequestError && error.message === "PayFast returned HTTP 503." && !error.definiteRejection);
});

test("refund modal performs read-only preflight only on intentional open and errors are red alerts", () => {
  const page=readFileSync(new URL("../app/admin/page.tsx",import.meta.url),"utf8");
  const open=page.slice(page.indexOf("async function openRefundBookingConfirmation"),page.indexOf("function closeRefundBookingConfirmation"));
  assert.match(open,/checkAvailability=true/);
  assert.match(open,/showWorkflowToast\(error instanceof Error[\s\S]*?"error"\)/);
  assert.match(page,/workflowToastTone === "error" \? "alert" : "status"/);
  assert.match(page,/border-red-300\/35 bg-red-950\/95 text-red-100/);
  const route=readFileSync(new URL("../app/api/admin/bookings/refund/route.ts",import.meta.url),"utf8");
  const get=route.slice(route.indexOf("export async function GET"),route.indexOf("export async function POST"));
  assert.match(get,/queryPayFastRefundAvailability/);
  assert.doesNotMatch(get,/submitPayFastRefund|\.insert\(|updateRefundAttempt/);
});
