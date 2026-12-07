import type { AnalyticsVenue } from "@/lib/managementAnalytics";
import type { ReviewAnalyticsFilters } from "@/lib/reviews/reviewAnalytics";
import { loadMonthlyGuestReviewReport, loadMonthlyReviewDetail, loadReviewAnalyticsReport, type ReviewDetailSection } from "@/lib/supabase/reviewAnalyticsServer";
import { createMonthlyGuestReviewPdf, reviewReportMonth, type ReviewReportVenue } from "@/lib/reviews/monthlyGuestReviewReport";
import { parseReviewRatingFilters } from "@/lib/reviews/reviewRatingFilters";
import { getRolePermissions, requireActiveStaff } from "@/lib/supabase/serverAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function roleOf(
  profile: NonNullable<
    Awaited<ReturnType<typeof requireActiveStaff>>["staffProfile"]
  >,
) {
  return Array.isArray(profile.roles) ? profile.roles[0] : profile.roles;
}

function dateValue(value: string | null) {
  if (!value) return "";
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function parseFilters(url: URL) {
  const allowed = new Set([
    "performanceFrom",
    "performanceId",
    "performanceTo",
    "submittedFrom",
    "submittedTo",
    "venue",
  ]);
  const unknown = [...url.searchParams.keys()].find((key) => !allowed.has(key));
  if (unknown) {
    return { error: "Unsupported filter: " + unknown + "." } as const;
  }

  const venueValue = url.searchParams.get("venue") ?? "all";
  if (!["all", "cape-town", "johannesburg"].includes(venueValue)) {
    return { error: "Invalid venue." } as const;
  }
  const submittedFrom = dateValue(url.searchParams.get("submittedFrom"));
  const submittedTo = dateValue(url.searchParams.get("submittedTo"));
  const performanceFrom = dateValue(url.searchParams.get("performanceFrom"));
  const performanceTo = dateValue(url.searchParams.get("performanceTo"));
  if (
    submittedFrom === null ||
    submittedTo === null ||
    performanceFrom === null ||
    performanceTo === null
  ) {
    return { error: "Analytics dates must use YYYY-MM-DD." } as const;
  }
  if (
    (submittedFrom && submittedTo && submittedFrom > submittedTo) ||
    (performanceFrom && performanceTo && performanceFrom > performanceTo)
  ) {
    return { error: "The start date must not be after the end date." } as const;
  }
  const performanceId = url.searchParams.get("performanceId")?.trim() ?? "";
  if (performanceId && !/^[0-9a-f-]{36}$/i.test(performanceId)) {
    return { error: "Invalid performance." } as const;
  }

  return {
    value: {
      performanceFrom,
      performanceId,
      performanceTo,
      submittedFrom,
      submittedTo,
      venue: venueValue as "all" | AnalyticsVenue,
    } satisfies ReviewAnalyticsFilters,
  } as const;
}

export async function GET(request: Request) {
  const auth = await requireActiveStaff(request);
  if (auth.error || !auth.serviceClient || !auth.staffProfile) {
    return auth.error ?? Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!getRolePermissions(roleOf(auth.staffProfile)).includes("analytics:read")) {
    return Response.json({ error: "Analytics access is required." }, { status: 403 });
  }

  const url = new URL(request.url);
  if (url.searchParams.has("month")) {
    const month = url.searchParams.get("month") ?? "";
    const venue = url.searchParams.get("venue") ?? "all";
    const format = url.searchParams.get("format") ?? "json";
    const basis = url.searchParams.get("basis") ?? "performance";
    const section = url.searchParams.get("section");
    const page = url.searchParams.get("page") ?? "1";
    const asOf = url.searchParams.get("asOf");
    const now = asOf ? new Date(asOf) : new Date();
    if ([...url.searchParams.keys()].some((key) => !["month","venue","format","section","page","asOf","category","stars","basis"].includes(key)) || !["performance","submission"].includes(basis) || !["all","cape-town","johannesburg"].includes(venue) || !["json","pdf"].includes(format) || section && (!["performances","venues","invitations","feedback"].includes(section) || format!=="json") || !/^[1-9]\d{0,5}$/.test(page) || !Number.isFinite(now.getTime()) || now.getTime()>Date.now()) return Response.json({error:"Invalid report filters."},{status:400});
    try { reviewReportMonth(month); } catch { return Response.json({error:"Choose a valid month."},{status:400}); }
    let filters;
    try { filters=parseReviewRatingFilters(url.searchParams.get("category")??"overall",url.searchParams.get("stars")??""); } catch { return Response.json({error:"Choose valid rating filters."},{status:400}); }
    filters.basis = basis as "performance" | "submission";
    try {
      if(section){const detail=await loadMonthlyReviewDetail(auth.serviceClient,auth.staffProfile.venue_scope,month,venue as ReviewReportVenue,section as ReviewDetailSection,Number(page),now,filters);return Response.json({detail},{headers:{"Cache-Control":"private, no-store"}});}
      const report = await loadMonthlyGuestReviewReport(auth.serviceClient,auth.staffProfile.venue_scope,month,venue as ReviewReportVenue,now,filters);
      if (format === "pdf") return new Response(new Uint8Array(createMonthlyGuestReviewPdf(report)),{headers:{"Content-Type":"application/pdf","Content-Disposition":`attachment; filename="Zingara_Guest_Reviews_${month}_${venue}.pdf"`,"Cache-Control":"private, no-store"}});
      return Response.json({report},{headers:{"Cache-Control":"private, no-store"}});
    } catch(error) {
      if (error instanceof Error && error.message === "REVIEW_REPORT_VENUE_FORBIDDEN") return Response.json({error:"This location is outside your access."},{status:403});
      console.error("[Zingara Reviews] Monthly report failed",error);
      return Response.json({error:"The report couldn't be loaded. Try again."},{status:500});
    }
  }
  const parsed = parseFilters(url);
  if ("error" in parsed) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }

  try {
    const report = await loadReviewAnalyticsReport(
      auth.serviceClient,
      auth.staffProfile.venue_scope,
      parsed.value,
    );
    return Response.json(
      { report },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("[Zingara Analytics] Review analytics failed", error);
    return Response.json(
      { error: "Guest review analytics could not be loaded." },
      { status: 500 },
    );
  }
}
