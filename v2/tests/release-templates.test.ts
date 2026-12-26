import {strict as assert} from 'node:assert';
import test from 'node:test';
import {defaultCommunicationTemplates,getCommunicationTemplate} from '@/lib/zingaraDemo';

// Hand-off point for copy review. Pinned once against the released 4e676c08
// catalogue. These defaults do not establish individual sign-off or delivery.
const expected=[
  {
    "id": "email-reservation-confirmed",
    "channel": "email",
    "trigger": "reservation-confirmed",
    "subject": "Your Zingara reservation is confirmed",
    "body": "Dear {{guest_name}}, your Zingara reservation for {{guest_count}} guests on {{date}} is confirmed. Section: {{section}}. Total: {{ticket_price}}. Live ticket: {{ticketUrl}}"
  },
  {
    "id": "email-reservation-pending",
    "channel": "email",
    "trigger": "reservation-pending",
    "subject": "Your Zingara reservation is pending payment",
    "body": "Dear {{guest_name}}, your Zingara reservation for {{guest_count}} guests on {{date}} at {{time}} is pending payment. Deposit: {{deposit_amount}}. Outstanding balance: {{outstanding_balance}}."
  },
  {
    "id": "email-complimentary-booking",
    "channel": "email",
    "trigger": "complimentary-booking",
    "subject": "Your Zingara complimentary reservation",
    "body": "Dear {{guest_name}}, your complimentary Zingara reservation for {{guest_count}} guests on {{date}} has been confirmed. Section: {{section}}. Live ticket: {{ticketUrl}}"
  },
  {
    "id": "email-corporate-tentative-booking",
    "channel": "email",
    "trigger": "corporate-tentative-booking",
    "subject": "Your Zingara corporate booking enquiry",
    "body": "Dear {{guest_name}}, your corporate booking enquiry for {{guest_count}} guests on {{date}} has been received. Preferred section: {{section}}. A quote will be issued after availability has been reviewed."
  },
  {
    "id": "email-booking-confirmation",
    "channel": "email",
    "trigger": "booking-confirmation",
    "subject": "Your Royal Countess Zingara booking {{bookingRef}}",
    "body": "Dear {{customerName}}, your {{showName}} booking for {{partySize}} guests is confirmed. You are seated in {{seatingZone}}, table {{tableNumber}}. Live ticket: {{ticketUrl}}"
  },
  {
    "id": "email-payment-confirmation",
    "channel": "email",
    "trigger": "payment-confirmation",
    "subject": "Payment received for {{bookingRef}}",
    "body": "Thank you {{customerName}}. We have recorded payment of {{amountPaid}} for {{bookingRef}}. Remaining balance: {{balanceDue}}."
  },
  {
    "id": "email-booking-update",
    "channel": "email",
    "trigger": "booking-update",
    "subject": "Your Zingara booking has been updated",
    "body": "Dear {{customerName}}, your booking {{bookingRef}} has been updated. {{updateSummary}} View your live ticket: {{ticketUrl}}"
  },
  {
    "id": "email-table-change",
    "channel": "email",
    "trigger": "table-change",
    "subject": "Updated table details for {{bookingRef}}",
    "body": "Dear {{customerName}}, your seating has been updated to {{seatingZone}}, table {{tableNumber}}. Your live ticket has already been refreshed: {{ticketUrl}}"
  },
  {
    "id": "email-waitlist-promotion",
    "channel": "email",
    "trigger": "waitlist-promotion",
    "subject": "A Zingara table may be available",
    "body": "Dear {{customerName}}, your waitlist request for {{showName}} has been promoted. The box office will confirm the table shortly."
  },
  {
    "id": "email-show-reminder",
    "channel": "email",
    "trigger": "show-reminder",
    "subject": "Your Royal Countess dinner show is approaching",
    "body": "Dear {{customerName}}, we look forward to welcoming you for {{showName}} at {{showTime}}. Table {{tableNumber}} is ready on your live ticket: {{ticketUrl}}"
  },
  {
    "id": "email-post-show-review",
    "channel": "email",
    "trigger": "post-show-review",
    "subject": "Rate your Zingara experience",
    "body": "Dear {{customerName}}, thank you for joining us at {{showName}}. We hope your evening with Zingara was unforgettable. We would be grateful if you shared your experience with us: {{reviewUrl}}"
  },
  {
    "id": "email-check-in-confirmation",
    "channel": "email",
    "trigger": "check-in-confirmation",
    "subject": "Welcome to Zingara",
    "body": "Welcome {{customerName}}. Your arrival for {{bookingRef}} has been recorded. Enjoy The Royal Countess Dinner Show."
  },
  {
    "id": "email-cancellation-refund",
    "channel": "email",
    "trigger": "cancellation-refund",
    "subject": "Cancellation notice for {{bookingRef}}",
    "body": "Dear {{customerName}}, booking {{bookingRef}} has been cancelled. {{refundSummary}}"
  },
  {
    "id": "push-operational-broadcast",
    "channel": "push",
    "trigger": "operational-broadcast",
    "subject": "Zingara guest update",
    "body": "{{message}}"
  },
  {
    "id": "sms-show-reminder",
    "channel": "sms",
    "trigger": "show-reminder",
    "subject": "Zingara reminder",
    "body": "Reminder: {{showName}} at {{showTime}}. Booking {{bookingRef}}, table {{tableNumber}}."
  }
] as const;

test('every released default channel and trigger resolves the exact subject and body including tokens, punctuation and whitespace',()=>{
  assert.deepEqual(defaultCommunicationTemplates.map(t=>t.id).sort(),expected.map(t=>t.id).sort());
  for(const value of expected){
    const template=getCommunicationTemplate([],value.trigger,value.channel);
    assert.ok(template,value.id);
    const {id,trigger,channel,subject,body}=template;
    assert.deepEqual({id,trigger,channel,subject,body},value);
  }
});
