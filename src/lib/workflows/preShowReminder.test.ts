import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { standardPaymentAndGratuity } from "../guestDisclosures.ts";

import {
  defaultWorkflowConfigurations,
  getPreShowReminderDueAt,
  isWithinPreShowReminderWindow,
  preShowReminderDeliveryWindowMs,
  renderConfiguredWorkflowEmail,
} from "./automatedWorkflows.ts";
import {
  defaultVenueSettings,
  normalizeVenueSettings,
} from "../zingaraDemo.ts";

const root = process.cwd();

const show = {
  date: "2026-11-04",
  id: "show-preview",
  name: "The Royal Countess",
  status: "active",
  time: "18:00:00",
  venue: "cape-town",
};

const booking = {
  amount_paid: 5500,
  archived_at: null,
  balance_outstanding: 0,
  booking_reference: "ZNG-PREVIEW",
  booking_status: "confirmed",
  customer_id: "customer-preview",
  guest_count: 4,
  id: "booking-preview",
  payment_status: "fully_paid",
  section: "Golden Circle",
  service_fee: 0,
  show_id: show.id,
  table_id: null,
  total_amount: 5500,
};

const venueSettings = normalizeVenueSettings({
  ...defaultVenueSettings,
  operationalSettings: {
    ...defaultVenueSettings.operationalSettings,
    customerExperienceTimes: {
      ...defaultVenueSettings.operationalSettings.customerExperienceTimes,
      "cape-town": {
        groundsOpen: "16:45",
        guestSeating: "18:15",
        showStarts: "19:45",
      },
    },
  },
});

test("reminder HTML and plain text use approved payment-state copy without changing schedules", async () => {
  const configuration = defaultWorkflowConfigurations.find(item => item.workflowKey === "pre_show_reminder")!;
  for (const venue of ["cape-town", "johannesburg"]) {
    for (const state of ["deposit", "paid", "prepaid", "nye"]) {
      const notes = "__zingara_booking_meta__:" + JSON.stringify({ source: "online", bookingOrigin: "customer_public", paymentOption: "deposit", gratuityPolicy: "pay-at-venue", pricingProvenance: { depositPerPerson: 550 }, gratuityCollectedAmount: state === "prepaid" ? 100 : 0 });
      const rendered = await renderConfiguredWorkflowEmail({ booking: { ...booking, booking_origin: "customer_public", booking_source: "online", notes, amount_paid: state === "deposit" ? 2200 : 5500, balance_outstanding: state === "deposit" ? 3300 : 0, payment_status: state === "deposit" ? "deposit_paid" : "fully_paid" }, configuration, recipientName: "Synthetic guest", show: { ...show, venue, date: state === "nye" ? "2026-12-31" : "2026-12-18" }, venueSettings });
      const exact = state === "deposit" ? standardPaymentAndGratuity.deposit : state === "prepaid" ? standardPaymentAndGratuity.prepaid : state === "nye" ? standardPaymentAndGratuity.nye : standardPaymentAndGratuity.full;
      assert.ok(rendered.html.includes(exact)); assert.ok(rendered.message.includes(exact));
      assert.doesNotMatch(rendered.message, /12\.5%.*six|12\.5%.*6 or more/);
    }
  }
});

test("Christmas drive uses each venue's hospital and only 4–23 December 2026 performance dates", async () => {
  const configuration = defaultWorkflowConfigurations.find((item) => item.workflowKey === "pre_show_reminder")!;
  for (const [venue, hospital] of [
    ["cape-town", "The Red Cross Children's Hospital"],
    ["johannesburg", "The Nelson Mandela Children's Hospital"],
  ]) {
    for (const date of ["2026-12-03", "2026-12-04", "2026-12-23", "2026-12-24", "2027-12-04"]) {
      const result = await renderConfiguredWorkflowEmail({
        booking, configuration, recipientName: "Sample Guest",
        show: { ...show, date, venue }, venueSettings,
      });
      const eligible = date === "2026-12-04" || date === "2026-12-23";
      assert.equal(result.message.includes("A Little Christmas Magic"), eligible);
      assert.equal(result.html.includes("A Little Christmas Magic"), eligible);
      assert.equal(result.message.includes(hospital), eligible);
      if (eligible) {
        assert.ok(result.message.includes(`Help us spread a little magic this festive season. We invite you to bring a Christmas gift for a child at ${hospital} and place it under our Christmas tree. Please label your gift with the intended age group and whether it’s for a boy or girl.`));
        assert.ok(result.message.includes("We'll be delivering the gifts on the 24th December. Together, let’s make Christmas a little brighter."));
        assert.ok(result.html.includes(hospital.replaceAll("'", "&#39;")));
      }
      assert.ok(result.message.includes("Payment and gratuity:"));
      assert.ok(result.message.includes(booking.booking_reference));
    }
  }
});

