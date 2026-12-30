import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import baseline from "./nyePreShowBaseline.json";
import { defaultVenueSettings } from "../zingaraDemo";
import { getAttendancePreviewLinks } from "../attendance/attendanceTokens";
import { standardPaymentAndGratuity } from "../guestDisclosures";
import {
  defaultWorkflowConfigurations, getPreShowReminderDueAt,
  renderConfiguredWorkflowEmail, runAutomatedWorkflows,
} from "./automatedWorkflows";

const configuration = defaultWorkflowConfigurations.find(c => c.workflowKey === "pre_show_reminder")!;
const schedule = ["Grounds open at 6pm", "Guests seated at 7pm", "Show starts at 8pm", "Countdown to midnight", "Party ends at 2 am"];
const inclusions = {
  "cape-town": [
    "A welcome drink with fresh oysters and canapés on arrival. (canapés served between 6 and 7pm)",
    "Sit-down three-course dinner and 2½-hour show",
    "Countdown to midnight with bubbly served to see the New Year in.", "DJs until 2am",
  ],
  johannesburg: [
    "A welcome drink with fresh oysters on arrival.",
    "Sit-down four-course dinner and 2½-hour show",
    "Countdown to midnight with bubbly served to see the New Year in", "DJs until 2am",
  ],
};
const show = { date: "2026-12-31", id: "workflow-preview", name: "The Royal Countess", status: "active", time: "18:00:00", venue: "cape-town" };
const links = getAttendancePreviewLinks("https://book.zingara.co.za");
const render = (venue: string, date = "2026-12-31") => renderConfiguredWorkflowEmail({
  attendanceLinks: links, booking: baseline.booking, configuration,
  recipientName: baseline.recipientName, show: { ...show, venue, date }, venueSettings: defaultVenueSettings,
});
const escaped = (text: string) => text.replaceAll("&", "&amp;").replaceAll("'", "&#39;");

