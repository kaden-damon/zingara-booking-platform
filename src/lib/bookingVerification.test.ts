import assert from "node:assert/strict";
import test from "node:test";
import { projectBookingVerification, savedVerificationAmount } from "./bookingVerification";
import { isScamReportReviewed, parseScamReport } from "./scamReports";
const booking = { booking_status: "confirmed", payment_status: "deposit_paid", total_amount: 3000, amount_paid: 1100, balance_outstanding: 1900, archived_at: null };
const valid = { ticket_status: "valid" };
const project = (changes = {}, tickets = [valid]) => projectBookingVerification({ booking: { ...booking, ...changes }, tickets, performanceDate: "2027-01-10", now: new Date("2026-12-25T10:00:00Z") });
test("simple review labels preserve legacy status values and require actual review evidence", () => {
  for (const status of ["new", "reviewing", "awaiting-information"]) {
    const record = { status, reviewed_at: null };
    assert.equal(isScamReportReviewed(record), false); assert.equal(record.status, status);
    assert.equal(isScamReportReviewed({ ...record, reviewed_at: "2026-12-25T10:00:00Z" }), true);
  }
  assert.equal(isScamReportReviewed({ status: "closed", reviewed_at: null }), true);
});
test("genuine deposits verify without overriding existing entrance balance policy", () => {
  assert.equal(project().admission, "box-office"); assert.equal(project().state, "outstanding");
  assert.equal(project().recordedPaid, 1100); assert.equal(booking.amount_paid, 1100);
});
test("fully paid and complimentary records do not need an invented provider receipt", () => {
  assert.equal(project({ payment_status: "fully_paid", amount_paid: 3000, balance_outstanding: 0 }).state, "verified");
  assert.equal(project({ payment_status: "comp_vip", total_amount: 0, amount_paid: 0, balance_outstanding: 0 }).admission, "eligible");
});
test("archiving alone is not evidence of cancellation or an invalid ticket", () => {
  const result = project({ archived_at: "2026-12-24T12:00:00Z", payment_status: "fully_paid", amount_paid: 3000, balance_outstanding: 0 });
  assert.equal(result.state, "review");
  assert.equal(result.admission, "box-office");
  assert.equal(result.ticket, "valid");
  assert.equal(result.recordedPaid, 3000);
});
for (const status of ["cancelled", "refunded", "completed", "no_show", "waitlisted", "pending_payment", "new"]) test(`${status} never becomes an eligible entrance ticket`, () => assert.notEqual(project({ booking_status: status }).admission, "eligible"));
for (const status of ["cancelled", "refunded", "void", "expired"]) test(`terminal ${status} tickets are not reconstructed`, () => assert.notEqual(project({}, [{ ticket_status: status }]).admission, "eligible"));
test("usage, no issued ticket, unknown money and reversal review fail safely", () => {
  assert.equal(project({}, [{ ticket_status: "checked_in" }]).admission, "used");
  assert.equal(project({}, []).admission, "box-office");
  assert.equal(project({ amount_paid: NaN }).admission, "box-office");
  assert.equal(projectBookingVerification({ booking, tickets: [valid], performanceDate: "2027-01-10", paymentReview: true }).admission, "box-office");
  assert.equal(projectBookingVerification({ booking, tickets: [valid], performanceDate: "2027-01-10", suppliedTicket: null }).state, "ineligible");
});
test("unknown saved values never become zero-value paid/COMP records", () => {
  for (const value of [null, undefined, "", " ", false, {}, "NaN", "1e6"]) assert.ok(Number.isNaN(savedVerificationAmount(value)));
  assert.equal(savedVerificationAmount("0.00"),0); assert.equal(savedVerificationAmount("1500.12"),1500.12);
  assert.equal(project({ amount_paid: NaN }).recordedPaid,null);
  assert.equal(project({ booking_status: "future-unknown", payment_status: "fully_paid", balance_outstanding: 0 }).admission,"box-office");
});
test("SAST day boundary and invalid dates cannot create current admission", () => {
  assert.equal(projectBookingVerification({ booking, tickets:[valid], performanceDate:"2026-12-24",now:new Date("2026-12-24T22:00:00Z") }).admission,"ineligible");
  assert.equal(projectBookingVerification({ booking, tickets:[valid], performanceDate:"2027-02-31" }).admission,"box-office");
});
test("scam reports store allegations without fetching websites or interpreting receipts as payment", () => {
  const input = { contactEmail: "guest@example.invalid", description: "A fictional listing", website: "https://www.example.invalid/path", amountPaid: "123.45", acknowledged: true };
  assert.equal(parseScamReport(input).websiteHost, "example.invalid");
  assert.equal(parseScamReport(input).amountPaid, "123.45");
  for (const website of ["javascript:alert(1)", "file:///etc/passwd", "https://user:password@example.invalid"]) assert.throws(() => parseScamReport({ ...input, website }));
  for (const amountPaid of ["-1", "1.999", "NaN", "1e6"]) assert.throws(() => parseScamReport({ ...input, amountPaid }));
});
