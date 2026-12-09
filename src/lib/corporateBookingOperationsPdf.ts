import {
  corporateChecklistItems,
  type CorporateBookingOperations,
  type CorporateOperationsBookingSnapshot,
  type CorporateOperationsDocument,
} from "@/lib/corporateBookingOperations";
import {
  buildZingaraDocumentPdf,
  measureZingaraDocumentText,
  wrapZingaraDocumentText,
  ZingaraDocumentCanvas,
} from "@/lib/xero/documentPdf";

export type CorporateOperationsPdfContext = {
  operations: CorporateBookingOperations;
  snapshot: CorporateOperationsBookingSnapshot;
};

const A4_WIDTH = 595.25;
const A4_HEIGHT = 842;
const CONTENT_LEFT = 72;
const CONTENT_RIGHT = 523;
const CONTENT_WIDTH = CONTENT_RIGHT - CONTENT_LEFT;
const RED = "0.82 0 0";
const YELLOW = "1 1 0";
const LIGHT_GREY = "0.86 0.86 0.86";
const EMPTY_VALUES = new Set([
  "not recorded",
  "company not linked",
  "floor assignment required",
  "not assigned",
  "none",
  "n/a",
  "not applicable",
]);

function clean(value: string) {
  const normalized = value.trim();
  return EMPTY_VALUES.has(normalized.toLowerCase()) ? "" : normalized;
}

function wrapOperationalText(value: string, width: number, size: number, bold = false) {
  return wrapZingaraDocumentText(value, width, size, bold).filter((line) => line !== "-");
}

