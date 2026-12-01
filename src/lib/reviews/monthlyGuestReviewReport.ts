import { calculateReviewAnalytics, type ReviewAnalyticsReview } from "@/lib/reviews/reviewAnalytics";
import { getJohannesburgDateKey, type AnalyticsVenue } from "@/lib/managementAnalytics";
import { createZingaraTextPdf } from "@/lib/exports/zingaraTextPdf";
import { reviewCategories, reviewStarLabel, selectedReviewScore, type ReviewRatingFilters } from "./reviewRatingFilters";

export type MonthlyReviewRow = Pick<ReviewAnalyticsReview, "id" | "bookingId" | "showId" | "venue" | "rating" | "ambienceRating" | "foodRating" | "serviceRating" | "valueRating" | "reviewText" | "submittedAt" | "moderationStatus"> & {
  invitationId: string;
  bookingReference: string | null;
};
export type ReviewReportVenue = "all" | AnalyticsVenue;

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
    if (getJohannesburgDateKey(row.submittedAt).slice(0, 7) !== input.month || new Date(row.submittedAt).getTime() > new Date(input.asOf).getTime() || (input.venue !== "all" && row.venue !== input.venue)) return false;
    if (/^(qa|test|demo)[-_]/i.test(row.bookingReference ?? "")) { excludedTests++; return false; }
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

export function buildMonthlyGuestReviewReport(input: { rows: MonthlyReviewRow[]; month: string; venue: ReviewReportVenue; asOf: string } & ReviewRatingFilters) {
  const month = reviewReportMonth(input.month);
  const { rows, excludedTests, excludedDuplicates } = selectMonthlyReviewRows(input);
  const categoryKeys = ["ambienceRating", "foodRating", "serviceRating", "valueRating"] as const;
  const reviews: ReviewAnalyticsReview[] = rows.map((r) => ({ ...r, rating: selectedReviewScore(r,input.category)!,
    ...Object.fromEntries(categoryKeys.map((key) => [key, typeof r[key] === "number" && Number.isFinite(r[key]) && r[key]! >= 1 && r[key]! <= 5 ? r[key] : null])),
    contactRequested: false, displayName: "Guest", featured: false, invitationType: "automated_verified", publicationConsent: false, unpublishedAt: null, verifiedGuest: false }));
  const analytics = calculateReviewAnalytics({ asOf: input.asOf, filters: { performanceFrom: "", performanceTo: "", performanceId: "", submittedFrom: "", submittedTo: "", venue: input.venue }, reviews,
    shows: [...new Map(rows.map((r) => [r.showId, { id: r.showId, date: "", time: "", name: "", venue: r.venue }])).values()],
    evidence: { attended: [], invitations: [], sent: [] }, workflow: { activatedAt: null, enabled: false, timingOffsetDays: 1 } });
  const summaries = themes.map((theme) => ({ label: theme.label, kind: theme.kind, count: rows.filter((r) => r.reviewText.split(/[.!?;\n]+/).some((clause) => theme.pattern.test(clause) && (theme.kind !== "positive" || !/\b(?:not|never|no|wasn't|weren't|isn't|didn't|terrible|poor|disappointing)\b/i.test(clause)))).length })).filter((t) => t.count >= 2).sort((a,b) => b.count-a.count);
  return { month: input.month, monthLabel: month.label, venue: input.venue, asOf: input.asOf, category: input.category ?? "overall", stars: input.stars ?? [],
    total: analytics.kpis.reviewsReceived, average: analytics.kpis.guestRating, distribution: analytics.ratingDistribution,
    categories: categoryKeys.map((key) => ({ label: ({ambienceRating:"Ambiance",foodRating:"Food",serviceRating:"Service",valueRating:"Value"})[key], average: analytics.kpis.categoryRatings[({ambienceRating:"ambience",foodRating:"food",serviceRating:"service",valueRating:"value"} as const)[key]], count: reviews.filter((r) => r[key] !== null).length })),
    byVenue: analytics.venueComparison.map((v) => ({ venue: v.venue, total: v.reviewsReceived, average: v.guestRating })),
    positives: summaries.filter((t) => t.kind === "positive").slice(0,4), complaints: summaries.filter((t) => t.kind === "complaint").slice(0,4),
    excludedTests, excludedDuplicates };
}
export type MonthlyGuestReviewReport = ReturnType<typeof buildMonthlyGuestReviewReport>;
export const reviewVenueLabel = (venue: ReviewReportVenue) => venue === "all" ? "All locations" : venue === "cape-town" ? "Cape Town" : "Johannesburg";
export const reviewScoreLabel = (score: number | null) => score === null ? "Not rated" : `${score.toFixed(2)} / 5`;

export function createMonthlyGuestReviewPdf(report: MonthlyGuestReviewReport) {
  const asOf = new Intl.DateTimeFormat("en-ZA", { timeZone: "Africa/Johannesburg", day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23" }).format(new Date(report.asOf));
  return createZingaraTextPdf({ title: "Guest Reviews Report", subtitle: `${report.monthLabel} | ${reviewVenueLabel(report.venue)} | As of ${asOf} SAST`,
    footer: "Zingara | Internal guest feedback report | All publication states included",
    sections: [
      { title:"Overview",rows:[{label:"Rating filters",value:`${reviewCategories[report.category]} | ${report.stars.length === 1 ? reviewStarLabel(report.stars[0]) : report.stars.length ? report.stars.join(", ")+" stars" : "All ratings"}`},{label:"Reviews received",value:String(report.total)},{label:`${reviewCategories[report.category]} average`,value:reviewScoreLabel(report.average)}] },
      { title:"Star ratings",rows:report.distribution.map((r)=>({label:reviewStarLabel(r.rating),value:`${r.count} reviews (${(r.percentage*100).toFixed(1)}%)`})) },
      { title:"Category ratings",rows:report.categories.map((r)=>({label:r.label,value:`${reviewScoreLabel(r.average)} (${r.count} submitted scores)`})) },
      ...(report.venue === "all" ? [{title:"Locations",rows:report.byVenue.map((v)=>({label:reviewVenueLabel(v.venue),value:`${v.total} reviews | ${reviewScoreLabel(v.average)}`}))}] : []),
      {title:"Recurring positives",rows:report.positives.length ? report.positives.map((t)=>({value:`${t.label}: ${t.count} reviews`})) : [{value:"No positive theme repeated in at least two reviews."}]},
      {title:"Recurring complaints",rows:report.complaints.length ? report.complaints.map((t)=>({value:`${t.label}: ${t.count} reviews`})) : [{value:"No complaint theme repeated in at least two reviews."}]},
      {title:"Report coverage",rows:[{value:"Based on reviews submitted during the selected month, regardless of publication status. Missing category scores are not counted as zero."},{value:`${report.excludedTests} test records and ${report.excludedDuplicates} duplicate records excluded. Themes count explicit repeated comment phrases, not every mention of a topic. Current-month figures are month to date.`}]} ] });
}
