import assert from "node:assert/strict";
import { mock, test } from "node:test";
import nodemailer from "nodemailer";
import type { OperationalCommunicationKind } from "../customerCommunicationPreferences.ts";

const createTransport = nodemailer.createTransport.bind(nodemailer);
const messages: string[] = [];
let allowed = true;
mock.module("nodemailer", {
  defaultExport: {
    createTransport: (config: { auth: { user: string; pass: string }; requireTLS: boolean }) => {
      assert.deepEqual(config.auth, { user: "Kayden@zingara.co.za", pass: "fixture-password" });
      assert.equal(config.requireTLS, true);
      const transport = createTransport({ streamTransport: true, buffer: true, newline: "windows" });
      return {
        sendMail: async (mail: Parameters<typeof transport.sendMail>[0]) => {
          const result = await transport.sendMail(mail);
          messages.push(String(result.message));
          return result;
        },
      };
    },
  },
});
mock.module("@/lib/supabase/serverAdmin", {
  namedExports: { getServiceClient: () => ({}) },
});
mock.module("@/lib/supabase/customerCommunicationSuppression", {
  namedExports: { checkCustomerOperationalCommunication: async () => ({ allowed, reason: "Fixture pause" }) },
});
const { getZingaraEmailSender, sendOperationalCustomerEmail, sendZingaraEmail } = await import("./smtp.ts");

process.env.EMAIL_USERNAME = "Kayden@zingara.co.za";
process.env.EMAIL_PASSWORD = "fixture-password";
process.env.EMAIL_FROM_ADDRESS = "Kayden@zingara.co.za";

function headers() {
  return messages.at(-1)!.split("\r\n\r\n")[0].replace(/\r\n[ \t]+/g, " ");
}

test("both existing sender identities use bookings, never the SMTP login or legacy From setting", () => {
  assert.deepEqual(getZingaraEmailSender(), { name: "Zingara Bookings", address: "bookings@zingara.co.za" });
  assert.deepEqual(getZingaraEmailSender("review"), { name: "Zingara", address: "bookings@zingara.co.za" });
});

test("all customer communication kinds produce branded MIME headers at both venues", async () => {
  const kinds: OperationalCommunicationKind[] = [
    "booking_confirmation", "booking_feedback", "booking_update", "cancellation_notice",
    "custom_message", "payment_confirmation", "payment_link", "post_show_review",
    "refund_confirmation", "show_reminder", "ticket_resend", "waitlist_update",
  ];
  for (const venue of ["Cape Town", "Johannesburg"]) {
    for (const kind of kinds) {
      for (const prebranded of [false, true]) {
        const result = await sendOperationalCustomerEmail({
          customerId: "fixture-customer", kind, to: "fixture@example.invalid",
          message: `Synthetic ${venue} ${kind}`, subject: `TEST ${venue} ${kind}`,
          ...(prebranded ? { html: '<div data-zingara-customer-email="true">Synthetic fixture</div>' } : {}),
        });
        assert.equal(result.ok, true);
        assert.match(headers(), /^From: Zingara(?: Bookings)? <bookings@zingara\.co\.za>$/m);
        assert.doesNotMatch(headers(), /^Sender:|^Reply-To:|Kayden@/im);
      }
    }
  }
});

test("direct review replies preserve intentional staff Reply-To without exposing authentication identity", async () => {
  const result = await sendZingaraEmail({
    sender: "review", to: "fixture@example.invalid", replyTo: "charlie@zingara.co.za",
    subject: "TEST review reply", message: "Synthetic reply",
  });
  assert.equal(result.ok, true);
  assert.match(headers(), /^From: Zingara <bookings@zingara\.co\.za>$/m);
  assert.match(headers(), /^Reply-To: charlie@zingara\.co\.za$/m);
  assert.doesNotMatch(headers(), /Kayden@/i);
});

test("internal CC and guest Reply-To routing remain unchanged", async () => {
  await sendZingaraEmail({
    to: "staff@example.invalid", cc: "owner@example.invalid", replyTo: "guest@example.invalid",
    message: "Synthetic internal notice",
  });
  assert.match(headers(), /^Cc: owner@example\.invalid$/m);
  assert.match(headers(), /^Reply-To: guest@example\.invalid$/m);
  assert.doesNotMatch(headers(), /^Bcc:|Kayden@/im);
});

test("suppressed communications still send nothing", async () => {
  const before = messages.length;
  allowed = false;
  try {
    const result = await sendOperationalCustomerEmail({
      customerId: "fixture-customer", kind: "show_reminder", to: "fixture@example.invalid", message: "Paused fixture",
    });
    assert.equal(result.ok, false);
    assert.equal(messages.length, before);
  } finally { allowed = true; }
});
