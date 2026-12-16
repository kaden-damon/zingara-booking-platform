import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";

const emails: Array<Record<string, unknown>> = [];
let smtpOk = true;
mock.module("@/lib/email/smtp", {
  namedExports: {
    sendZingaraEmail: async (input: Record<string, unknown>) => {
      emails.push(input);
      return smtpOk ? { ok: true } : { ok: false, error: "Fixture SMTP rejection" };
    },
  },
});
const { notifyConfirmedDietaryOrderByBookingId } = await import("./dietaryOrderNotification.ts");

function fixture(venue: string, status = "confirmed", archived = false) {
  const communications: Array<Record<string, unknown>> = [];
  const deliveries: Array<Record<string, unknown>> = [];
  const booking = {
    id: "00000000-0000-4000-8000-000000000001",
    booking_reference: "TEST-DIETARY", booking_status: status,
    archived_at: archived ? "2026-12-01T00:00:00Z" : null,
    company_name: "Fixture company", customer_id: "fixture-customer", show_id: "fixture-show",
    dietary_requirements: "",
    notes: "__zingara_booking_meta__:" + JSON.stringify({ addons: [
      { id: "dietary-strictly-halaal", name: "Strictly Halaal", quantity: 2 },
      { id: "dietary-kosher", name: "Kosher", quantity: 1 },
    ] }),
  };
  const client = {
    rpc: async (_name: string, input: Record<string, unknown>) => {
      if (deliveries.some(d => d.event_key === input.p_event_key)) return { data: null, error: null };
      const d = { id: `delivery-${deliveries.length}`, event_key: input.p_event_key, status: "processing" };
      deliveries.push(d);
      return { data: d.id, error: null };
    },
    from: (table: string) => {
      let values: Record<string, unknown> | null = null;
      let updating = false;
      const filters: Record<string, unknown> = {};
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => { filters[key] = value; return query; },
        not: () => query,
        insert: (input: Record<string, unknown>) => { values = input; return query; },
        update: (input: Record<string, unknown>) => { values = input; updating = true; return query; },
        maybeSingle: async () => {
          if (table === "bookings") return { data: booking, error: null };
          if (table === "customers") return { data: { first_name: "Sample", surname: "Guest" }, error: null };
          if (table === "shows") return { data: { date: "2026-12-18", time: "18:00:00", venue }, error: null };
          if (table === "staff_profiles") return { data: { id: "fatima", full_name: "Fatima MB", email: "fatima@zingara.co.za" }, error: null };
          if (table === "communications") {
            const row = updating ? communications.find(c => c.id === filters.id)! : { id: `communication-${communications.length}` };
            Object.assign(row, values);
            if (!updating) communications.push(row);
            return { data: row, error: null };
          }
          throw Error(`Unexpected fixture query: ${table}`);
        },
        then: (resolve: (value: unknown) => unknown) => {
          assert.equal(table, "staff_email_notification_deliveries");
          Object.assign(deliveries.find(d => d.id === filters.id)!, values);
          return Promise.resolve({ error: null }).then(resolve);
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { booking, client, communications, deliveries };
}

test("confirmed public and Box Office orders trigger branded Fatima emails and persisted delivery logs at both venues", async () => {
  for (const venue of ["cape-town", "johannesburg"]) {
    const f = fixture(venue);
    const before = emails.length;
    assert.equal((await notifyConfirmedDietaryOrderByBookingId(f.client, { bookingId: f.booking.id, confirmationKey: "booking-confirmed" })).ok, true);
    assert.equal(emails.length, before + 1);
    assert.equal(emails.at(-1)?.to, "fatima@zingara.co.za");
    const html = String(emails.at(-1)?.html);
    assert.match(html, /data-zingara-customer-email="true"/);
    assert.match(html, /Strictly Halaal: 2/);
    assert.match(html, /Kosher: 1/);
    assert.ok(html.includes(venue));
    assert.equal(f.deliveries[0].status, "sent");
    assert.equal(f.communications[0].status, "sent");
    assert.ok(String(f.communications[0].message).startsWith("To: fatima@zingara.co.za\n"));
    assert.equal(f.communications[0].booking_id, f.booking.id);
    assert.equal((await notifyConfirmedDietaryOrderByBookingId(f.client, { bookingId: f.booking.id, confirmationKey: "booking-confirmed" })).duplicate, true);
    assert.equal(emails.length, before + 1);
  }
});

test("pending, cancelled and archived bookings never send dietary notifications", async () => {
  const before = emails.length;
  for (const [status, archived] of [["pending_payment", false], ["cancelled", false], ["confirmed", true]] as const) {
    const f = fixture("johannesburg", status, archived);
    assert.equal((await notifyConfirmedDietaryOrderByBookingId(f.client, { bookingId: f.booking.id, confirmationKey: "booking-confirmed" })).suppressed, true);
    assert.equal(f.deliveries.length, 0);
  }
  assert.equal(emails.length, before);
});

test("confirmed add-on increases send once while unchanged or reduced quantities send nothing", async () => {
  const f = fixture("cape-town", "checked_in");
  const before = emails.length;
  const previous = [{ id: "dietary-kosher", quantity: 1, name: "Kosher", price: 500 }];
  await notifyConfirmedDietaryOrderByBookingId(f.client, { bookingId: f.booking.id, confirmationKey: "saved-revision", existingAddons: previous });
  assert.equal(emails.length, before + 1);
  assert.match(String(emails.at(-1)?.message), /Confirmed change: Strictly Halaal \+2/);
  const unchanged = JSON.parse(f.booking.notes.slice("__zingara_booking_meta__:".length)).addons;
  await notifyConfirmedDietaryOrderByBookingId(f.client, { bookingId: f.booking.id, confirmationKey: "unrelated-edit", existingAddons: unchanged });
  await notifyConfirmedDietaryOrderByBookingId(f.client, { bookingId: f.booking.id, confirmationKey: "reduced", existingAddons: unchanged.map((a: Record<string, unknown>) => ({ ...a, quantity: 5 })) });
  assert.equal(emails.length, before + 1);
});

test("SMTP failures are recorded as failed in both existing logs, never as sent", async () => {
  const f = fixture("cape-town");
  smtpOk = false;
  try {
    assert.equal((await notifyConfirmedDietaryOrderByBookingId(f.client, { bookingId: f.booking.id, confirmationKey: "booking-confirmed" })).ok, false);
    assert.equal(f.deliveries[0].status, "failed");
    assert.equal(f.communications[0].status, "failed");
  } finally { smtpOk = true; }
});

test("explicit custom meal aliases send correct quantities once without treating delivery as meals", async () => {
  const f = fixture("johannesburg");
  f.booking.notes = "__zingara_booking_meta__:" + JSON.stringify({ addons: [
    { id: "custom-meal", name: "Strictly Halaal Meal", quantity: 2 },
    { id: "custom-delivery", name: "Halaal Delivery", quantity: 9 },
    { id: "custom-financial", name: "Kosher financial charge", quantity: 12 },
  ] });
  const before = emails.length;
  await notifyConfirmedDietaryOrderByBookingId(f.client, { bookingId: f.booking.id, confirmationKey: "custom-meal-change" });
  assert.equal(emails.length, before + 1);
  assert.match(String(emails.at(-1)?.message), /Strictly Halaal: 2/);
  assert.doesNotMatch(String(emails.at(-1)?.message), /Kosher: 12|Strictly Halaal: 9/);
  await notifyConfirmedDietaryOrderByBookingId(f.client, { bookingId: f.booking.id, confirmationKey: "custom-meal-change" });
  assert.equal(emails.length, before + 1);
});
