import { calculateReviewAnalytics, type ReviewAnalyticsReview } from "@/lib/reviews/reviewAnalytics";
import { getJohannesburgDateKey, type AnalyticsVenue } from "@/lib/managementAnalytics";
import { createPdfBytesFromPageContent, escapePdfText, wrapText } from "@/lib/exports/zingaraTextPdf";
import { reviewCategories, reviewStarLabel, selectedReviewScore, reviewReportBasisLabel, type ReviewRatingFilters } from "./reviewRatingFilters";

export type MonthlyReviewRow = Pick<ReviewAnalyticsReview, "id" | "bookingId" | "showId" | "venue" | "rating" | "ambienceRating" | "foodRating" | "serviceRating" | "valueRating" | "reviewText" | "submittedAt" | "moderationStatus"> & {
  invitationId: string;
  bookingReference: string | null;
  performanceDate?: string;
  invitationType?: ReviewAnalyticsReview["invitationType"];
};
export type ReviewReportVenue = "all" | AnalyticsVenue;
export type MonthlyReviewInvitation = { bookingId: string; showId: string; venue: AnalyticsVenue; bookingReference: string | null };
export const isTestReviewBooking = (reference: string | null) => /^(qa|test|demo)[-_]/i.test(reference ?? "");

export function reviewReportMonth(month: string) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Choose a valid month.");
  const [year, number] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10);
  return { from: `${month}-01T00:00:00+02:00`, to: `${next}T00:00:00+02:00`,
    label: new Intl.DateTimeFormat("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`)) };
}

// Only explicit praise/complaint phrases count, once per review per theme.
// Topic mentions and star ratings alone never imply positive or negative sentiment.
const themes = [
  { label: "Entertainment and performances praised", kind: "positive", pattern: /(?:show|entertainment|performances?|acts?|artists?|singers?|dancers?).{0,55}\b(?:amazing|excellent|outstanding|fantastic|spectacular|brilliant|incredible|superb|wonderful)|\b(?:amazing|excellent|outstanding|fantastic|spectacular|brilliant|incredible|superb|wonderful).{0,55}\b(?:show|entertainment|performances?|acts?|artists?|singers?|dancers?)/i },
  { label: "Food praised", kind: "positive", pattern: /\b(?:delicious|tasty|scrumptious)\b|(?:food|meal|dinner|menu).{0,40}\b(?:excellent|amazing|fantastic|wonderful)|\b(?:excellent|amazing|fantastic|wonderful).{0,40}\b(?:food|meal|dinner|menu)/i },
  { label: "Staff and service praised", kind: "positive", pattern: /(?:staff|service|waiter|waitress|server|team).{0,40}\b(?:excellent|amazing|friendly|attentive|helpful|wonderful)|\b(?:excellent|amazing|friendly|attentive|helpful|wonderful).{0,40}\b(?:staff|service|waiter|waitress|server|team)/i },
  { label: "Atmosphere and venue praised", kind: "positive", pattern: /(?:atmosphere|ambien[ct]e|venue|decor).{0,40}\b(?:beautiful|amazing|wonderful|lovely|excellent)|\b(?:beautiful|amazing|wonderful|lovely|excellent).{0,40}\b(?:atmosphere|ambien[ct]e|venue|decor)/i },
  { label: "Food quality or menu complaints", kind: "complaint", pattern: /(?:food|meal|menu|fish|salmon|steak|dessert|chicken).{0,65}\b(?:cold|dry|raw|poor|terrible|tasteless|disappointing|not cooked|not to my liking)|\b(?:cold|dry|raw|poor|terrible|tasteless).{0,40}\b(?:food|meal|fish|salmon|steak|dessert|chicken)/i },
  { label: "Slow or inattentive service", kind: "complaint", pattern: /(?:service|waiter|waitress|server|drinks|food).{0,55}\b(?:slow|slower|waited|waiting|missing in action|never arrived|did not arrive)|\b(?:slow|slower|waited|waiting).{0,45}\b(?:service|waiter|waitress|drinks|food)/i },
  { label: "Seating or viewing complaints", kind: "complaint", pattern: /(?:seats?|seating|view).{0,60}\b(?:poor|worst|blocked|obstructed|uncomfortable|disappointing|could not see|couldn't see)|\b(?:poor|worst|blocked|obstructed|uncomfortable).{0,40}\b(?:seats?|seating|view)|\b(?:could not|couldn't|cannot|can't) see\b/i },
  { label: "Value-for-money concerns", kind: "complaint", pattern: /not.{0,25}(?:value for money|worth)|(?:expensive|overpriced)|(?:value for money).{0,30}(?:poor|bad)/i },
] as const;

export function selectMonthlyReviewRows(input: { rows: MonthlyReviewRow[]; month: string; venue: ReviewReportVenue; asOf: string } & ReviewRatingFilters) {
  reviewReportMonth(input.month);
  const ids = new Set<string>(), invitations = new Set<string>(), replays = new Set<string>();
  let excludedTests = 0, excludedDuplicates = 0;
  const rows = [...input.rows].sort((a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.id.localeCompare(b.id)).filter((row) => {
    const date = input.basis === "submission" ? getJohannesburgDateKey(row.submittedAt) : row.performanceDate ?? "";
    if (date.slice(0, 7) !== input.month || new Date(row.submittedAt).getTime() > new Date(input.asOf).getTime() || (input.venue !== "all" && row.venue !== input.venue)) return false;
    if (isTestReviewBooking(row.bookingReference)) { excludedTests++; return false; }
    const replay = JSON.stringify([row.bookingId || row.invitationId, new Date(row.submittedAt).toISOString(), row.rating, row.ambienceRating, row.foodRating, row.serviceRating, row.valueRating, row.reviewText.trim()]);
    if (ids.has(row.id) || (row.invitationId && invitations.has(row.invitationId)) || replays.has(replay)) { excludedDuplicates++; return false; }
    ids.add(row.id); if (row.invitationId) invitations.add(row.invitationId); replays.add(replay);
    return true;
  });
  return { rows: rows.filter(row=>{
    const score = selectedReviewScore(row,input.category);
    return score !== null && (!input.stars?.length || input.stars.includes(score));
  }), excludedTests, excludedDuplicates };
}

export function buildMonthlyGuestReviewReport(input: { rows: MonthlyReviewRow[]; month: string; venue: ReviewReportVenue; asOf: string; sentInvitations?: MonthlyReviewInvitation[] } & ReviewRatingFilters) {
  const month = reviewReportMonth(input.month);
  const { rows, excludedTests, excludedDuplicates } = selectMonthlyReviewRows(input);
  const categoryKeys = ["ambienceRating", "foodRating", "serviceRating", "valueRating"] as const;
  const reviews: ReviewAnalyticsReview[] = rows.map((r) => ({ ...r, rating: selectedReviewScore(r,input.category)!,
    ...Object.fromEntries(categoryKeys.map((key) => [key, typeof r[key] === "number" && Number.isFinite(r[key]) && r[key]! >= 1 && r[key]! <= 5 ? r[key] : null])),
    contactRequested: false, displayName: "Guest", featured: false, invitationType: r.invitationType ?? "unknown", publicationConsent: false, unpublishedAt: null, verifiedGuest: false }));
  const sent = (input.sentInvitations ?? []).filter(r => !isTestReviewBooking(r.bookingReference) && (input.venue === "all" || r.venue === input.venue));
  const analytics = calculateReviewAnalytics({ asOf: input.asOf, filters: { performanceFrom: "", performanceTo: "", performanceId: "", submittedFrom: "", submittedTo: "", venue: input.venue }, reviews,
    shows: [...new Map([...rows, ...sent].map((r) => [r.showId, { id: r.showId, date: "", time: "", name: "", venue: r.venue }])).values()],
    evidence: { attended: [], invitations: [], sent }, workflow: { activatedAt: null, enabled: false, timingOffsetDays: 1 } });
  const summaries = themes.map((theme) => ({ label: theme.label, kind: theme.kind, count: rows.filter((r) => r.reviewText.split(/[.!?;\n]+/).some((clause) => theme.pattern.test(clause) && (theme.kind !== "positive" || !/\b(?:not|never|no|wasn't|weren't|isn't|didn't|terrible|poor|disappointing)\b/i.test(clause)))).length })).filter((t) => t.count >= 2).sort((a,b) => b.count-a.count);
  return { month: input.month, monthLabel: month.label, venue: input.venue, asOf: input.asOf, basis: input.basis ?? "performance", category: input.category ?? "overall", stars: input.stars ?? [],
    responseRate: analytics.kpis.responseRate, matchedResponses: analytics.kpis.matchedAutomatedResponses, invitedBookings: analytics.funnel.mailerAccepted,
    total: analytics.kpis.reviewsReceived, average: analytics.kpis.guestRating, distribution: analytics.ratingDistribution,
    categories: categoryKeys.map((key) => ({ label: ({ambienceRating:"Ambiance",foodRating:"Food",serviceRating:"Service",valueRating:"Value"})[key], average: analytics.kpis.categoryRatings[({ambienceRating:"ambience",foodRating:"food",serviceRating:"service",valueRating:"value"} as const)[key]], count: reviews.filter((r) => r[key] !== null).length })),
    byVenue: analytics.venueComparison.map((v) => ({ venue: v.venue, total: v.reviewsReceived, average: v.guestRating, responseRate: v.responseRate })),
    positives: summaries.filter((t) => t.kind === "positive").slice(0,4), complaints: summaries.filter((t) => t.kind === "complaint").slice(0,4),
    excludedTests, excludedDuplicates };
}
export type MonthlyGuestReviewReport = ReturnType<typeof buildMonthlyGuestReviewReport>;
export const reviewVenueLabel = (venue: ReviewReportVenue) => venue === "all" ? "All locations" : venue === "cape-town" ? "Cape Town" : "Johannesburg";
export const reviewScoreLabel = (score: number | null) => score === null ? "Not rated" : `${score.toFixed(2)} / 5`;

export function createMonthlyGuestReviewPdf(report: MonthlyGuestReviewReport) {
  const asOf = new Intl.DateTimeFormat("en-ZA", { timeZone: "Africa/Johannesburg", day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23" }).format(new Date(report.asOf));
  const gold = "0.62 0.48 0.17", ink = "0.12 0.13 0.14", muted = "0.40 0.42 0.44";
  let content = "1 1 1 rg 0 0 595 842 re f\n";
  const text = (value: string, x: number, y: number, size = 9, bold = false, color = ink) => {
    content += `${color} rg BT /${bold ? "F2" : "F1"} ${size} Tf ${x} ${y} Td (${escapePdfText(value)}) Tj ET\n`;
  };
  const rect = (x: number, y: number, w: number, h: number, color: string) => { content += `${color} rg ${x} ${y} ${w} ${h} re f\n`; };
  const rule = (y: number) => rect(36, y, 523, 0.6, "0.87 0.87 0.85");
  const rate = (n: number | null) => n === null ? "Not available" : `${(n * 100).toFixed(1)}%`;
  const paragraph = (value: string, x: number, y: number, width: number, size = 8.5, color = muted) => {
    for (const line of wrapText(value, width)) { text(line, x, y, size, false, color); y -= size + 3; }
    return y;
  };
  text("ZINGARA  /  GUEST EXPERIENCE", 36, 798, 9, true, gold);
  text("Guest Reviews Report", 36, 767, 24, true);
  text(`${report.monthLabel}  |  ${reviewVenueLabel(report.venue)}`, 36, 746, 11);
  text(`Report by: ${reviewReportBasisLabel(report.basis)}`, 36, 728, 9, true, gold);
  text(`As of ${asOf} SAST`, 350, 728, 8, false, muted);
  const ratings = `${reviewCategories[report.category]} | ${report.stars.length === 1 ? reviewStarLabel(report.stars[0]) : report.stars.length ? report.stars.join(", ") + " stars" : "All ratings"}`;
  text(ratings, 36, 710, 9, false, muted);
  rect(36, 695, 523, 2, gold);
  const metrics = [
    ["REVIEWS RECEIVED", String(report.total)],
    [`${reviewCategories[report.category].toUpperCase()} AVERAGE`, reviewScoreLabel(report.average)],
    ["RESPONSE RATE", rate(report.responseRate)],
    ["INVITED BOOKINGS", String(report.invitedBookings)],
  ];
  metrics.forEach(([label, value], i) => {
    const x = 36 + i * 134;
    text(label, x, 672, 7.5, true, muted);
    text(value, x, 646, value.length > 12 ? 15 : 22, true, i === 2 ? gold : ink);
  });
  text(`${report.matchedResponses} matching responses / ${report.invitedBookings} unique invited bookings`, 36, 625, 8, false, muted);
  rule(613);
  text("STAR RATINGS", 36, 590, 10, true);
  text("CATEGORY RATINGS", 376, 590, 10, true);
  report.distribution.forEach((r, i) => {
    const y = 565 - i * 25;
    text(reviewStarLabel(r.rating), 36, y, 9);
    rect(88, y - 1, 174, 7, "0.93 0.93 0.92");
    if (r.percentage > 0) rect(88, y - 1, 174 * r.percentage, 7, gold);
    text(`${r.count}  (${(r.percentage * 100).toFixed(1)}%)`, 274, y, 8.5);
  });
  report.categories.forEach((r, i) => {
    const y = 565 - i * 29;
    text(r.label, 376, y, 9);
    text(reviewScoreLabel(r.average), 479, y, 9, true);
    text(`${r.count} submitted scores`, 376, y - 12, 7.5, false, muted);
  });
  rule(447);
  text("LOCATION COMPARISON", 36, 426, 10, true);
  ["Location", "Reviews", "Average", "Response rate"].forEach((label, i) => text(label, [36, 260, 350, 468][i], 406, 8, true, muted));
  report.byVenue.forEach((r, i) => {
    const y = 385 - i * 23;
    text(reviewVenueLabel(r.venue), 36, y);
    text(String(r.total), 260, y);
    text(reviewScoreLabel(r.average), 350, y);
    text(rate(r.responseRate), 468, y);
  });
  const feedbackTop = 385 - report.byVenue.length * 23 - 21;
  rule(feedbackTop + 10);
  let feedbackBottom = feedbackTop;
  for (const [x, title, items] of [[36, "RECURRING POSITIVES", report.positives], [310, "RECURRING COMPLAINTS", report.complaints]] as const) {
    text(title, x, feedbackTop - 10, 10, true, gold);
    let y = feedbackTop - 31;
    if (!items.length) y = paragraph("No theme repeated in at least two reviews.", x, y, 44);
    for (const item of items) {
      y = paragraph(`${item.label} (${item.count})`, x, y, 43, 9, ink) - 8;
    }
    feedbackBottom = Math.min(feedbackBottom, y);
  }
  const footerTop = Math.min(feedbackBottom - 16, 190);
  rule(footerTop + 8);
  text("COVERAGE & METHODOLOGY", 36, footerTop - 6, 8, true, gold);
  const basisNote = report.basis === "performance"
    ? "Reviews and unique invited bookings relate to performances in the selected month. Later invitations and responses are included up to the as-of time."
    : "Reviews are selected by submission month in SAST. Response rate matches those responses to invitations sent in the same month.";
  paragraph(`${basisNote} Response rate uses automated responses matched to recorded sent invitations, not attendance or inbox delivery. Rating filters affect responses, not the invitation denominator. All publication states included; missing category scores excluded. ${report.excludedTests} test records and ${report.excludedDuplicates} duplicate reviews excluded. Themes require repeated explicit guest comments.`, 36, footerTop - 22, 112, 8);
  text("Zingara | Internal management report", 36, 28, 7, false, muted);
  text("1 / 1", 535, 28, 7, false, muted);
  return createPdfBytesFromPageContent({ height: 842, width: 595, pages: [content] });
}
