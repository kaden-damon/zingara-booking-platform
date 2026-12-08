"use client";
import { bookingFinancialDocumentsEnabled } from "@/lib/bookingFinancialDocumentFeature";

import { useEffect, useState } from "react";

import ScannableQrCode from "../../components/ScannableQrCode";
import YourEvening from "../../components/YourEvening";
import type { ResolvedSecretPassword } from "../../../lib/secretPassword";
import AgeRestrictionNotice from "../../components/AgeRestrictionNotice";
import { registerZingaraPushSubscription } from "../../../lib/browserNotifications";
import { isAuthoritativeCorporateBooking } from "../../../lib/bookingClassification";
import {
  fetchSupabaseApi,
  fetchSupabaseBlob,
} from "../../../lib/supabase/apiClient";
import {
  createDownloadableTicketPdf,
  resolveDownloadableTicketPdfInput,
  TicketPdfDataError,
} from "../../../lib/ticketPdf";
import { resolveGuestVisibleTable } from "../../../lib/guestTicketDisplay";
import {
  type DemoBooking,
  type DemoShow,
  type DemoVenueSettings,
  type GuestTicket,
  type PaymentStatus,
  type TicketState,
  defaultVenueSettings,
  getBookingTicketState,
  getSouthAfricaShowDate,
  getIncludedBookingFeeBreakdown,
  getShowLocationOption,
  getTicketStateClasses,
  normalizeShowLocation,
} from "../../../lib/zingaraDemo";

type LiveTicketClientProps = {
  reference: string;
};

type TicketPayload = {
  activeTicket: GuestTicket;
  booking: DemoBooking;
  show: DemoShow | null;
  secretPassword: ResolvedSecretPassword | null;
  tableColour: {
    background: string;
    border: string;
    label: string;
  };
  venueSettings: DemoVenueSettings;
};

const paymentStatusLabels: Record<PaymentStatus, string> = {
  "comp-vip": "Comp/VIP",
  "deposit-paid": "Deposit Paid",
  "fully-paid": "Fully Paid",
  "pending-payment": "Pending Payment",
  refunded: "Refunded",
};

function getPaymentStatus(booking: DemoBooking): PaymentStatus {
  if (booking.paymentStatus) {
    return booking.paymentStatus;
  }

  if (booking.status === "refunded") {
    return "refunded";
  }

  if ((booking.amountPaid ?? 0) >= booking.totalPrice) {
    return "fully-paid";
  }

  if ((booking.amountPaid ?? 0) > 0) {
    return "deposit-paid";
  }

  return "pending-payment";
}

function getTicketState(
  booking: DemoBooking | null,
  ticket: GuestTicket | null,
): TicketState | null {
  if (!booking || !ticket) {
    return null;
  }

  if (ticket.status === "checked-in") {
    return "Checked In";
  }

  return getBookingTicketState(booking);
}

function formatCurrency(amount: number) {
  return `R${amount.toLocaleString()}`;
}

