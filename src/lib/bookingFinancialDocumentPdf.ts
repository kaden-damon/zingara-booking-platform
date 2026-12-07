import { ZingaraDocumentCanvas, buildZingaraDocumentPdf, wrapZingaraDocumentText as wrap } from "./xero/documentPdf.ts";
import type { FinancialDocumentSnapshot } from "./bookingFinancialDocument.ts";

const grey = "0.86 0.86 0.86";
const money = (cents: number) => `R${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value: string | null) => value ? new Date(value.length === 10 ? `${value}T12:00:00+02:00` : value).toLocaleDateString("en-ZA", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", year: "numeric" }) : "Not recorded";

export function createBookingFinancialDocumentPdf(document: FinancialDocumentSnapshot, logo?: { base64: string; width: number; height: number }) {
  const pages: ZingaraDocumentCanvas[] = [];
  let page!: ZingaraDocumentCanvas;
  let y = 0;
  const heading = document.kind === "invoice" ? "Invoice" : "Receipt";
  function newPage(continued = false) {
    page = new ZingaraDocumentCanvas(595, 842); pages.push(page);
    page.text(`${heading}${continued ? " - continued" : ""}`, 40, 794, { size: 23, bold: true });
    page.logo(502, 756, 53, logo ? 53 : 32);
    page.text(document.reference, 40, 766, { size: 9, bold: true });
    y = 737;
  }
  function space(height: number) { if (y - height < 65) newPage(true); }
  function text(value: string, width = 515, size = 9) {
    const lines = wrap(value, width, size);
    for (const line of lines) { space(14); page.text(line, 40, y, { size }); y -= 14; }
  }
  newPage();
  text(`Date of issue: ${date(document.issuedAt)}`);
  text(`Booking: ${document.bookingReference}${document.invoiceReference ? ` | Invoice: ${document.invoiceReference}` : ""}`);
  y -= 19;
  const supplier = ["Zingara Productions (Pty) Ltd", "22 Tiverton Road", "Plumstead, Cape Town", "Registration: 2025/603851/07", "VAT: 4450323193", "bookings@zingara.co.za", "021 891 0448"];
  const recipient = ["Bill to", document.billing.name, ...wrap(document.billing.address, 235, 9),
    ...wrap(document.billing.email, 235, 9), ...(document.billing.vatNumber ? [`VAT: ${document.billing.vatNumber}`] : [])];
  const rows = Math.max(supplier.length, recipient.length);
  supplier.forEach((line, i) => page.text(line, 40, y - i * 14, { size: 9, bold: i === 0 }));
  recipient.forEach((line, i) => page.text(line, 320, y - i * 14, { size: 9, bold: i < 2 }));
  y -= rows * 14 + 25;
  text(`${document.venue === "johannesburg" ? "Johannesburg" : "Cape Town"} | ${date(document.performanceDate)} | ${document.performanceTime.slice(0, 5)} | ${document.guests} guests`);
  const received = document.payments.reduce((sum, payment) => sum + payment.grossCents, 0);
  space(45);
  page.text(document.kind === "invoice" ? `${money(document.outstandingCents)} outstanding` : `${money(received)} received`, 40, y - 13, { size: 18, bold: true });
  y -= 49;
  function tableHeader() {
    space(38); page.text("Description", 40, y, { size: 9, bold: true });
    page.text("Qty", 320, y, { align: "right", size: 9 });
    page.text("Unit incl. VAT", 415, y, { align: "right", size: 8 });
    page.text("VAT", 465, y, { align: "right", size: 9 });
    page.text("Amount", 555, y, { align: "right", size: 9 });
    page.line(40, y - 9, 555, y - 9); y -= 27;
  }
  tableHeader();
  for (const line of document.lines) {
    const description = wrap(line.description, 250, 9);
    for (let i = 0; i < description.length; i++) {
      if (y < 80) { newPage(true); tableHeader(); }
      page.text(description[i], 40, y, { size: 9 });
      if (i === 0) {
        page.text(line.quantity, 320, y, { align: "right", size: 9 });
        page.text(money(Math.round(line.totalCents / Number(line.quantity))), 415, y, { align: "right", size: 9 });
        page.text(line.taxCents ? `${line.taxRatePercent}%` : "No VAT", 465, y, { align: "right", size: 8 });
        page.text(money(line.totalCents), 555, y, { align: "right", size: 9 });
      }
      y -= 13;
    }
    page.line(40, y - 2, 555, y - 2, 0.4, grey); y -= 17;
  }
  const summaries: Array<[string, number]> = [
    ...(document.lines.length ? [["Subtotal excluding VAT", document.subtotalCents], ["VAT", document.taxCents]] as Array<[string, number]> : []), ["Original invoice / booking total", document.totalCents],
    ...(document.bookingValueCents !== document.totalCents ? [["Current booking value", document.bookingValueCents]] as Array<[string, number]> : []),
    ["Booking payments / agreed credits", document.bookingPaidCents],
    ["Outstanding booking balance", document.outstandingCents],
  ];
  if (document.kind === "receipt") {
    summaries.push(["Verified payments received", received], ["Refunds recorded", document.refundCents], ["Net receipts", received - document.refundCents]);
  }
  space(summaries.length * 20 + 20); y -= 9;
  summaries.forEach(([label, value], i) => {
    page.line(288, y + 12, 555, y + 12, 0.4, grey);
    page.text(label, 288, y, { size: 8.5, bold: i === summaries.length - 1 });
    page.text(money(value), 555, y, { align: "right", size: 9, bold: i === summaries.length - 1 }); y -= 20;
  });
  if (document.kind === "receipt") {
    space(55); y -= 23; page.text("Payment history", 40, y, { bold: true, size: 14 }); y -= 28;
    for (const payment of document.payments) {
      text(`${payment.method} | Recorded: ${date(payment.date)} | ${money(payment.grossCents)}`);
      text(`${payment.reference} | Applied ${money(payment.appliedCents)} | Fee ${money(payment.feeCents)}`, 515, 7.5);
      y -= 8;
    }
  }
  space(65); y -= 15;
  text(document.kind === "invoice" ? "Tax invoice. Original issued values are retained; current booking payments and balance are shown separately." : "Payment receipt, not a separate tax invoice. Unpaid amounts and agreed non-cash credits are not receipts.", 515, 7.5);
  for (const [index, item] of pages.entries()) {
    item.line(40, 43, 555, 43, 0.5, grey);
    item.text(document.reference, 40, 28, { size: 7.5 });
    item.text(`Page ${index + 1} of ${pages.length}`, 555, 28, { align: "right", size: 7.5 });
  }
  return buildZingaraDocumentPdf(pages, logo);
}