for (const venue of ["cape-town", "johannesburg"] as const) {
  test(`${venue} NYE HTML and plain text preserve all exact approved inclusions and times`, async () => {
    const email = await render(venue);
    for (const sentence of [...schedule, ...inclusions[venue]]) {
      assert.ok(email.message.includes(sentence), sentence);
      assert.ok(email.html.includes(escaped(sentence)), sentence);
    }
    assert.match(email.message, /Performance: 2026\/12\/31 at 20:00/);
    assert.doesNotMatch(email.message, /Grounds Open: 17:00|Guest Seating: 18:30|Show Starts: 19:30|Canapés served: 17:30/);
    assert.doesNotMatch(email.message, /A decadent|2½-hour performance|A Little Christmas Magic/);
    assert.ok(email.message.includes(standardPaymentAndGratuity.nye));
    assert.ok(email.html.includes(">NYE OPENING TIMES<"));
    assert.ok(email.html.includes(">PAYMENT AND GRATUITY<"));
    assert.ok(email.message.includes("\nNYE OPENING TIMES\n"));
    assert.ok(email.message.includes("\nPAYMENT AND GRATUITY\n"));
    assert.doesNotMatch(email.message, /canapès|tosee|Sit down|DJ's|D\.J's|2 1\/2|the new year|Ground open|NYE opening times:/);
    assert.ok(email.html.includes(baseline.booking.booking_reference));
    assert.ok(email.html.includes("OPEN DIGITAL TICKET"));
    assert.ok(email.message.includes("/ticket/" + baseline.booking.booking_reference));
    assert.ok(email.message.includes(links.confirmedUrl));
    assert.ok(email.message.includes(links.declinedUrl));
    assert.match(email.html, /YES - ATTENDING|NO - NOT ATTENDING/);
    assert.equal(email.from.address, "bookings@zingara.co.za");
    if (venue === "johannesburg") assert.doesNotMatch(email.message, /canap[èé]s|three-course/);
    else assert.doesNotMatch(email.message, /four-course|D\.J's/);
  });

  test(`${venue} dates before and after NYE, and reviews, remain byte-for-byte unchanged`, async () => {
    for (const c of baseline.cases.filter(c => c.venue === venue)) {
      const email = await renderConfiguredWorkflowEmail({
        attendanceLinks: links, booking: baseline.booking,
        configuration: defaultWorkflowConfigurations.find(x => x.workflowKey === c.workflowKey)!,
        recipientName: baseline.recipientName, show: { ...show, venue, date: c.date },
        venueSettings: defaultVenueSettings, reviewUrl: "https://book.zingara.co.za/reviews/preview",
      });
      const digest = createHash("sha256").update(JSON.stringify({ subject: email.subject, from: email.from,
        html: email.html.replace(/© \d{4}/g, "© YEAR"), message: email.message.replace(/© \d{4}/g, "© YEAR") })).digest("hex");
      assert.equal(digest, c.sha256, `${c.workflowKey} ${c.date}`);
      assert.doesNotMatch(email.message, /NYE OPENING TIMES|PAYMENT AND GRATUITY|fresh oysters|Party ends at 2 am/);
    }
  });

  test(`${venue} NYE display variables do not change the existing reminder due time`, async () => {
    const email = await renderConfiguredWorkflowEmail({
      booking: baseline.booking, recipientName: baseline.recipientName, show: { ...show, venue }, venueSettings: defaultVenueSettings,
      configuration: { ...configuration, body: "Saved welcome {{groundsOpen}} / {{guestSeating}} / {{showStarts}} / {{showTime}} / {{time}}." },
    });
    assert.ok(email.message.includes("Saved welcome 18:00 / 19:00 / 20:00 / 20:00 / 20:00."));
    assert.equal(getPreShowReminderDueAt({ ...show, venue }, defaultVenueSettings)?.toISOString(), "2026-12-30T17:30:00.000Z");
  });
}

test("NYE selection depends on performance date and venue, never the current sending date", async t => {
  const clock = t.mock.method(Date, "now", () => Date.parse("2026-12-30T17:30:00Z"));
  const first = await render("cape-town");
  clock.mock.mockImplementation(() => Date.parse("2027-01-01T08:00:00Z"));
  const second = await render("cape-town");
  assert.equal(first.html, second.html);
  assert.equal(first.message, second.message);
  assert.doesNotMatch((await render("cape-town", "2027-01-01")).message, /NYE OPENING TIMES/);
  assert.doesNotMatch((await render("unknown")).message, /NYE OPENING TIMES|oysters|Countdown to midnight/);
});

test("NYE preserves prepaid gratuity and Corporate contractual payment disclosures", async () => {
  for (const venue of ["cape-town", "johannesburg"]) {
    for (const corporate of [false, true]) {
      const email = await renderConfiguredWorkflowEmail({
        attendanceLinks: links, booking: { ...baseline.booking, guest_count: 8, service_fee: 1100,
          ...(corporate ? { booking_source: "corporate-direct", booking_origin: "corporate", balance_outstanding: 3300, payment_status: "deposit_paid" } : {}) },
        configuration, recipientName: baseline.recipientName, show: { ...show, venue }, venueSettings: defaultVenueSettings,
      });
      assert.ok(email.message.includes("NYE OPENING TIMES"));
      if (corporate) assert.ok(email.message.includes("Your outstanding ticket balance remains payable through your secure payment link or agreed payment arrangement."));
      else assert.ok(email.message.includes(standardPaymentAndGratuity.prepaid));
    }
  }
});

function datasetClient(date: string, enabled = true, priorShow?: string, status = "sent") {
  const bookings: Record<string, unknown>[] = [], shows: Record<string, unknown>[] = [], customers: Record<string, unknown>[] = [], communications: Record<string, unknown>[] = [];
  for (const venue of ["cape-town", "johannesburg"]) {
    shows.push({ ...show, id: venue, date, venue });
    for (const kind of ["valid", "sent", "pending", "unpaid", "archived", "cancelled", "no-email"]) {
      const id = `${venue}-${kind}`;
      bookings.push({ ...baseline.booking, id, show_id: venue, customer_id: id, booking_reference: "ZNG-ISOLATED-" + id,
        ...(kind === "pending" ? { booking_status: "pending_payment" } : {}),
        ...(kind === "unpaid" ? { payment_status: "pending_payment" } : {}),
        ...(kind === "archived" ? { archived_at: "2026-12-01T00:00:00Z" } : {}),
        ...(kind === "cancelled" ? { booking_status: "cancelled" } : {}),
      });
      customers.push({ id, email: kind === "no-email" ? null : `${id}@example.invalid`, first_name: "Fictional", surname: "Guest" });
      if (kind === "sent") communications.push({ booking_id: id, show_id: priorShow ?? venue, type: "show_reminder", status });
    }
  }
  const data: Record<string, unknown> = { bookings, shows, customers, communications, guest_reviews: [], venue_settings: { settings: defaultVenueSettings },
    workflow_configurations: [{ workflow_key: "pre_show_reminder", enabled, activated_at: "2026-10-01T00:00:00Z", timing_offset_days: 1, subject: configuration.subject, body: configuration.body }],
  };
  return { from(table: string) {
    assert.ok(Object.hasOwn(data, table), table);
    const result = () => ({ data: data[table], error: null });
    const query = { select: () => query, eq: () => query, in: () => query, order: () => query,
      range: async () => result(), maybeSingle: async () => result(),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve),
    }; return query;
  } } as unknown as SupabaseClient;
}