export default function LiveTicketClient({
  reference,
}: LiveTicketClientProps) {
  const [payload, setPayload] = useState<TicketPayload | null>(null);
  const [returnTo, setReturnTo] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [isCustomising, setIsCustomising] = useState(false);
  const [openTicketCode, setOpenTicketCode] = useState<string | null>(
    null,
  );
  const [ticketForms, setTicketForms] = useState<
    Record<string, { email: string; fullName: string; mobile: string }>
  >({});
  const [ticketActionStatus, setTicketActionStatus] =
    useState<Record<string, string>>({});
  const [hasAutoDownloaded, setHasAutoDownloaded] = useState(false);
  const [bookingUpdatesStatus, setBookingUpdatesStatus] = useState("");
  const [bulkTicketCount, setBulkTicketCount] = useState(0);
  const [bulkDownloadStatus, setBulkDownloadStatus] = useState("");
  const venueConfig = payload?.venueSettings ?? defaultVenueSettings;
  const booking = payload?.booking ?? null;
  const activeTicket = payload?.activeTicket ?? null;
  const tableColour = payload?.tableColour ?? {
    background: "#111111",
    border: "#D8C36A",
    label: "Zingara Gold",
  };
  const show = payload?.show ?? null;
  const secretPassword = payload?.secretPassword ?? null;
  const guestTickets = booking?.guestTickets ?? [];
  const ticketState = getTicketState(booking, activeTicket);
  const guestVisibleTable =
    booking && activeTicket
      ? resolveGuestVisibleTable(booking, activeTicket)
      : "";
  const includedBookingFeeBreakdown = booking
    ? getIncludedBookingFeeBreakdown(
        Math.max(
          (booking.subtotalPrice ?? booking.totalPrice) -
            (booking.addonsTotal ?? 0),
          0,
        ),
        booking,
      )
    : null;
  const hasPayFastTransactionSummary =
    typeof booking?.lastProviderGrossAmount === "number" &&
    typeof booking?.lastTransactionFeeAmount === "number";
  const paymentStatus = booking ? getPaymentStatus(booking) : undefined;
  const showLocation = normalizeShowLocation(
    show?.location ?? show?.venueName,
  );
  const ticketLocationOption = showLocation
    ? getShowLocationOption(showLocation)
    : null;

  function isTicketActionBusy(ticketCode: string) {
    const status = ticketActionStatus[ticketCode] ?? "";

    return (
      status === "Saving..." ||
      status === "Preparing PDF..." ||
      status === "Regenerating..." ||
      status === "Sending..."
    );
  }

  async function loadTicketData(nextReference = reference) {
    setIsLoading(true);
    setError("");
    setBulkTicketCount(0);
    setBulkDownloadStatus("");

    try {
      const response = await fetch(
        `/api/tickets/${encodeURIComponent(nextReference)}`,
        { cache: "no-store" },
      );
      const nextPayload = (await response.json()) as
        | TicketPayload
        | { error?: string };

      if (!response.ok || "error" in nextPayload) {
        throw new Error(
          "error" in nextPayload
            ? nextPayload.error ?? "Ticket could not be loaded."
            : "Ticket could not be loaded.",
        );
      }

      const ticketPayload = nextPayload as TicketPayload;

      setPayload(ticketPayload);
      setTicketForms(
        Object.fromEntries(
          (ticketPayload.booking.guestTickets ?? []).map((ticket) => [
            ticket.ticketCode,
            {
              email: ticket.email ?? "",
              fullName: ticket.fullName,
              mobile: ticket.mobile ?? "",
            },
          ]),
        ),
      );
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Ticket could not be loaded.",
      );
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    const nextReturnTo = new URLSearchParams(window.location.search).get(
      "returnTo",
    );
    const shouldCustomise =
      new URLSearchParams(window.location.search).get("customise") === "1";

    setReturnTo(nextReturnTo ?? "");
    setIsCustomising(shouldCustomise);
    void loadTicketData();
    // Ticket payload is keyed by the route reference.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference]);

  useEffect(() => {
    const shouldDownload =
      new URLSearchParams(window.location.search).get("download") === "1";

    if (!shouldDownload || hasAutoDownloaded || !activeTicket) {
      return;
    }

    setHasAutoDownloaded(true);
    void downloadTicket(activeTicket, window);
    // Downloading is intentionally triggered only by the explicit URL flag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTicket?.ticketCode, hasAutoDownloaded]);

  useEffect(() => {
    let active = true;

    if (
      !booking ||
      !isAuthoritativeCorporateBooking({
        bookingOrigin: booking.bookingOrigin,
        bookingSource: booking.source,
        corporateRequestId: booking.corporateRequestId,
      }) ||
      (booking.guestTickets?.length ?? 0) < 2
    ) {
      return () => {
        active = false;
      };
    }

    void fetchSupabaseApi<{ available: boolean; count: number }>(
      `/api/admin/tickets/${encodeURIComponent(booking.reference)}/download-all?manifest=1`,
      { cache: "no-store" },
    )
      .then((manifest) => {
        if (active) {
          setBulkTicketCount(manifest.available ? manifest.count : 0);
          setBulkDownloadStatus(
            manifest.available
              ? ""
              : "No valid tickets are available to download.",
          );
        }
      })
      .catch(() => {
        if (active) {
          setBulkTicketCount(0);
        }
      });

    return () => {
      active = false;
    };
  }, [booking]);

  const handleTicketExit = () => {
    const safeReturnTo =
      returnTo.startsWith("/admin") && !returnTo.startsWith("//")
        ? returnTo
        : "";

    if (safeReturnTo) {
      const referrer = document.referrer
        ? new URL(document.referrer, window.location.origin)
        : null;

      if (
        window.history.length > 1 &&
        referrer?.origin === window.location.origin &&
        referrer.pathname === "/admin"
      ) {
        window.history.back();
        return;
      }

      window.location.assign(safeReturnTo);
      return;
    }

    if (window.history.length > 1) {
      window.history.back();
      return;
    }

    window.location.assign("/admin");
  };

  async function enableBookingUpdates() {
    if (!booking) {
      return;
    }

    setBookingUpdatesStatus("Preparing booking updates...");

    const result = await registerZingaraPushSubscription({
      bookingReference: booking.reference,
      ticketCode: activeTicket?.ticketCode,
      customerName: booking.customer.name,
    });

    setBookingUpdatesStatus(
      result.ok
        ? "Booking updates enabled on this device."
        : result.reason ??
            "Booking updates could not be enabled on this device.",
    );
  }

  async function saveTicket(ticket: GuestTicket) {
    const form = ticketForms[ticket.ticketCode];

    if (!form) {
      return;
    }

    setTicketActionStatus((current) => ({
      ...current,
      [ticket.ticketCode]: "Saving...",
    }));

    const response = await fetch(
      `/api/tickets/${encodeURIComponent(ticket.ticketCode)}`,
      {
        body: JSON.stringify({
          email: ticket.email === undefined && !form.email ? undefined : form.email,
          fullName: form.fullName,
          mobile: ticket.mobile === undefined && !form.mobile ? undefined : form.mobile,
          ticketCode: ticket.ticketCode,
        }),
        headers: { "Content-Type": "application/json" },
        method: "PATCH",
      },
    );

    if (response.ok) {
      setTicketActionStatus((current) => ({
        ...current,
        [ticket.ticketCode]: "✓ Ticket Updated",
      }));
      window.setTimeout(() => {
        setTicketActionStatus((current) => {
          const nextStatus = { ...current };

          delete nextStatus[ticket.ticketCode];
          return nextStatus;
        });
      }, 3200);
      await loadTicketData(ticket.ticketCode);
      return;
    }

    setTicketActionStatus((current) => ({
      ...current,
      [ticket.ticketCode]: "Could not save.",
    }));
  }

  async function runTicketAction(
    ticket: GuestTicket,
    action: "email" | "regenerate" | "resend",
  ) {
    setTicketActionStatus((current) => ({
      ...current,
      [ticket.ticketCode]:
        action === "regenerate" ? "Regenerating..." : "Sending...",
    }));

    const response = await fetch(
      `/api/tickets/${encodeURIComponent(ticket.ticketCode)}`,
      {
        body: JSON.stringify({
          action,
          ticketCode: ticket.ticketCode,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      },
    );

    if (response.ok) {
      setTicketActionStatus((current) => ({
        ...current,
        [ticket.ticketCode]:
          action === "regenerate"
            ? "Ticket regenerated."
            : "Ticket sent.",
      }));
      await loadTicketData(ticket.ticketCode);
      return;
    }

    setTicketActionStatus((current) => ({
      ...current,
      [ticket.ticketCode]: "Action failed.",
    }));
  }

  async function downloadTicket(
    ticket: GuestTicket,
    targetWindow?: Window | null,
  ) {
    if (!booking) {
      return;
    }

    const ticketWindow = targetWindow ?? window.open("", "_blank");

    if (!ticketWindow) {
      setTicketActionStatus((current) => ({
        ...current,
        [ticket.ticketCode]: "Please allow pop-ups to open ticket.",
      }));
      return;
    }

    ticketWindow.opener = null;
    setTicketActionStatus((current) => ({
      ...current,
      [ticket.ticketCode]: "Preparing PDF...",
    }));

    try {
      const pdfInput = resolveDownloadableTicketPdfInput({
        booking,
        secretPassword,
        tableColour,
        ticket,
        show,
        venueSettings: venueConfig,
      });
      const pdfBlob = await createDownloadableTicketPdf(pdfInput);
      const pdfUrl = URL.createObjectURL(pdfBlob);

      ticketWindow.location.href = pdfUrl;
      window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 30000);
      setTicketActionStatus((current) => ({
        ...current,
        [ticket.ticketCode]: "PDF opened.",
      }));
    } catch (error) {
      ticketWindow.close();
      if (error instanceof TicketPdfDataError) {
        console.error("[Zingara ticket PDF] Missing ticket data", {
          bookingReference: booking.reference,
          missingFields: error.missingFields,
          ticketCode: ticket.ticketCode,
        });
      } else {
        console.error("[Zingara ticket PDF] Ticket PDF generation failed", {
          bookingReference: booking.reference,
          error,
          ticketCode: ticket.ticketCode,
        });
      }
      setTicketActionStatus((current) => ({
        ...current,
        [ticket.ticketCode]:
          "Ticket PDF could not be prepared. Please contact Guest Services.",
      }));
    }
  }

  async function downloadAllTickets() {
    if (!booking || bulkTicketCount < 1) {
      return;
    }

    setBulkDownloadStatus("Preparing ticket ZIP...");

    try {
      const zip = await fetchSupabaseBlob(
        `/api/admin/tickets/${encodeURIComponent(booking.reference)}/download-all`,
      );
      const url = URL.createObjectURL(zip);
      const link = document.createElement("a");

      link.href = url;
      link.download = `${booking.reference}-All-Tickets.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setBulkDownloadStatus(
        `${bulkTicketCount} valid ${bulkTicketCount === 1 ? "ticket" : "tickets"} downloaded.`,
      );
    } catch (downloadError) {
      setBulkDownloadStatus(
        downloadError instanceof Error
          ? downloadError.message
          : "Tickets could not be prepared for download.",
      );
    }
  }

  return (
    <main className="min-h-screen bg-black px-3 py-4 text-white sm:px-5 sm:py-6">
      <header className="mx-auto mb-3 flex max-w-4xl justify-start">
        <nav
          aria-label="Live ticket navigation"
          className="flex items-center"
        >
          <button
            type="button"
            onClick={handleTicketExit}
            className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#D8C36A]/40 bg-[#D8C36A]/10 px-5 py-3 text-xs font-semibold uppercase tracking-[0.14em] text-[#F3E5A0] transition hover:border-[#F3E5A0] hover:bg-[#D8C36A]/20"
          >
            Back
          </button>
        </nav>
      </header>
      <section className="mx-auto max-w-4xl overflow-hidden rounded-2xl border border-[#D8C36A]/40 bg-[#0b0b0b] shadow-xl">
        <div className="border-b border-[#D8C36A]/25 p-4 sm:p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#D8C36A]">
            {venueConfig.ticketBranding.accentText ||
              venueConfig.venueName}
          </p>
          <div
            aria-label={venueConfig.brandTitle}
            className="mt-2 h-9 w-28 bg-contain bg-left bg-no-repeat"
            style={{
              backgroundImage: `url("${venueConfig.ticketBranding.ticketLogoUrl || venueConfig.logoUrl}")`,
            }}
          />
          <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-2xl font-bold sm:text-3xl">
                Live Digital Ticket
              </h1>
            </div>
            <div className="flex flex-wrap gap-2 sm:max-w-md sm:justify-end">
              {booking && booking.partySize > 1 && (
                <button
                  type="button"
                  onClick={() => setIsCustomising((current) => !current)}
                  className="rounded-full border border-[#D8C36A]/40 px-5 py-3 text-xs font-semibold uppercase tracking-[0.14em] text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black"
                >
                  Customise Tickets
                </button>
              )}
              {bulkTicketCount > 0 && (
                <button
                  type="button"
                  onClick={() => void downloadAllTickets()}
                  disabled={bulkDownloadStatus === "Preparing ticket ZIP..."}
                  className="rounded-full border border-[#D8C36A]/40 px-5 py-3 text-xs font-semibold uppercase tracking-[0.14em] text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black disabled:cursor-wait disabled:opacity-50"
                >
                  Download All Tickets
                </button>
              )}
              {booking && (
                <button
                  type="button"
                  onClick={() => void enableBookingUpdates()}
                  className="rounded-full border border-[#D8C36A]/40 px-5 py-3 text-xs font-semibold uppercase tracking-[0.14em] text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black"
                >
                  Get Booking Updates
                </button>
              )}
            </div>
          </div>
          {bookingUpdatesStatus && (
            <p className="mt-4 text-sm font-semibold text-emerald-300">
              {bookingUpdatesStatus}
            </p>
          )}
          {bulkDownloadStatus && (
            <p className="mt-4 text-sm font-semibold text-[#F3E5A0]">
              {bulkDownloadStatus}
            </p>
          )}
        </div>

        {isLoading ? (
          <div className="p-8">
            <div className="rounded-2xl border border-white/10 bg-black/30 p-6 text-zinc-300">
              Loading ticket...
            </div>
          </div>
        ) : error || !ticketState || !booking || !activeTicket ? (
          <div className="p-8">
            <div className="rounded-2xl border border-red-400/30 bg-red-950/20 p-6">
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-red-300">
                Ticket Not Found
              </p>
              <p className="mt-3 text-zinc-300">
                {error ||
                  "No booking or ticket record matches this reference."}
              </p>
              <p className="mt-4 font-mono text-sm text-zinc-500">
                {reference}
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_240px]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className={`rounded-full border px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] ${getTicketStateClasses(ticketState)}`}
                >
                  {ticketState}
                </span>
                <span className="rounded-full border border-white/10 bg-black/35 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-zinc-300">
                  Ticket {activeTicket.index} of {activeTicket.total}
                </span>
              </div>

              <h2 className="mt-3 break-words text-2xl font-bold">
                {activeTicket.fullName || booking.customer.name || "Guest"}
              </h2>
              <p className="mt-1 break-words text-sm text-zinc-400">
                {[activeTicket.email, activeTicket.mobile].filter(Boolean).join(" · ")}
              </p>

              <div className="mt-4 space-y-3">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-y border-white/10 py-3 text-sm [&_dt]:text-xs [&_dt]:text-zinc-500 [&_dd]:mt-1 [&_dd]:break-words [&_dd]:font-semibold">
                  <div><dt>Booking reference</dt><dd className="font-mono text-[#D8C36A]">{booking.reference}</dd></div>
                  <div><dt>Date</dt><dd>{show ? getSouthAfricaShowDate(show) : "To be confirmed"}</dd></div>
                  {ticketLocationOption && <>
                    <div><dt>Location</dt><dd>{ticketLocationOption.city}</dd></div>
                    <div><dt>Court</dt><dd>{ticketLocationOption.courtName}</dd></div>
                  </>}
                  <div><dt>Seating</dt><dd>{booking.zoneTitle}</dd></div>
                  {guestVisibleTable && <div><dt>Table</dt><dd>{guestVisibleTable}</dd></div>}
                  <div className="col-span-2"><dt>Table colour</dt><dd className="flex items-center gap-2"><span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full border" style={{ backgroundColor: tableColour.background, borderColor: tableColour.border }} />{tableColour.label}</dd></div>
                </dl>
                {showLocation && (
                  <YourEvening
                    settings={venueConfig}
                    location={showLocation}
                    compact
                    className="rounded-xl"
                  />
                )}
                {secretPassword && (
                  <div className="rounded-xl border border-[#D8C36A]/35 bg-black/55 p-3 text-center">
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#D8C36A]">
                      {secretPassword.heading}
                    </p>
                    <p className="mt-3 font-serif text-2xl font-semibold text-[#FFF4C4]">
                      {secretPassword.phrase}
                    </p>
                    <p className="mt-2 text-sm text-zinc-300">
                      {secretPassword.instruction}
                    </p>
                  </div>
                )}
                <AgeRestrictionNotice compact />
              </div>

              <div className="mt-3 border-t border-white/10 pt-3">
                <p className="text-sm font-semibold text-[#D8C36A]">
                  {paymentStatus ? paymentStatusLabels[paymentStatus] : "Pending Payment"}
                </p>
                <p className="mt-2 text-sm text-zinc-400">
                  {hasPayFastTransactionSummary ? (
                    <>
                      Latest payment: Applied{" "}
                      {formatCurrency(
                        booking.lastBookingAppliedAmount ?? 0,
                      )}{" "}
                      · Transaction Fee{" "}
                      {formatCurrency(
                        booking.lastTransactionFeeAmount ?? 0,
                      )}{" "}
                      · Received{" "}
                      {formatCurrency(
                        booking.lastProviderGrossAmount ?? 0,
                      )}{" "}
                      ·{" "}
                    </>
                  ) : includedBookingFeeBreakdown ? (
                    <>
                      Ticket{" "}
                      {formatCurrency(
                        includedBookingFeeBreakdown.ticketAmount,
                      )}{" "}
                      · Booking Fee{" "}
                      {formatCurrency(
                        includedBookingFeeBreakdown.bookingFee,
                      )}{" "}
                      ·{" "}
                    </>
                  ) : null}
                  Paid {formatCurrency(booking.amountPaid ?? 0)} · Balance{" "}
                  {formatCurrency(booking.balanceDue ?? 0)}
                </p>
                <p className="mt-3 text-xs text-zinc-500">
                  {venueConfig.ticketBranding.footerNote}
                </p>
              </div>

              {isCustomising && (
                <div className="mt-6 rounded-2xl border border-[#D8C36A]/25 bg-black/35 p-5">
                  <p className="text-sm font-semibold uppercase tracking-[0.18em] text-[#F2D66C]">
                    Customise Tickets
                  </p>
                  <div className="mt-4 space-y-4">
                    {guestTickets.map((ticket) => {
                      const isReadOnly = ticket.status === "checked-in";
                      const isOpen = openTicketCode === ticket.ticketCode;
                      const form = ticketForms[ticket.ticketCode] ?? {
                        email: ticket.email ?? "",
                        fullName: ticket.fullName,
                        mobile: ticket.mobile ?? "",
                      };

                      return (
                        <div
                          key={ticket.ticketCode}
                          className="overflow-hidden rounded-2xl border border-white/10 bg-black/30"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setOpenTicketCode((currentCode) =>
                                currentCode === ticket.ticketCode
                                  ? null
                                  : ticket.ticketCode,
                              )
                            }
                            className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition hover:bg-white/5"
                            aria-expanded={isOpen}
                          >
                            <span>
                              <span className="block font-semibold text-white">
                                Ticket {ticket.index} of {ticket.total}
                              </span>
                              <span className="mt-1 block text-xs text-zinc-400">
                                {ticket.fullName} · {ticket.ticketCode}
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-2">
                              <span className="rounded-full border border-white/10 px-2.5 py-1 text-[0.65rem] uppercase tracking-[0.12em] text-zinc-300">
                                {isReadOnly ? "Checked In" : "Editable"}
                              </span>
                              <span className="text-lg text-[#F2D66C]">
                                {isOpen ? "−" : "+"}
                              </span>
                            </span>
                          </button>

                          {isOpen && (
                            <div className="border-t border-white/10 p-4">
                              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                                <input
                                  value={form.fullName}
                                  readOnly={isReadOnly}
                                  onChange={(event) =>
                                    setTicketForms((current) => ({
                                      ...current,
                                      [ticket.ticketCode]: {
                                        ...form,
                                        fullName: event.target.value,
                                      },
                                    }))
                                  }
                                  placeholder="Full Name"
                                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm read-only:opacity-60"
                                />
                                <input
                                  value={form.email}
                                  readOnly={isReadOnly}
                                  onChange={(event) =>
                                    setTicketForms((current) => ({
                                      ...current,
                                      [ticket.ticketCode]: {
                                        ...form,
                                        email: event.target.value,
                                      },
                                    }))
                                  }
                                  placeholder="Email Address"
                                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm read-only:opacity-60"
                                />
                                <input
                                  value={form.mobile}
                                  readOnly={isReadOnly}
                                  onChange={(event) =>
                                    setTicketForms((current) => ({
                                      ...current,
                                      [ticket.ticketCode]: {
                                        ...form,
                                        mobile: event.target.value,
                                      },
                                    }))
                                  }
                                  placeholder="Mobile Number"
                                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm read-only:opacity-60"
                                />
                              </div>

                              <div className="mt-4 space-y-3">
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    disabled={
                                      isReadOnly ||
                                      isTicketActionBusy(ticket.ticketCode)
                                    }
                                    onClick={() => void saveTicket(ticket)}
                                    className="rounded-full bg-white px-5 py-2.5 text-xs font-semibold text-black transition hover:bg-zinc-300 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    {ticketActionStatus[ticket.ticketCode] ===
                                    "Saving..."
                                      ? "Saving..."
                                      : "Save"}
                                  </button>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    disabled={isTicketActionBusy(
                                      ticket.ticketCode,
                                    )}
                                    onClick={() => void downloadTicket(ticket)}
                                    className="rounded-full border border-[#D8C36A]/40 px-4 py-2 text-xs font-semibold text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black disabled:cursor-wait disabled:opacity-50"
                                  >
                                    {ticketActionStatus[ticket.ticketCode] ===
                                    "Preparing PDF..."
                                      ? "Preparing..."
                                      : "Download Ticket"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isTicketActionBusy(
                                      ticket.ticketCode,
                                    )}
                                    onClick={() =>
                                      void runTicketAction(ticket, "email")
                                    }
                                    className="rounded-full border border-white/15 px-4 py-2 text-xs font-semibold text-zinc-300 transition hover:bg-white hover:text-black disabled:cursor-wait disabled:opacity-50"
                                  >
                                    {ticketActionStatus[ticket.ticketCode] ===
                                    "Sending..."
                                      ? "Sending..."
                                      : "Email Ticket"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isTicketActionBusy(
                                      ticket.ticketCode,
                                    )}
                                    onClick={() =>
                                      void runTicketAction(ticket, "resend")
                                    }
                                    className="rounded-full border border-white/15 px-4 py-2 text-xs font-semibold text-zinc-300 transition hover:bg-white hover:text-black disabled:cursor-wait disabled:opacity-50"
                                  >
                                    {ticketActionStatus[ticket.ticketCode] ===
                                    "Sending..."
                                      ? "Sending..."
                                      : "Resend Ticket"}
                                  </button>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    disabled={
                                      isReadOnly ||
                                      isTicketActionBusy(ticket.ticketCode)
                                    }
                                    onClick={() =>
                                      void runTicketAction(
                                        ticket,
                                        "regenerate",
                                      )
                                    }
                                    className="rounded-full border border-amber-300/35 px-4 py-2 text-xs font-semibold text-amber-100 transition hover:bg-amber-200 hover:text-black disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    Regenerate
                                  </button>
                                </div>
                              </div>

                              {ticketActionStatus[ticket.ticketCode] && (
                                <p className="mt-3 text-sm font-semibold text-emerald-300 transition-opacity">
                                  {ticketActionStatus[ticket.ticketCode]}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

              <div className="order-first flex min-w-0 flex-col items-center lg:order-last">
              <ScannableQrCode
                value={activeTicket.ticketCode}
                label="Scannable individual ticket QR code"
                logoUrl={venueConfig.faviconUrl}
                className="max-w-[240px] rounded-xl shadow-none"
              />
              <p className="mt-4 text-center text-sm font-semibold text-white">
                Ticket {activeTicket.index} of {activeTicket.total}
              </p>
              <p className="mt-2 break-all text-center font-mono text-xs text-zinc-400">
                {activeTicket.ticketCode}
              </p>
              <button
                type="button"
                onClick={() => void downloadTicket(activeTicket)}
                className="mt-5 rounded-full bg-[#D8C36A] px-5 py-3 text-xs font-bold text-black transition hover:bg-[#F2D66C]"
              >
                Download Ticket
              </button>
              <a
                href={`/api/tickets/${encodeURIComponent(activeTicket.ticketCode)}/apple-wallet`}
                aria-label="Add this ticket to Apple Wallet"
                className="mt-3 inline-block p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2D66C]"
              >
                <img
                  src="/brand/apple-wallet/add-to-apple-wallet.svg"
                  alt="Add to Apple Wallet"
                  className="h-11 w-auto max-w-[calc(100vw-3rem)]"
                />
              </a>
              {ticketActionStatus[activeTicket.ticketCode] && (
                <p className="mt-3 text-center text-sm font-semibold text-emerald-300">
                  {ticketActionStatus[activeTicket.ticketCode]}
                </p>
              )}
              {bookingFinancialDocumentsEnabled && <div aria-label="Booking financial documents" className="mt-4 flex w-full flex-wrap justify-center gap-2 border-t border-white/10 pt-4">
                {(["Invoice", "Receipt"] as const).map(kind => (
                  <a key={kind} href={`/find-booking?reference=${encodeURIComponent(booking.reference)}${showLocation ? `&location=${encodeURIComponent(showLocation)}` : ""}`} className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#D8C36A]/40 px-4 py-2 text-xs font-semibold text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-[#D8C36A]">
                    Download {kind}
                  </a>
                ))}
              </div>}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
