import type { SupabaseClient } from "@supabase/supabase-js";
import { getJohannesburgDateKey, type AnalyticsVenue } from "@/lib/managementAnalytics";
import {
  calculateReviewAnalytics,
  feedbackRow,
  hasPersistedReviewAttendance,
  type ReviewAnalyticsFilters,
  type ReviewAnalyticsReport,
  type ReviewAnalyticsReview,
  type ReviewAnalyticsShow,
} from "@/lib/reviews/reviewAnalytics";
import { getReviewEligibilityReason } from "@/lib/reviews/reviews";
import { normalizeStaffVenueScope } from "@/lib/staffLocations";
import { loadWorkflowConfigurations } from "@/lib/workflows/automatedWorkflows";
import { normalizeShowLocation } from "@/lib/zingaraDemo";
import { buildMonthlyGuestReviewReport, selectMonthlyReviewRows, reviewReportMonth, isTestReviewBooking, type MonthlyReviewRow, type MonthlyReviewInvitation, type ReviewReportVenue } from "@/lib/reviews/monthlyGuestReviewReport";
import { selectedReviewScore, type ReviewRatingFilters } from "@/lib/reviews/reviewRatingFilters";

const pageSize = 1000;
const filterBatchSize = 100;

export function chunkReviewAnalyticsIds(
  ids: string[],
  size = filterBatchSize,
) {
  const batches: string[][] = [];
  for (let offset = 0; offset < ids.length; offset += size) {
    batches.push(ids.slice(offset, offset + size));
  }
  return batches;
}