function money(value: number) {
  return `R${value.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;
}

function dateLabel(value: string) {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-ZA", {
      day: "2-digit",
      month: "long",
      timeZone: "Africa/Johannesburg",
      year: "numeric",
    }).format(date);
}

function page(canvas: ZingaraDocumentCanvas) {
  return { content: canvas.content, height: canvas.height, width: canvas.width };
}

function strokeRect(canvas: ZingaraDocumentCanvas, x: number, y: number, width: number, height: number, lineWidth = 0.7) {
  canvas.line(x, y, x + width, y, lineWidth);
  canvas.line(x + width, y, x + width, y + height, lineWidth);
  canvas.line(x + width, y + height, x, y + height, lineWidth);
  canvas.line(x, y + height, x, y, lineWidth);
}

function underline(
  canvas: ZingaraDocumentCanvas,
  value: string,
  x: number,
  y: number,
  size: number,
  align: "left" | "center" = "center",
) {
  canvas.text(value, x, y, { align, bold: true, size });
  const width = measureZingaraDocumentText(value, size, true);
  const start = align === "center" ? x - width / 2 : x;
  canvas.line(start, y - 2, start + width, y - 2, 0.6);
}

function highlightedLines(
  canvas: ZingaraDocumentCanvas,
  values: string[],
  y: number,
  options: { maxWidth?: number; size?: number } = {},
) {
  const size = options.size ?? 9.5;
  const maxWidth = options.maxWidth ?? 425;
  let cursor = y;
  for (const value of values.filter(Boolean)) {
    for (const line of wrapOperationalText(value, maxWidth, size, true)) {
      const width = Math.min(maxWidth, measureZingaraDocumentText(line, size, true) + 8);
      canvas.rect((A4_WIDTH - width) / 2, cursor - 2, width, size + 4, YELLOW);
      canvas.text(line, A4_WIDTH / 2, cursor, { align: "center", bold: true, color: RED, size });
      cursor -= size + 6;
    }
  }
  return cursor;
}

function footerReference(canvas: ZingaraDocumentCanvas, snapshot: CorporateOperationsBookingSnapshot) {
  canvas.text(snapshot.bookingReference, CONTENT_RIGHT, 24, { align: "right", size: 6.8 });
}

function operationalHeader(canvas: ZingaraDocumentCanvas, title: string, snapshot: CorporateOperationsBookingSnapshot) {
  canvas.logo(205, 665, 185, 109);
  canvas.text(title, A4_WIDTH / 2, 612, { align: "center", bold: true, size: 11.5 });
  strokeRect(canvas, CONTENT_LEFT, 445, CONTENT_WIDTH, 125, 0.8);
  canvas.line(CONTENT_LEFT, 493, CONTENT_RIGHT, 493, 0.7);

  const rows: Array<[string, string, number]> = [
    ["Date:", dateLabel(snapshot.showDate), 554],
    ["Client Name:", clean(snapshot.companyName), 540],
    ["Booked through:", clean(snapshot.bookedThrough), 526],
    ["Organiser:", clean(snapshot.organiserName), 512],
    ["Number of guests:", String(snapshot.guestCount), 481],
    ["TABLE NUMBERS:", clean(snapshot.tableSummary), 467],
    ["Seating:", clean(snapshot.seating), 449],
  ];
  for (const [label, value, y] of rows) {
    canvas.text(label, 79, y, { bold: true, size: 8.8 });
    if (label === "TABLE NUMBERS:") {
      const tableList = value.replaceAll("+", " + ").replace(/\s+/g, " ");
      canvas.textLines(wrapOperationalText(tableList, 330, 6.2).slice(0, 2), 177, y, { leading: 7, size: 6.2 });
    } else {
      canvas.text(value, 177, y, { size: 8.8 });
    }
  }
  footerReference(canvas, snapshot);
}

function settlementInstruction(value: string) {
  const contact = clean(value);
  if (!contact) return "";
  return /settle|settling|payment/i.test(contact) ? contact : `${contact} will be settling the bill.`;
}

function barInstructions(operations: CorporateBookingOperations) {
  const result: string[] = [];
  if (operations.barServicePlan === "no-bar-tab") result.push("No Bar Tab");
  if (operations.barServicePlan === "limited" && operations.operationalBarLimit !== null) result.push(`${money(operations.operationalBarLimit)} Bar Limit`);
  if (operations.barServicePlan === "open") result.push("Open Bar Tab");
  result.push(
    clean(operations.barLimitInstructions),
    clean(operations.alcoholRestrictions),
    settlementInstruction(operations.settlementContact),
    clean(operations.barRequests),
  );
  return result.filter(Boolean);
}

function drawContinuation(snapshot: CorporateOperationsBookingSnapshot, documentTitle: string, title: string, lines: string[]) {
  const canvas = new ZingaraDocumentCanvas(A4_WIDTH, A4_HEIGHT);
  canvas.logo(225, 720, 145, 85);
  canvas.text(documentTitle, A4_WIDTH / 2, 700, { align: "center", bold: true, size: 12 });
  strokeRect(canvas, CONTENT_LEFT, 72, CONTENT_WIDTH, 580, 0.7);
  underline(canvas, title, A4_WIDTH / 2, 630, 10);
  canvas.textLines(lines, 84, 603, { leading: 12, size: 9 });
  footerReference(canvas, snapshot);
  return canvas;
}

function createBarBrief(context: CorporateOperationsPdfContext) {
  const { operations, snapshot } = context;
  const canvas = new ZingaraDocumentCanvas(A4_WIDTH, A4_HEIGHT);
  operationalHeader(canvas, "BAR BRIEF:", snapshot);
  strokeRect(canvas, CONTENT_LEFT, 95, CONTENT_WIDTH, 350, 0.7);
  canvas.line(CONTENT_LEFT, 355, CONTENT_RIGHT, 355, 0.7);
  canvas.line(CONTENT_LEFT, 170, CONTENT_RIGHT, 170, 0.7);

  const wristbandLines = clean(operations.wristbandDetails)
    ? wrapOperationalText(clean(operations.wristbandDetails), 425, 9.2, true)
    : [];
  highlightedLines(canvas, wristbandLines.slice(0, 4), 428, { maxWidth: 425, size: 9.2 });

  underline(canvas, "Bar Brief", A4_WIDTH / 2, 337, 10);
  const instructionLines = barInstructions(operations).flatMap((value) => wrapOperationalText(value, 425, 9.2, true));
  highlightedLines(canvas, instructionLines.slice(0, 10), 313, { maxWidth: 425, size: 9.2 });

  underline(canvas, "Special Requests", A4_WIDTH / 2, 151, 10);
  const specialLines = clean(operations.specialRequests)
    ? wrapOperationalText(clean(operations.specialRequests), 425, 8.8)
    : [];
  canvas.textLines(specialLines.slice(0, 3), A4_WIDTH / 2, 130, { align: "center", leading: 11, size: 8.8 });

  const overflow = [
    ...wristbandLines.slice(4).map((value) => `WRISTBANDS: ${value}`),
    ...instructionLines.slice(10).map((value) => `BAR: ${value}`),
    ...specialLines.slice(3).map((value) => `SPECIAL REQUEST: ${value}`),
  ];
  const continuations: ZingaraDocumentCanvas[] = [];
  for (let index = 0; index < overflow.length; index += 43) {
    continuations.push(drawContinuation(snapshot, "BAR BRIEF - CONTINUED", "Operational Notes", overflow.slice(index, index + 43)));
  }
  return buildZingaraDocumentPdf([page(canvas), ...continuations.map(page)]);
}

function createFunctionBrief(context: CorporateOperationsPdfContext) {
  const { snapshot: s, operations: o } = context;
  const left = 44, right = A4_WIDTH - 44, width = right - left;
  const gold = "0.56 0.46 0.22", grey = "0.38 0.38 0.38", rule = "0.82 0.82 0.82";
  const pages: ZingaraDocumentCanvas[] = [];
  let canvas!: ZingaraDocumentCanvas;
  let y = 720;
  // Conservative wrapping also breaks long identifiers; no fixed line limits.
  const lines = (value: string, available = width, size = 10) => {
    const measure = (text: string) => [...text.normalize("NFKD")].reduce((sum, character) => sum +
      (/[MWmw@%]/.test(character) ? 1.02 : /[A-Z]/.test(character) ? 0.76 : 0.62) * size, 0);
    const result: string[] = [];
    let line = "";
    for (const word of value.trim().split(/\s+/).filter(Boolean)) {
      if (line && measure(`${line} ${word}`) > available) { result.push(line); line = ""; }
      for (const character of word) {
        if (measure(line + character) > available) { result.push(line); line = ""; }
        line += character;
      }
      line += " ";
    }
    if (line.trim()) result.push(line.trim());
    return result.length ? result : ["Not recorded"];
  };
  function newPage(worksheet = false) {
    canvas = new ZingaraDocumentCanvas(A4_WIDTH, A4_HEIGHT); pages.push(canvas);
    canvas.logo(left, 752, 88, 52);
    canvas.text(worksheet ? "GRATUITY DISTRIBUTION" : "FUNCTION BRIEF", 151, 784, { bold: true, size: 17 });
    canvas.text(`${s.venue === "johannesburg" || s.venue === "Johannesburg" ? "Johannesburg" : s.venue === "cape-town" || s.venue === "Cape Town" ? "Cape Town" : s.venue} | ${dateLabel(s.showDate)} | ${s.showTime}`, 151, 765, { size: 9, color: grey });
    canvas.line(left, 740, right, 740, 0.8, gold);
    y = 720;
  }
  function heading(title: string, continued = false) {
    canvas.text(`${title}${continued ? " - continued" : ""}`, left, y, { bold: true, size: 11, color: gold });
    y -= 9; canvas.line(left, y, right, y, 0.45, rule); y -= 14;
  }
  function ensure(height: number, title: string, continued = true) {
    if (y - height < 54) { newPage(); heading(title, continued); return true; }
    return false;
  }
  function row(label: string, value: string, title: string, bold = false) {
    const wrapped = lines(value, width - 145, 10);
    ensure(Math.min(wrapped.length, 2) * 14 + 5, title);
    canvas.text(label, left, y, { size: 9.3, bold, color: grey });
    for (const line of wrapped) {
      ensure(14, title); canvas.text(line, left + 145, y, { size: 10, bold }); y -= 14;
    }
    y -= 2;
  }
  const seen = new Set<string>();
  function section(title: string, values: string[]) {
    const paragraphs = values.flatMap(value => value.split(/\r?\n/)).map(value => value.trim()).filter(Boolean).filter(value => {
      const key = value.toLowerCase().replace(/^[\s•*-]+/, "").replace(/\s+/g, " ");
      if (key.length < 24) return true;
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
    if (!paragraphs.length) return;
    if (!ensure(52, title, false)) heading(title);
    for (const paragraph of paragraphs) {
      const wrapped = lines(paragraph);
      ensure(Math.min(2, wrapped.length) * 14, title);
      for (const line of wrapped) { ensure(14, title); canvas.text(line, left, y, { size: 10 }); y -= 14; }
      y -= 3;
    }
    y -= 6;
  }
  newPage();
  row("Company", s.companyName, "Booking details", true);
  row("Booking reference", s.bookingReference, "Booking details");
  row("Organiser", [s.organiserName, s.organiserEmail, s.organiserPhone].filter(Boolean).join(" | "), "Booking details");
  row("Booked through", s.bookedThrough, "Booking details");
  row("Guests / seating", `${s.guestCount} guests | ${s.seating}`, "Booking details", true);
  row("Tables", s.tableSummary, "Booking details"); y -= 9;

  if (!ensure(75, "Financial summary", false)) heading("Financial summary");
  const financial: Array<[string, number]> = [];
  if (s.packageName) row("Buyout package", s.packageName, "Financial summary");
  if (s.packageBaseAmount != null) financial.push(["Package base", s.packageBaseAmount]);
  if (s.vatAmount != null) financial.push(["VAT", s.vatAmount]);
  financial.push([s.vatAmount != null ? "Tickets (including VAT)" : "Tickets", s.ticketValue]);
  if (s.chargedGratuityAmount !== undefined && s.chargedGratuityAmount !== s.ticketGratuityAmount &&
    s.chargedGratuityAmount !== s.ticketGratuityAmount + s.barGratuityAmount) financial.push(["Gratuity charged", s.chargedGratuityAmount]);
  financial.push(["Show gratuity paid", s.ticketGratuityAmount]);
  if (s.barTabAmount > 0) financial.push(["Prepaid drinks / Bar Tab", s.barTabAmount]);
  if (s.barGratuityAmount > 0) financial.push(["Drinks gratuity paid", s.barGratuityAmount]);
  const barAddons = s.addOns.filter(addon => /^bar\s*tab\b/i.test(addon.name.trim()));
  const barAlreadyShown = barAddons.reduce((sum, addon) => sum + addon.amount, 0) === s.barTabAmount;
  for (const addon of s.addOns) {
    if (!barAlreadyShown || !barAddons.includes(addon)) {
      financial.push([`${addon.name}${addon.quantity > 1 ? ` (x${addon.quantity})` : ""}`, addon.amount]);
      if (addon.gratuityPaid > 0) financial.push([`${addon.name} gratuity paid`, addon.gratuityPaid]);
    }
  }
  if (s.bookingFeeAmount > 0) financial.push(["Booking Fee", s.bookingFeeAmount]);
  if ((s.discountAmount ?? 0) > 0) financial.push(["Recorded discount", s.discountAmount!]);
  const allocation = s.financialAllocation;
  if (allocation) {
    const adjustments: Array<[string, number | undefined]> = [
      ["Ticket forfeiture", allocation.forfeitedAmount], ["Gratuity forfeiture", allocation.gratuityForfeitedAmount],
      ["Refund reserved (not issued)", allocation.refundReviewAmount], ["Gratuity reserved", allocation.gratuityReviewAmount],
      ["Unpaid ticket balance released", allocation.releasedUnpaidAmount], ["Allocated towards balance", allocation.outstandingBalanceAllocationAmount],
    ];
    for (const [label, amount] of adjustments) if (amount && amount > 0) financial.push([label, amount]);
    const other = (allocation.otherAmount ?? 0) - s.barGratuityAmount - s.bookingFeeAmount - s.addOns.reduce((sum, addon) => sum + addon.amount, 0);
    if (other > 0) financial.push(["Other retained charges", other]);
  }
  financial.push(["Total booking obligation", s.totalAmount], ["Payments received", s.amountPaid], ["Outstanding balance", s.outstandingAmount]);
  for (const [label, amount] of financial) {
    const wrapped = lines(label, width - 130, 9.5);
    ensure(wrapped.length * 14 + 15, "Financial summary");
    const bold = ["Total booking obligation", "Outstanding balance"].includes(label);
    if (label === "Total booking obligation") { canvas.line(left, y + 9, right, y + 9, 0.5, rule); y -= 5; }
    canvas.textLines(wrapped, left, y, { size: 9.5, leading: 14, bold });
    const formatted = money(amount);
    const amountWidth = [...formatted].reduce((sum, character) => sum + (/[0-9]/.test(character) ? 0.556 : character === "R" ? 0.722 : character === "-" ? 0.333 : 0.278) * 10, 0);
    canvas.text(formatted, right - amountWidth, y, { size: 10, bold }); y -= wrapped.length * 14 + 2;
  }
  if (s.vatAmount == null) { ensure(25, "Financial summary"); canvas.text("VAT: not separately recorded for the current agreement", left, y, { size: 8.5, color: grey }); y -= 14; }
  y -= 10;
  section("Event requirements", [o.eventRequirements]);
  section("Running Order", [o.runningOrder]);
  section("Special Requests", [o.specialRequests]);
  section("Dietaries and Allergies", [...s.dietaryRequirements, o.dietaryNotes]);
  section("Accessibility", [o.accessibilityNotes]);
  section("Bar service and instructions", [o.wristbandDetails ? `Wristbands: ${o.wristbandDetails}` : "", ...barInstructions(o)]);
  section("Operational Notes", [o.functionNotes]);
  section("Gratuity allocation instructions", [o.gratuityAllocation]);
  section("Add-on details", s.addOns.map(addon => [addon.name, `Quantity: ${addon.quantity}`, addon.description].filter(Boolean).join(" | ")));
  section("Staff details", [o.employeeName ? `Employee: ${o.employeeName}` : "", o.managerName ? `Manager: ${o.managerName}` : ""]);
  // Preserve an unstructured historical summary only when structured allocation is unavailable.
  if (!allocation && s.reductionSummary) section("Financial allocation notes", [s.reductionSummary]);

  newPage(true);
  row("Company", s.companyName, "Gratuity distribution", true);
  row("Booking reference", s.bookingReference, "Gratuity distribution");
  if (s.barGratuityAmount > 0) {
    row("Show gratuity paid", money(s.ticketGratuityAmount), "Gratuity distribution", true);
    row("Drinks gratuity paid", money(s.barGratuityAmount), "Gratuity distribution", true);
    row("Total gratuity paid", money(s.ticketGratuityAmount + s.barGratuityAmount), "Gratuity distribution", true);
  } else row("Gratuity paid", money(s.ticketGratuityAmount), "Gratuity distribution", true);
  y -= 12;
  if (y - 465 < 54) newPage(true);
  heading("Gratuity Breakdown");
  for (const label of ["WAITERS", "RUNNERS", "BAR", "TIP PER STAFF MEMBER"]) {
    canvas.text(label, left, y, { bold: true, size: 9 }); canvas.line(left + 150, y - 3, right, y - 3, 0.5, rule); y -= 30;
  }
  y -= 14;
  const columnWidth = (width - 32) / 3;
  for (const [column, group] of [{ label: "WAITERS", count: 9 }, { label: "RUNNERS", count: 6 }, { label: "BAR", count: 10 }].entries()) {
    const x = left + column * (columnWidth + 16);
    canvas.text(group.label, x, y, { size: 10, bold: true, color: gold });
    for (let index = 0; index < group.count; index++) {
      const baseline = y - 30 - index * 25;
      canvas.text(`${index + 1}.`, x, baseline, { size: 9 }); canvas.line(x + 19, baseline - 3, x + columnWidth, baseline - 3, 0.4, rule);
    }
  }
  pages.forEach((current, index) => {
    current.line(left, 37, right, 37, 0.5, rule);
    current.text(s.bookingReference, left, 23, { size: 8, color: grey });
    current.text(`Page ${index + 1} of ${pages.length}`, right, 23, { size: 8, align: "right", color: grey });
  });
  return buildZingaraDocumentPdf(pages.map(page));
}

function checklistAnswer(
  operations: CorporateBookingOperations,
  snapshot: CorporateOperationsBookingSnapshot,
  id: (typeof corporateChecklistItems)[number]["id"],
) {
  const entry = operations.checklist[id];
  if (entry.note) return entry.note;
  if (id === "payment-full" && snapshot.totalAmount > 0 && snapshot.outstandingAmount === 0 && snapshot.amountPaid >= snapshot.totalAmount) return "YES";
  if (id === "bar-tab-arranged" && snapshot.barTabAmount > 0) return "YES";
  if (["bar-tab-arranged", "bar-limit-specified"].includes(id) && operations.barServicePlan === "no-bar-tab") return "N/A";
  if (id === "bar-limit-specified" && operations.operationalBarLimit !== null) return "YES";
  if (entry.status === "complete") return id === "follow-up" ? "DONE" : "YES";
  if (entry.status === "not-applicable") return "N/A";
  return "";
}

function checklistQuestion(
  canvas: ZingaraDocumentCanvas,
  number: string,
  heading: string,
  question: string,
  answer: string,
  y: number,
) {
  canvas.text(`${number} ${heading}`.trim(), 83, y, { bold: true, size: 8.5 });
  const questionLines = wrapOperationalText(`o  ${question}`, 390, 8.1);
  canvas.textLines(questionLines, 100, y - 13, { leading: 10, size: 8.1 });
  if (answer) {
    const answerY = y - 13 - (questionLines.length - 1) * 10;
    const width = Math.min(73, measureZingaraDocumentText(answer, 8.1, true) + 7);
    canvas.rect(437, answerY - 2, width, 11.5, YELLOW);
    canvas.text(answer, 440, answerY, { bold: true, color: RED, size: 8.1 });
  } else {
    canvas.line(437, y - 15, 510, y - 15, 0.35, LIGHT_GREY);
  }
}

function createChecklist(context: CorporateOperationsPdfContext) {
  const { operations, snapshot } = context;
  const canvas = new ZingaraDocumentCanvas(A4_WIDTH, A4_HEIGHT);
  canvas.text(`CORPORATE BOOKING NAME: ${clean(snapshot.organiserName) || clean(snapshot.companyName)}`, 72, 780, { bold: true, size: 9.3 });
  underline(canvas, "CORPORATE FUNCTION CHECKLIST (MONDAY REVIEW)", 72, 758, 9.3, "left");
  underline(canvas, "Procedure:", 72, 735, 8.5, "left");
  canvas.textLines([
    "Aswin and Vanessa to be copied on all emails requiring information for the function.",
    "Every Monday, review all Corporate bookings scheduled for the upcoming week and confirm the",
    "following for each booking:",
    "Daily, review bookings for the evening to identify changes since the Monday check.",
    "Send the completed list daily with the Function Brief.",
  ], 72, 719, { leading: 12, size: 8.1 });

  const questions = [
    ["1.", "Payment Status", "Has full payment been received?", "payment-full"],
    ["2.", "Bar Tab", "Has a bar tab been arranged and paid for?", "bar-tab-arranged"],
    ["3.", "Bar Limit", "Has a bar spending limit been specified by the client?", "bar-limit-specified"],
    ["", "Dietary Requirements (Religious)", "Does the booking include strict Halaal or Kosher requirements?", "religious-dietary"],
    ["4.", "Dietary Requirements (General)", "Have all other dietary requirements been provided and noted?", "general-dietary"],
    ["5.", "Accessibility Requirements", "Are there disability or wheelchair-access requirements?", "accessibility"],
  ] as const;
  questions.forEach(([number, heading, question, id], index) => {
    checklistQuestion(canvas, number, heading, question, checklistAnswer(operations, snapshot, id), 638 - index * 50);
  });

  underline(canvas, "Action Required:", 72, 331, 8.5, "left");
  const actions = [
    ["Follow up on anything outstanding immediately.", "follow-up"],
    ["Ensure all relevant departments (kitchen, floor, bar, and operations) are informed.", "departments-informed"],
    ["Confirm all information is accurately reflected in the final function sheet.", "function-sheet-accurate"],
  ] as const;
  actions.forEach(([label, id], index) => {
    const y = 313 - index * 23;
    canvas.text(`- ${label}`, 82, y, { size: 8.1 });
    const answer = checklistAnswer(operations, snapshot, id);
    if (answer) canvas.text(answer, 508, y, { align: "right", bold: true, color: RED, size: 8.1 });
  });

  underline(canvas, "Objective:", 72, 235, 8.5, "left");
  canvas.textLines([
    "To ensure that every Corporate function is fully paid, properly briefed and operationally ready",
    "before the date of the event.",
  ], 72, 219, { leading: 11, size: 8.1 });
  const left = 72;
  const right = 310;
  canvas.text("Employee Name", left, 166, { bold: true, size: 8.2 });
  canvas.text("Manager Name", right, 166, { bold: true, size: 8.2 });
  canvas.line(left, 143, 275, 143, 0.7);
  canvas.line(right, 143, 523, 143, 0.7);
  if (clean(operations.employeeName)) canvas.text(clean(operations.employeeName), left + 5, 147, { size: 8.2 });
  if (clean(operations.managerName)) canvas.text(clean(operations.managerName), right + 5, 147, { size: 8.2 });
  canvas.text("Employee Signature", left, 119, { bold: true, size: 8.2 });
  canvas.text("Manager Signature", right, 119, { bold: true, size: 8.2 });
  canvas.line(left, 94, 275, 94, 0.7);
  canvas.line(right, 94, 523, 94, 0.7);
  footerReference(canvas, snapshot);
  return buildZingaraDocumentPdf([page(canvas)]);
}

export function buildCorporateOperationalPdf(document: CorporateOperationsDocument, context: CorporateOperationsPdfContext) {
  if (document === "bar-brief") return createBarBrief(context);
  if (document === "checklist") return createChecklist(context);
  return createFunctionBrief(context);
}