test("a reminder for another show never consumes the replacement performance's slot", async () => {
  const date = "2026-12-31";
  const due = getPreShowReminderDueAt({ ...show, date }, defaultVenueSettings)!;
  for (const [offset, expected] of [[-1, 0], [0, 4], [15, 4], [20, 0]] as const) {
    const result = await runAutomatedWorkflows(datasetClient(date, true, "previous-show"), {
      mode: "dry-run", workflowKey: "pre_show_reminder", now: new Date(+due + offset * 60000),
    });
    assert.equal(result.results.pre_show_reminder.eligible, expected);
    assert.equal(result.results.pre_show_reminder.alreadySent, 0);
    assert.equal(result.results.pre_show_reminder.attempted, 0);
  }
});

test("in-flight and suppressed claims block only their own show and are not successful sends", async () => {
  const now = getPreShowReminderDueAt(show, defaultVenueSettings)!;
  for (const status of ["sending", "suppressed", "failed"]) {
    for (const previous of [undefined, "different-show"]) {
      const result = await runAutomatedWorkflows(datasetClient(show.date, true, previous, status), {
        mode: "dry-run", workflowKey: "pre_show_reminder", now,
      });
      const summary = result.results.pre_show_reminder;
      assert.equal(summary.eligible, previous || status === "failed" ? 4 : 2);
      assert.equal(summary.alreadySent, 0);
    }
  }
});

test("before, on and after NYE retain the actual scheduling, recipient and already-sent exclusions", async () => {
  for (const date of ["2026-12-30", "2026-12-31", "2027-01-01"]) {
    const due = getPreShowReminderDueAt({ ...show, date }, defaultVenueSettings)!;
    const result = await runAutomatedWorkflows(datasetClient(date), { mode: "dry-run", workflowKey: "pre_show_reminder", now: due });
    assert.equal(result.results.pre_show_reminder.eligible, 2);
    assert.equal(result.results.pre_show_reminder.alreadySent, 2);
    assert.equal(result.results.pre_show_reminder.recipientCount, 2);
    assert.equal(result.results.pre_show_reminder.excluded, 10);
    assert.equal(result.results.pre_show_reminder.attempted, 0);
    const disabled = await runAutomatedWorkflows(datasetClient(date, false), { mode: "dry-run", workflowKey: "pre_show_reminder", now: due });
    assert.equal(disabled.results.pre_show_reminder.eligible, 0);
  }
});