test("Christmas drive leaves custom welcome text intact and does not enter review emails or unknown venues", async () => {
  for (const [workflowKey, venue, included] of [
    ["pre_show_reminder", "cape-town", true],
    ["pre_show_reminder", "unknown", false],
    ["post_show_review", "cape-town", false],
  ] as const) {
    const result = await renderConfiguredWorkflowEmail({
      booking,
      configuration: { ...defaultWorkflowConfigurations.find((item) => item.workflowKey === workflowKey)!, body: "Our saved welcome for {{customerName}}." },
      recipientName: "Sample Guest", show: { ...show, date: "2026-12-05", venue }, venueSettings,
    });
    assert.equal(result.message.includes("A Little Christmas Magic"), included);
    assert.ok(result.message.includes("Our saved welcome for Sample Guest."));
  }
});

test("pre-show reminder is due exactly 24 hours before authoritative Show Starts", () => {
  const dueAt = getPreShowReminderDueAt(show, venueSettings);

  assert.equal(dueAt?.toISOString(), "2026-11-03T17:45:00.000Z");
  assert.equal(isWithinPreShowReminderWindow(dueAt!, dueAt!), true);
  assert.equal(
    isWithinPreShowReminderWindow(
      dueAt!,
      new Date(dueAt!.getTime() + preShowReminderDeliveryWindowMs - 1),
    ),
    true,
  );
  assert.equal(
    isWithinPreShowReminderWindow(
      dueAt!,
      new Date(dueAt!.getTime() + preShowReminderDeliveryWindowMs),
    ),
    false,
  );
  assert.equal(
    isWithinPreShowReminderWindow(dueAt!, new Date(dueAt!.getTime() - 1)),
    false,
  );
});

test("reminder renders every required field from authoritative venue settings", async () => {
  const configuration = defaultWorkflowConfigurations.find(
    (item) => item.workflowKey === "pre_show_reminder",
  )!;
  const email = await renderConfiguredWorkflowEmail({
    booking,
    configuration,
    recipientName: "Kaden",
    show,
    venueSettings,
  });

  assert.match(email.message, /Performance: 2026\/11\/04 at 19:45/);
  assert.match(email.message, /Venue: Cape Town — The Night Court/);
  assert.match(email.message, /Guests: 4/);
  assert.match(email.message, /Seating zone: Golden Circle/);
  assert.match(email.message, /Grounds Open: 16:45/);
  assert.match(email.message, /Guest Seating: 18:15/);
  assert.match(email.message, /Show Starts: 19:45/);
  assert.match(email.message, /Booking reference: ZNG-PREVIEW/);
  assert.match(email.message, /\/ticket\/ZNG-PREVIEW/);
  assert.doesNotMatch(email.message, /Show Starts: 18:00/);
  assert.match(email.html, /data-zingara-customer-email="true"/);
});