async function loadAllRows<Row>(
  loadPage: (from: number, to: number) => PromiseLike<{
    data: unknown[] | null;
    error: { message?: string } | null;
  }>,
) {
  const rows: Row[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await loadPage(from, from + pageSize - 1);
    if (error) throw error;
    const page = (data ?? []) as Row[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

type MonthlyDatabaseReview = ReviewRow & {
  review_text: string;
  booking: { booking_reference: string } | { booking_reference: string }[] | null;
  invitation: { invitation_type: ReviewAnalyticsReview["invitationType"] } | { invitation_type: ReviewAnalyticsReview["invitationType"] }[] | null;
  show: ReviewAnalyticsShow | ReviewAnalyticsShow[] | null;
};
const relation = <T,>(value: T | T[] | null) => Array.isArray(value) ? value[0] : value;
function monthlyReviewRow(r: MonthlyDatabaseReview): MonthlyReviewRow {
  return {id:r.id,invitationId:r.invitation_id,bookingId:r.booking_id,showId:r.show_id,venue:r.venue,rating:r.rating,ambienceRating:r.ambience_rating,foodRating:r.food_rating,serviceRating:r.service_rating,valueRating:r.value_rating,reviewText:r.review_text,submittedAt:r.submitted_at,moderationStatus:r.moderation_status,bookingReference:relation(r.booking)?.booking_reference??null,performanceDate:relation(r.show)?.date,invitationType:relation(r.invitation)?.invitation_type??"unknown"};
}
async function loadMonthlyReviewRows(client: SupabaseClient, venues: AnalyticsVenue[], month: string, now: Date, filters: ReviewRatingFilters, details = false) {
  const range = reviewReportMonth(month), performance = filters.basis !== "submission";
  return loadAllRows<MonthlyDatabaseReview>((from,to) => {
    let q = client.from("guest_reviews")
      .select(`id,invitation_id,booking_id,show_id,venue,rating,ambience_rating,food_rating,service_rating,value_rating,moderation_status,submitted_at,review_text,${details ? "public_display_name,contact_requested,publication_consent,unpublished_at,featured,verified_guest," : ""}booking:bookings(booking_reference),invitation:review_invitations(invitation_type),show:shows${performance ? "!inner" : ""}(id,date,time,name,venue)`)
      .in("venue",venues).lte("submitted_at",now.toISOString());
    q = performance ? q.gte("show.date",month+"-01").lt("show.date",range.to.slice(0,10)) : q.gte("submitted_at",range.from).lt("submitted_at",range.to);
    return q.order("submitted_at").order("id").range(from,to);
  });
}
async function loadMonthlyReviewInvitations(client: SupabaseClient, venues: AnalyticsVenue[], month: string, now: Date, filters: ReviewRatingFilters): Promise<MonthlyReviewInvitation[]> {
  const range = reviewReportMonth(month);
  const rows = await loadAllRows<{booking_id:string;show_id:string;show:ReviewAnalyticsShow|ReviewAnalyticsShow[]|null;booking:{booking_reference:string}|{booking_reference:string}[]|null}>((from,to) => {
    let q = client.from("communications").select("booking_id,show_id,show:shows!inner(id,date,time,name,venue),booking:bookings(booking_reference)")
      .eq("type","post_show_review").eq("status","sent").in("show.venue",venues).lte("sent_at",now.toISOString());
    q = filters.basis === "submission" ? q.gte("sent_at",range.from).lt("sent_at",range.to) : q.gte("show.date",month+"-01").lt("show.date",range.to.slice(0,10));
    return q.order("id").range(from,to);
  });
  return rows.flatMap(r => {
    const show=relation(r.show), bookingReference=relation(r.booking)?.booking_reference??null;
    return r.booking_id && r.show_id && show && !isTestReviewBooking(bookingReference) ? [{bookingId:r.booking_id,showId:r.show_id,venue:show.venue,bookingReference}] : [];
  });
}

export async function loadMonthlyGuestReviewReport(serviceClient: SupabaseClient, venueScope: string[], month: string, venue: ReviewReportVenue, now = new Date(), filters: ReviewRatingFilters = {}) {
  const venues = [...permittedVenues(venueScope)].filter((v) => venue === "all" || v === venue);
  if (!venues.length) throw new Error("REVIEW_REPORT_VENUE_FORBIDDEN");
  const [rows,sentInvitations]=await Promise.all([loadMonthlyReviewRows(serviceClient,venues,month,now,filters),loadMonthlyReviewInvitations(serviceClient,venues,month,now,filters)]);
  return buildMonthlyGuestReviewReport({...filters,month,venue,asOf:now.toISOString(),rows:rows.map(monthlyReviewRow),sentInvitations});
}

export type ReviewDetailSection = "performances" | "venues" | "invitations" | "feedback";

export async function loadMonthlyReviewDetail(client: SupabaseClient, scope: string[], month: string, venue: ReviewReportVenue, section: ReviewDetailSection, page = 1, now = new Date(), filters: ReviewRatingFilters = {}) {
  const range = reviewReportMonth(month);
  const venues = [...permittedVenues(scope)].filter((v) => venue === "all" || v === venue);
  if (!venues.length) throw new Error("REVIEW_REPORT_VENUE_FORBIDDEN");
  const raw = await loadMonthlyReviewRows(client,venues,month,now,filters,true);
  const mapped = raw.map(monthlyReviewRow);
  const selected = selectMonthlyReviewRows({...filters,rows:mapped,month,venue,asOf:now.toISOString()}).rows;
  const allowed = new Map(selected.map((r)=>[r.id,selectedReviewScore(r,filters.category)!]));
  const reviews:ReviewAnalyticsReview[] = raw.filter(r=>allowed.has(r.id)).map((r)=>({id:r.id,bookingId:r.booking_id,showId:r.show_id,venue:r.venue,rating:r.rating,ambienceRating:r.ambience_rating,foodRating:r.food_rating,serviceRating:r.service_rating,valueRating:r.value_rating,reviewText:r.review_text,submittedAt:r.submitted_at,moderationStatus:r.moderation_status,displayName:r.public_display_name,contactRequested:r.contact_requested,featured:r.featured,publicationConsent:r.publication_consent,unpublishedAt:r.unpublished_at,verifiedGuest:r.verified_guest,invitationType:relation(r.invitation)?.invitation_type??"unknown"}));
  for (const review of reviews) review.rating = allowed.get(review.id)!;
  const showIds=[...new Set(reviews.map(r=>r.showId))];
  const shows=[...new Map(raw.flatMap(r=>{const show=relation(r.show);return allowed.has(r.id)&&show?[[show.id,show] as const]:[];})).values()];
  let sent:Array<{bookingId:string;showId:string}>=[],invitations:typeof sent=[],attended:typeof sent=[];
  let workflow:ReviewAnalyticsReport["workflow"]={activatedAt:null,enabled:false,timingOffsetDays:1};
  if(section==="invitations"||section==="performances"||section==="venues"){
    sent=await loadMonthlyReviewInvitations(client,venues,month,now,filters);
    // Sent invitations without a response still belong in the denominator.
    const extraIds=[...new Set(sent.map(r=>r.showId))].filter(id=>!showIds.includes(id));
    shows.push(...await loadRowsForIds<ReviewAnalyticsShow>(extraIds,(ids,from,to)=>client.from("shows").select("id,date,time,name,venue").in("id",ids).order("id").range(from,to)));
  }
  if(section==="invitations"){
    const [created,configs,tickets]=await Promise.all([
      loadAllRows<{booking_id:string;show_id:string}>((from,to)=>{
        let q=client.from("review_invitations").select("booking_id,show_id,show:shows!inner(venue,date)").eq("invitation_type","automated_verified").in("show.venue",venues).lte("created_at",now.toISOString());
        q=filters.basis==="submission"?q.gte("created_at",range.from).lt("created_at",range.to):q.gte("show.date",month+"-01").lt("show.date",range.to.slice(0,10));
        return q.order("id").range(from,to);
      }),
      loadWorkflowConfigurations(client),
      loadAllRows<{booking_id:string;booking:{id:string;show_id:string;booking_reference:string;archived_at:string|null;booking_status:string;payment_status:string;show:{date:string;time:string}}}>((from,to)=>client.from("tickets")
        .select("booking_id,booking:bookings!inner(id,show_id,booking_reference,archived_at,booking_status,payment_status,show:shows!inner(date,time,venue))").eq("ticket_status","checked_in").in("booking.show.venue",venues).gte("booking.show.date",month+"-01").lt("booking.show.date",range.to.slice(0,10)).order("id").range(from,to)),
    ]);
    invitations=created.map(r=>({bookingId:r.booking_id,showId:r.show_id}));
    const extraIds=[...new Set([...invitations.map(r=>r.showId),...tickets.map(r=>r.booking.show_id)])].filter(id=>!shows.some(s=>s.id===id));
    shows.push(...await loadRowsForIds<ReviewAnalyticsShow>(extraIds,(ids,from,to)=>client.from("shows").select("id,date,time,name,venue").in("id",ids).order("id").range(from,to)));
    attended=tickets.flatMap(({booking:b})=>getReviewEligibilityReason({archivedAt:b.archived_at,bookingReference:b.booking_reference,bookingStatus:b.booking_status,paymentStatus:b.payment_status,showDate:b.show.date,showTime:b.show.time},now)?[]:[{bookingId:b.id,showId:b.show_id}]);
    const config=configs.find(c=>c.workflowKey==="post_show_review");workflow={activatedAt:config?.activatedAt??null,enabled:config?.enabled??false,timingOffsetDays:config?.timingOffsetDays??1};
  }
  const report=calculateReviewAnalytics({asOf:now.toISOString(),filters:{venue,performanceId:"",performanceFrom:"",performanceTo:"",submittedFrom:"",submittedTo:""},reviews,shows,evidence:{attended,invitations,sent},workflow});
  if(section==="performances"){
    const pages=Math.max(1,Math.ceil(report.performance.length/10)),current=Math.min(page,pages);
    return{section,rows:report.performance.slice((current-1)*10,current*10),page:current,pages,total:report.performance.length,trend:report.trend,trendGrain:report.trendGrain};
  }
  if(section==="venues")return{section,rows:report.venueComparison,publicDistribution:report.publicDistribution};
  if(section==="feedback"){
    const ordered=[...reviews].sort((a,b)=>b.submittedAt.localeCompare(a.submittedAt)||a.id.localeCompare(b.id));
    const pages=Math.max(1,Math.ceil(ordered.length/10)),current=Math.min(page,pages),showMap=new Map(shows.map(s=>[s.id,s]));
    return{section,recent:ordered.slice((current-1)*10,current*10).map(r=>feedbackRow(r,showMap,true)),low:report.lowRatings,moderation:report.moderation,page:current,pages,total:ordered.length,category:filters.category??"overall"};
  }
  return{section,kpis:report.kpis,funnel:report.funnel,workflow:report.workflow};
}
export type MonthlyReviewDetail = Awaited<ReturnType<typeof loadMonthlyReviewDetail>>;

async function loadRowsForIds<Row>(
  ids: string[],
  loadPage: (
    ids: string[],
    from: number,
    to: number,
  ) => PromiseLike<{
    data: unknown[] | null;
    error: { message?: string } | null;
  }>,
) {
  const rows: Row[] = [];
  for (const batch of chunkReviewAnalyticsIds(ids)) {
    rows.push(
      ...(await loadAllRows<Row>((from, to) =>
        loadPage(batch, from, to),
      )),
    );
  }
  return rows;
}

type ShowRow = {
  date: string;
  id: string;
  name: string;
  time: string;
  venue: string;
};

type ReviewRow = {
  ambience_rating: number | null;
  booking_id: string;
  contact_requested: boolean;
  featured: boolean;
  food_rating: number | null;
  id: string;
  invitation_id: string;
  moderation_status: "needs_review" | "not_published" | "published";
  public_display_name: string;
  publication_consent: boolean;
  rating: number;
  service_rating: number | null;
  show_id: string;
  submitted_at: string;
  unpublished_at: string | null;
  venue: AnalyticsVenue;
  verified_guest: boolean;
  value_rating: number | null;
};

type BookingRow = {
  archived_at: string | null;
  booking_reference: string;
  booking_status: string;
  id: string;
  payment_status: string;
  show_id: string;
};

type TicketRow = {
  booking_id: string;
  ticket_status: string;
};

function permittedVenues(scope: string[]) {
  const normalized = normalizeStaffVenueScope(scope ?? []);
  if (normalized.includes("all")) {
    return new Set<AnalyticsVenue>(["cape-town", "johannesburg"]);
  }
  return new Set(
    normalized.filter(
      (venue): venue is AnalyticsVenue =>
        venue === "cape-town" || venue === "johannesburg",
    ),
  );
}

function inRange(value: string, from: string, to: string) {
  return (!from || value >= from) && (!to || value <= to);
}

export async function loadReviewAnalyticsReport(
  serviceClient: SupabaseClient,
  venueScope: string[],
  filters: ReviewAnalyticsFilters,
  now = new Date(),
): Promise<ReviewAnalyticsReport> {
  const venues = permittedVenues(venueScope);
  const [showRows, workflows] = await Promise.all([
    loadAllRows<ShowRow>((from, to) =>
      serviceClient
        .from("shows")
        .select("id,name,date,time,venue")
        .order("id")
        .range(from, to),
    ),
    loadWorkflowConfigurations(serviceClient),
  ]);
  const shows = showRows
    .map((show): ReviewAnalyticsShow | null => {
      const venue = normalizeShowLocation(show.venue);
      if (!venue || !venues.has(venue)) return null;
      return { ...show, venue };
    })
    .filter((show): show is ReviewAnalyticsShow => Boolean(show))
    .filter((show) => filters.venue === "all" || show.venue === filters.venue)
    .filter((show) => !filters.performanceId || show.id === filters.performanceId)
    .filter((show) => inRange(show.date, filters.performanceFrom, filters.performanceTo));
  const showIds = shows.map((show) => show.id);
  const showMap = new Map(shows.map((show) => [show.id, show]));
  const reviewWorkflow = workflows.find(
    (workflow) => workflow.workflowKey === "post_show_review",
  );

  if (showIds.length === 0) {
    return calculateReviewAnalytics({
      asOf: now.toISOString(),
      evidence: { attended: [], invitations: [], sent: [] },
      filters,
      reviews: [],
      shows: [],
      workflow: {
        activatedAt: reviewWorkflow?.activatedAt ?? null,
        enabled: reviewWorkflow?.enabled ?? false,
        timingOffsetDays: reviewWorkflow?.timingOffsetDays ?? 1,
      },
    });
  }

  const [
    reviewRows,
    invitationRows,
    communicationRows,
    bookingRows,
  ] = await Promise.all([
    loadRowsForIds<ReviewRow>(showIds, (ids, from, to) =>
      serviceClient
        .from("guest_reviews")
        .select(
          "id,invitation_id,booking_id,show_id,venue,public_display_name,rating,food_rating,value_rating,service_rating,ambience_rating,contact_requested,publication_consent,moderation_status,submitted_at,unpublished_at,featured,verified_guest",
        )
        .in("show_id", ids)
        .order("submitted_at", { ascending: false })
        .range(from, to),
    ),
    loadRowsForIds<{ booking_id: string; created_at: string; id: string; invitation_type: "automated_verified" | "manual_email" | "manual_link"; show_id: string }>(
      showIds,
      (ids, from, to) =>
        serviceClient
          .from("review_invitations")
          .select("id,booking_id,show_id,created_at,invitation_type")
          .in("show_id", ids)
          .order("created_at")
          .range(from, to),
    ),
    loadRowsForIds<{
      booking_id: string | null;
      created_at: string;
      sent_at: string | null;
      show_id: string | null;
    }>(showIds, (ids, from, to) =>
      serviceClient
        .from("communications")
        .select("booking_id,show_id,sent_at,created_at")
        .eq("type", "post_show_review")
        .eq("status", "sent")
        .in("show_id", ids)
        .order("created_at")
        .range(from, to),
    ),
    loadRowsForIds<BookingRow>(showIds, (ids, from, to) =>
      serviceClient
        .from("bookings")
        .select(
          "id,show_id,booking_reference,booking_status,payment_status,archived_at",
        )
        .in("show_id", ids)
        .order("id")
        .range(from, to),
    ),
  ]);

  const bookingIds = bookingRows.map((booking) => booking.id);
  const submittedReviewRows = reviewRows
    .filter((review) =>
      inRange(
        getJohannesburgDateKey(review.submitted_at),
        filters.submittedFrom,
        filters.submittedTo,
      ),
    )
    .sort((left, right) => right.submitted_at.localeCompare(left.submitted_at));
  const previewIds = [
    ...new Set([
      ...submittedReviewRows.slice(0, 8).map((review) => review.id),
      ...submittedReviewRows
        .filter((review) => review.rating <= 2)
        .slice(0, 8)
        .map((review) => review.id),
    ]),
  ];
  const [ticketRows, reviewTextRows] = await Promise.all([
    bookingIds.length
      ? loadRowsForIds<TicketRow>(bookingIds, (ids, from, to) =>
          serviceClient
            .from("tickets")
            .select("booking_id,ticket_status")
            .in("booking_id", ids)
            .eq("ticket_status", "checked_in")
            .order("booking_id")
            .range(from, to),
        )
      : Promise.resolve([]),
    previewIds.length
      ? serviceClient
          .from("guest_reviews")
          .select("id,review_text")
          .in("id", previewIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (reviewTextRows.error) throw reviewTextRows.error;
  const reviewText = new Map(
    (reviewTextRows.data ?? []).map((row) => [
      row.id as string,
      row.review_text as string,
    ]),
  );
  const invitationTypes = new Map(
    invitationRows.map((invitation) => [invitation.id, invitation.invitation_type]),
  );
  const reviews: ReviewAnalyticsReview[] = reviewRows.map((review) => ({
    ambienceRating: review.ambience_rating,
    bookingId: review.booking_id,
    contactRequested: review.contact_requested,
    displayName: review.public_display_name,
    featured: review.featured,
    foodRating: review.food_rating,
    id: review.id,
    invitationType: invitationTypes.get(review.invitation_id) ?? "unknown",
    moderationStatus: review.moderation_status,
    publicationConsent: review.publication_consent,
    rating: review.rating,
    reviewText: reviewText.get(review.id) ?? "",
    serviceRating: review.service_rating,
    showId: review.show_id,
    submittedAt: review.submitted_at,
    unpublishedAt: review.unpublished_at,
    venue: review.venue,
    verifiedGuest: review.verified_guest,
    valueRating: review.value_rating,
  }));
  const submittedRange = (timestamp: string) =>
    inRange(
      getJohannesburgDateKey(timestamp),
      filters.submittedFrom,
      filters.submittedTo,
    );
  const attended = bookingRows.flatMap((booking) => {
    const show = showMap.get(booking.show_id);
    if (!show || !hasPersistedReviewAttendance(booking.id, ticketRows)) return [];
    const reason = getReviewEligibilityReason(
      {
        archivedAt: booking.archived_at,
        bookingReference: booking.booking_reference,
        bookingStatus: booking.booking_status,
        paymentStatus: booking.payment_status,
        showDate: show.date,
        showTime: show.time,
      },
      now,
    );
    return reason ? [] : [{ bookingId: booking.id, showId: booking.show_id }];
  });

  return calculateReviewAnalytics({
    asOf: now.toISOString(),
    evidence: {
      attended,
      invitations: invitationRows
        .filter((row) => row.invitation_type === "automated_verified")
        .filter((row) => submittedRange(row.created_at))
        .map((row) => ({ bookingId: row.booking_id, showId: row.show_id })),
      sent: communicationRows.flatMap((row) => {
        const timestamp = row.sent_at ?? row.created_at;
        return row.booking_id && row.show_id && submittedRange(timestamp)
          ? [{ bookingId: row.booking_id, showId: row.show_id }]
          : [];
      }),
    },
    filters,
    reviews,
    shows,
    workflow: {
      activatedAt: reviewWorkflow?.activatedAt ?? null,
      enabled: reviewWorkflow?.enabled ?? false,
      timingOffsetDays: reviewWorkflow?.timingOffsetDays ?? 1,
    },
  });
}
