"use client";

import { getGuestPaymentDisclosures, getGuestVenueInclusions, isStandardPaymentDisclosure } from "@/lib/guestDisclosures";
import { renderCommunicationTemplate, type CommunicationTemplate, type DemoBooking, type DemoShow } from "@/lib/zingaraDemo";

export default function CommunicationTemplatePreview({ template, booking, show }: {
  template: CommunicationTemplate;
  booking: DemoBooking;
  show?: DemoShow;
}) {
  const renderedBody = renderCommunicationTemplate(template.body, booking, show);
  const hasPaymentDisclosure = template.trigger === "reservation-confirmed" || template.trigger === "payment-confirmation";
  const body = hasPaymentDisclosure ? [renderedBody,
    ...getGuestVenueInclusions(show?.location ?? show?.venueName),
    ...getGuestPaymentDisclosures({ booking, showDate: show?.date,
      standardBooking: isStandardPaymentDisclosure(booking), balanceOutstanding: booking.balanceDue,
      gratuityPolicy: booking.gratuityPolicy,
      serviceFeeAmount: Math.max(booking.serviceFeeAmount ?? 0, booking.gratuityCollectedAmount ?? 0),
    }),
  ].filter(Boolean).join("\n\n") : renderedBody;
  return <div className="rounded-2xl border border-white/10 bg-zinc-950 p-4">
    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">Preview</p>
    <p className="mt-3 text-sm font-semibold text-white">{renderCommunicationTemplate(template.subject, booking, show)}</p>
    <p className="mt-2 text-sm leading-6 text-zinc-300">{body}</p>
  </div>;
}