test("pre-show reminder uses the refined mobile-safe attendance and Cape Town layout", async () => {
  const configuration = defaultWorkflowConfigurations.find(
    (item) => item.workflowKey === "pre_show_reminder",
  )!;
  const email = await renderConfiguredWorkflowEmail({
    attendanceLinks: {
      confirmedUrl: "https://book.zingara.co.za/attendance/preview?response=confirmed",
      declinedUrl: "https://book.zingara.co.za/attendance/preview?response=declined",
    },
    booking,
    configuration,
    recipientName: "Kaden",
    show,
    venueSettings,
  });

  assert.match(email.html, />YES - ATTENDING</);
  assert.match(email.html, />NO - NOT ATTENDING</);
  assert.match(email.html, /Dear Kaden,/);
  assert.doesNotMatch(email.html, /I&#39;LL BE THERE|CAN&#39;T MAKE IT|YES —|NO —/);
  assert.match(email.html, /A welcome drink and canapés on arrival\./);
  assert.match(email.html, /A decadent 3 course dinner/);
  assert.match(email.html, /2½-hour performance experience\./);
  assert.match(email.html, />Grounds Open<\/td><td[^>]*>16:45<\/td>/);
  assert.match(email.html, />Guest Seating<\/td><td[^>]*>18:15<\/td>/);
  assert.match(email.html, />Show Starts<\/td><td[^>]*>19:45<\/td>/);
  assert.doesNotMatch(email.html, /A decadent 4 course dinner/);
  assert.match(
    email.html,
    /Your tickets are paid in full\. Additional drinks and a discretional gratuity on dinner and drinks are payable on the night\./,
  );
  assert.doesNotMatch(email.html, /outstanding ticket balance/);
  assert.match(email.html, /width="100%" valign="top"/);

  const welcome = email.html.indexOf("Dear Kaden,");
  const intro = email.html.indexOf("Please confirm your attendance below");
  const actions = email.html.indexOf("YES - ATTENDING");
  const details = email.html.indexOf("YOUR BOOKING");
  const inclusions = email.html.indexOf("YOUR EXPERIENCE INCLUDES");
  const payment = email.html.indexOf("Payment and gratuity:");
  const age = email.html.indexOf("AGE RESTRICTION");
  assert.ok(welcome > 0 && intro > welcome && actions > intro && details > actions);
  assert.ok(inclusions > details && payment > inclusions && age > payment);
});

test("Johannesburg Corporate deposit and agreed six-plus wording retains contractual evidence", async () => {
  const configuration = defaultWorkflowConfigurations.find(
    (item) => item.workflowKey === "pre_show_reminder",
  )!;
  const depositBooking = {
    ...booking,
    booking_source: "corporate-direct",
    booking_origin: "corporate",
    balance_outstanding: 3300,
    guest_count: 8,
    payment_status: "deposit_paid",
    service_fee: 1100,
  };
  const johannesburgShow = {
    ...show,
    date: "2026-12-31",
    id: "show-jhb-nye",
    venue: "johannesburg",
  };
  const email = await renderConfiguredWorkflowEmail({
    booking: depositBooking,
    configuration,
    recipientName: "Kaden",
    show: johannesburgShow,
    venueSettings,
  });

  assert.match(email.html, /A welcome drink with fresh oysters on arrival\./);
  assert.match(email.html, /Sit-down four-course dinner and 2½-hour show/);
  assert.doesNotMatch(email.html, /canapés|A decadent 3 course dinner/);
  assert.match(
    email.html,
    /Your outstanding ticket balance remains payable through your secure payment link or agreed payment arrangement\./,
  );
  assert.match(
    email.html,
    /A 12\.5% gratuity for parties of six or more is included in the booking total and calculated on the discounted seating and add-on subtotal\./,
  );
});

test("New Year's Eve reminder reflects fully paid evidence without adding special payment logic", async () => {
  const configuration = defaultWorkflowConfigurations.find(
    (item) => item.workflowKey === "pre_show_reminder",
  )!;
  const email = await renderConfiguredWorkflowEmail({
    booking: { ...booking, guest_count: 6, service_fee: 825 },
    configuration,
    recipientName: "Kaden",
    show: { ...show, date: "2026-12-31", venue: "johannesburg" },
    venueSettings,
  });

  assert.match(
    email.html,
    /Your booking includes prepaid dinner gratuity, which is not payable again\. Additional drinks and a discretional gratuity on drinks are payable on the night\./,
  );
  assert.doesNotMatch(email.html, /outstanding ticket balance/);
  assert.match(email.html, /includes prepaid dinner gratuity/);
  const paymentHeading = email.html.indexOf("PAYMENT AND GRATUITY");
  assert.ok(paymentHeading > 0);
  assert.doesNotMatch(email.html.slice(paymentHeading), /New Year|upfront|up-front/i);
});

test("Admin preview and Production test delivery use the shared attendance renderer", async () => {
  const [route, admin] = await Promise.all([
    readFile(`${root}/src/app/api/admin/workflows/route.ts`, "utf8"),
    readFile(`${root}/src/app/admin/page.tsx`, "utf8"),
  ]);
  assert.match(route, /getAttendancePreviewLinks\(applicationOrigin\)/);
  assert.match(route, /TEST — Zingara Pre-Show Reminder/);
  assert.match(route, /batch_id: null/);
  assert.match(route, /created_by: null/);
  assert.match(route, /type: "show_reminder"/);
  assert.match(route, /body\.action === "send-test" \? "Kaden" : "Sample Guest"/);
  assert.match(admin, /template\.trigger !== "show-reminder"/);
  assert.match(admin, /template\.trigger !== "post-show-review"/);
});

test("Production reminder scheduling is live, atomic and fails closed", async () => {
  const [workflow, migration, vercel] = await Promise.all([
    readFile(`${root}/src/lib/workflows/automatedWorkflows.ts`, "utf8"),
    readFile(
      `${root}/supabase/migrations/20261026120000_phase_52_1_pre_show_reminders.sql`,
      "utf8",
    ),
    readFile(`${root}/vercel.json`, "utf8"),
  ]);

  assert.match(
    vercel,
    /\/api\/workflows\/run\?mode=send&workflow=pre_show_reminder/,
  );
  assert.match(migration, /communications_show_reminder_once_uidx/);
  assert.match(migration, /status in \('sending', 'sent', 'suppressed'\)/);
  assert.match(migration, /timing_offset_days = 1/);
  assert.match(migration, /activated_at = now\(\)/);
  assert.match(workflow, /booking\.booking_status !== "confirmed"/);
  assert.match(workflow, /\["deposit_paid", "fully_paid", "comp_vip"\]/);
  assert.match(workflow, /reminderDueAt < activationDate/);

  const claim = workflow.indexOf(
    "const deliveryClaim = await claimOneTimeEmailCommunication",
  );
  const send = workflow.indexOf("sendOperationalCustomerEmail", claim);
  assert.ok(claim > 0 && send > claim);
});

test("both venues render verbatim Standard copy for deposit and full payment, retaining special arrangements", async () => {
  const configuration = defaultWorkflowConfigurations.find((item) => item.workflowKey === "pre_show_reminder")!;
  const deposit = standardPaymentAndGratuity.deposit;
  const full = standardPaymentAndGratuity.full;
  for (const venue of ["cape-town", "johannesburg"]) {
    for (const balance of [0, 2000]) {
      const email = await renderConfiguredWorkflowEmail({
        booking: { ...booking, notes: '__zingara_booking_meta__:{"paymentOption":"deposit","pricingProvenance":{"depositPerPerson":550}}', balance_outstanding: balance, payment_status: balance ? "deposit_paid" : "fully_paid" },
        configuration, recipientName: "Synthetic Guest", show: { ...show, venue }, venueSettings,
      });
      const sentence = balance ? deposit : full;
      assert.ok(email.html.includes(sentence));
      assert.ok(email.message.includes(sentence));
      assert.ok(!email.message.includes(balance ? full : deposit));
    }
    for (const context of [
      { booking_source: "corporate-direct" },
      { payment_status: "comp_vip" },
      { service_fee: 100 },
      { notes: '__zingara_booking_meta__:{"corporatePaymentBasis":"invoice-outstanding"}' },
      { notes: '__zingara_booking_meta__:{"gratuityCollectedAmount":100}' },
    ]) {
      const email = await renderConfiguredWorkflowEmail({ booking: { ...booking, ...context }, configuration, recipientName: "Synthetic Guest", show: { ...show, venue }, venueSettings });
      assert.ok(!email.message.includes(full));
    }
  }
});
