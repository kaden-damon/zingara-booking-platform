import { normalizeStaffVenueScope } from "@/lib/staffLocations";
import { getRolePermissions, requireActiveStaff } from "@/lib/supabase/serverAdmin";
import { recordAuditEvent } from "@/lib/supabase/serverAudit";
import { canPublishReview, getAnonymousReviewIdentityWarnings } from "@/lib/reviews/reviews";
import { getReviewContactState, parseReviewAdminFilters, type ReviewAdminFilters } from "@/lib/reviews/reviewAdmin";
import { currentLatestReplyName, displayReply } from "@/lib/reviews/replyAttribution";

export const dynamic = "force-dynamic";

function roleOf(profile: NonNullable<Awaited<ReturnType<typeof requireActiveStaff>>["staffProfile"]>) {
  return Array.isArray(profile.roles) ? profile.roles[0] : profile.roles;
}

function allowedVenues(scope: string[]) {
  const normalized = normalizeStaffVenueScope(scope ?? []);
  if (normalized.includes("all")) return ["cape-town", "johannesburg"];
  return normalized.filter((venue) => venue === "cape-town" || venue === "johannesburg");
}

function hasReviewAccess(auth: Awaited<ReturnType<typeof requireActiveStaff>>) {
  return Boolean(
    auth.staffProfile &&
      getRolePermissions(roleOf(auth.staffProfile)).includes("communications:manage"),
  );
}

async function loadReviewPage(
  serviceClient: NonNullable<Awaited<ReturnType<typeof requireActiveStaff>>["serviceClient"]>,
  scope: string[],
  input: {
    includeDetails: boolean;
    page: number;
    pageSize: number;
    reviewId: string;
    search: string;
    status: string;
    filters: ReviewAdminFilters;
  },
) {
  const venues = allowedVenues(scope);
  const from = (input.page - 1) * input.pageSize;
  let query = serviceClient
    .from("guest_reviews")
    .select(
      "id,booking_id,show_id,venue,public_display_name,rating,food_rating,value_rating,service_rating,ambience_rating,review_text,contact_requested,contacted_at,contacted_by,contact_method,replied_at,replied_by_name,publication_consent,publication_consent_mode,publication_mode,review_privacy_requested,review_publication_policy_version,moderation_status,moderation_note,moderated_by,moderated_at,published_at,submitted_at,featured,verified_guest,revision,latest:guest_review_replies(sent_at,staff:staff_profiles(full_name))",
      { count: "exact" },
    )
    .in("venue", venues.length ? venues : ["__none__"])
    .eq("latest.status", "sent")
    .order("sent_at", { ascending: false, referencedTable: "latest" })
    .order("id", { ascending: false, referencedTable: "latest" })
    .limit(1, { referencedTable: "latest" })
    .order("submitted_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, from + input.pageSize - 1);

  if (input.reviewId) {
    query = query.eq("id", input.reviewId);
  } else {
    query = query.eq("moderation_status", input.status);
  }

  if (input.search) {
    const safeSearch = input.search.replace(/[,%()]/g, " ").trim();
    if (safeSearch) {
      query = query.or(
        `public_display_name.ilike.%${safeSearch}%,review_text.ilike.%${safeSearch}%`,
      );
    }
  }

  if (input.filters.rating !== null) query = query.eq("rating", input.filters.rating);
  if (input.filters.venue !== "all") query = query.eq("venue", input.filters.venue);
  if (input.filters.contact === "contact_requested") {
    query = query.eq("contact_requested", true).is("contacted_at", null);
  } else if (input.filters.contact === "contacted") {
    query = query.not("contacted_at", "is", null);
  } else if (input.filters.contact === "not_contacted") {
    query = query.is("contacted_at", null);
  }
  if (input.filters.reply === "replied") query = query.not("replied_at", "is", null);
  if (input.filters.reply === "not_replied") query = query.is("replied_at", null);
  if (input.filters.privacy === "private") query = query.eq("review_privacy_requested", true);
  if (input.filters.privacy === "public") {
    query = query.or("review_privacy_requested.eq.false,and(review_privacy_requested.is.null,publication_consent_mode.eq.public)");
  }

  const { data: reviews, error, count } = await query;
  if (error) throw error;
  const rows = reviews ?? [];
  const bookingIds = [...new Set(rows.map((row) => row.booking_id))];
  const showIds = [...new Set(rows.map((row) => row.show_id))];
  const reviewIds = rows.map((row) => row.id);

  const [bookingsResult, showsResult] = await Promise.all([
    bookingIds.length
      ? serviceClient.from("bookings").select("id,booking_reference,guest_count,customer_id").in("id", bookingIds)
      : Promise.resolve({ data: [], error: null }),
    showIds.length
      ? serviceClient.from("shows").select("id,name,date,time,venue").in("id", showIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const result of [bookingsResult, showsResult]) {
    if (result.error) throw result.error;
  }

  const eventsResult = input.includeDetails && reviewIds.length
    ? await serviceClient
        .from("guest_review_events")
        .select("id,review_id,event_type,actor_staff_profile_id,occurred_at,from_status,to_status,note")
        .in("review_id", reviewIds)
        .order("occurred_at", { ascending: false })
    : { data: [], error: null };
  if (eventsResult.error) throw eventsResult.error;

  const detailRepliesResult = input.includeDetails && reviewIds.length
    ? await serviceClient.from("guest_review_replies").select("id,review_id,actor_name,actor_email,message,sent_at,staff:staff_profiles(full_name,email)").in("review_id", reviewIds).eq("status", "sent").order("sent_at", { ascending: false })
    : { data: [], error: null };
  if (detailRepliesResult.error) throw detailRepliesResult.error;

  const events = eventsResult.data ?? [];
  const actorIds = [
    ...new Set(
      [...events.map((event) => event.actor_staff_profile_id), ...rows.map((row) => row.contacted_by), ...rows.map((row) => row.moderated_by)]
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const staffResult = actorIds.length
    ? await serviceClient.from("staff_profiles").select("id,full_name").in("id", actorIds)
    : { data: [], error: null };
  if (staffResult.error) throw staffResult.error;

  const bookingMap = new Map((bookingsResult.data ?? []).map((row) => [row.id, row]));
  const showMap = new Map((showsResult.data ?? []).map((row) => [row.id, row]));
  const staffMap = new Map((staffResult.data ?? []).map((row) => [row.id, row.full_name]));
  const customerIds = input.includeDetails
    ? [...new Set((bookingsResult.data ?? []).map((row) => row.customer_id).filter(Boolean))]
    : [];
  const customersResult = customerIds.length
    ? await serviceClient.from("customers").select("id,email,mobile").in("id", customerIds)
    : { data: [], error: null };
  if (customersResult.error) throw customersResult.error;
  const customerMap = new Map((customersResult.data ?? []).map((row) => [row.id, row]));

  return {
    page: input.page,
    pageSize: input.pageSize,
    rows: rows.map((row) => {
      const booking = bookingMap.get(row.booking_id);
      const show = showMap.get(row.show_id);
      const latestReplyName = currentLatestReplyName(row.replied_by_name, row.replied_at, row.latest[0]);
      return {
        anonymousPublicationAllowed: canPublishReview({
          action: "publish_anonymous",
          publicationConsent: row.publication_consent,
          publicationConsentMode: row.publication_consent_mode,
          publicationPolicyVersion: row.review_publication_policy_version,
          privacyRequested: row.review_privacy_requested,
          status: row.moderation_status,
        }),
        bookingReference: booking?.booking_reference ?? "Booking unavailable",
        categoryRatings: {
          ambience: row.ambience_rating,
          food: row.food_rating,
          service: row.service_rating,
          value: row.value_rating,
        },
        contact: input.includeDetails && booking?.customer_id ? customerMap.get(booking.customer_id) ?? null : null,
        contactRequested: row.contact_requested,
        contactedAt: row.contacted_at,
        contactedBy: row.contacted_by ? staffMap.get(row.contacted_by) ?? "Staff member" : null,
        contactMethod: row.contact_method,
        contactState: getReviewContactState({ contactedAt: row.contacted_at, contactRequested: row.contact_requested }),
        displayName: row.public_display_name,
        featured: row.featured,
        guestCount: booking?.guest_count ?? null,
        history: events
          .filter((event) => event.review_id === row.id)
          .map((event) => ({
            actor: event.actor_staff_profile_id
              ? staffMap.get(event.actor_staff_profile_id) ?? "Staff member"
              : "Guest",
            at: event.occurred_at,
            fromStatus: event.from_status,
            note: event.note,
            toStatus: event.to_status,
            type: event.event_type,
          })),
        id: row.id,
        latestReply: row.replied_at && latestReplyName
          ? { actor_name: latestReplyName, sent_at: row.replied_at }
          : null,
        moderationNote: row.moderation_note,
        moderatedAt: row.moderated_at,
        moderatedBy: row.moderated_by ? staffMap.get(row.moderated_by) ?? "Staff member" : null,
        performanceDate: show?.date ?? null,
        performanceName: show?.name ?? "Performance unavailable",
        performanceTime: show?.time?.slice(0, 5) ?? null,
        anonymousIdentityWarnings: getAnonymousReviewIdentityWarnings(
          row.review_text,
          row.public_display_name,
        ),
        publicationConsent: row.publication_consent,
        publicationConsentMode: row.publication_consent_mode,
        publicationMode: row.publication_mode,
        publicationPolicyVersion: row.review_publication_policy_version,
        privacyRequested: row.review_privacy_requested,
        publishedAt: row.published_at,
        rating: row.rating,
        reviewText: row.review_text,
        replies: (detailRepliesResult.data ?? []).filter((reply) => reply.review_id === row.id).map(displayReply),
        revision: row.revision,
        status: row.moderation_status,
        submittedAt: row.submitted_at,
        venue: row.venue,
        verifiedGuest: row.verified_guest,
      };
    }),
    total: count ?? 0,
  };
}

export async function GET(request: Request) {
  const auth = await requireActiveStaff(request);
  if (auth.error || !auth.serviceClient || !auth.staffProfile) return auth.error;
  if (!hasReviewAccess(auth)) {
    return Response.json({ error: "Communications management access is required." }, { status: 403 });
  }

  const url = new URL(request.url);
  const status = url.searchParams.get("status") ?? "needs_review";
  if (!["needs_review", "published", "not_published"].includes(status)) {
    return Response.json({ error: "Invalid review status." }, { status: 400 });
  }
  const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
  const pageSize = Math.min(50, Math.max(10, Number(url.searchParams.get("pageSize") ?? "10") || 10));
  const reviewId = url.searchParams.get("reviewId")?.trim() ?? "";
  if (reviewId && !/^[0-9a-f-]{36}$/i.test(reviewId)) {
    return Response.json({ error: "Invalid review identifier." }, { status: 400 });
  }
  const parsedFilters = parseReviewAdminFilters(url.searchParams);
  if ("error" in parsedFilters) return Response.json({ error: parsedFilters.error }, { status: 400 });
  if (
    parsedFilters.value.venue !== "all" &&
    !allowedVenues(auth.staffProfile.venue_scope).includes(parsedFilters.value.venue)
  ) {
    return Response.json({ error: "You do not have access to this venue." }, { status: 403 });
  }

  try {
    return Response.json(
      await loadReviewPage(auth.serviceClient, auth.staffProfile.venue_scope, {
        includeDetails: url.searchParams.get("details") === "true" && Boolean(reviewId),
        page,
        pageSize,
        reviewId,
        search: url.searchParams.get("search")?.trim() ?? "",
        status,
        filters: parsedFilters.value,
      }),
    );
  } catch (error) {
    console.error("[Guest Reviews] Failed to load moderation queue", error);
    return Response.json({ error: "The review queue could not be loaded." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const auth = await requireActiveStaff(request);
  if (auth.error || !auth.serviceClient || !auth.staffProfile || !auth.user) return auth.error;
  if (!hasReviewAccess(auth)) {
    return Response.json({ error: "Communications management access is required." }, { status: 403 });
  }

  try {
    const body = (await request.json()) as {
      action?: "do_not_publish" | "feature" | "publish" | "publish_anonymous" | "unfeature" | "unpublish";
      note?: string;
      reviewId?: string;
      revision?: number;
    };
    const note = body.note?.trim() ?? "";
    const allowedActions = new Set([
      "do_not_publish",
      "feature",
      "publish",
      "publish_anonymous",
      "unfeature",
      "unpublish",
    ]);
    if (
      !body.reviewId ||
      !body.action ||
      !allowedActions.has(body.action) ||
      !Number.isInteger(body.revision) ||
      note.length > 1000
    ) {
      return Response.json({ error: "Choose a valid moderation action and note." }, { status: 400 });
    }

    const { data: before, error: beforeError } = await auth.serviceClient
      .from("guest_reviews")
      .select("id,venue,moderation_status,publication_consent,publication_consent_mode,publication_mode,review_privacy_requested,review_publication_policy_version,public_display_name,review_text,featured,revision")
      .eq("id", body.reviewId)
      .maybeSingle();
    if (beforeError) throw beforeError;
    if (!before) return Response.json({ error: "Review not found." }, { status: 404 });
    if (!allowedVenues(auth.staffProfile.venue_scope).includes(before.venue)) {
      return Response.json({ error: "You do not have access to this venue." }, { status: 403 });
    }
    if (body.action === "publish" && !canPublishReview({
      action: "publish",
      publicationConsent: before.publication_consent,
      publicationConsentMode: before.publication_consent_mode,
      publicationPolicyVersion: before.review_publication_policy_version,
      privacyRequested: before.review_privacy_requested,
      status: before.moderation_status,
    })) {
      return Response.json({ error: "This guest did not consent to publication." }, { status: 409 });
    }
    if (body.action === "publish_anonymous") {
      if (!canPublishReview({
        action: "publish_anonymous",
        publicationConsent: before.publication_consent,
        publicationConsentMode: before.publication_consent_mode,
        publicationPolicyVersion: before.review_publication_policy_version,
        privacyRequested: before.review_privacy_requested,
        status: before.moderation_status,
      })) {
        return Response.json(
          { error: "The guest has not agreed to anonymous publication." },
          { status: 409 },
        );
      }
      const warnings = getAnonymousReviewIdentityWarnings(
        before.review_text,
        before.public_display_name,
      );
      if (warnings.length > 0) {
        return Response.json(
          { error: `Check the review text before publishing anonymously. It may contain: ${warnings.join(", ")}.` },
          { status: 409 },
        );
      }
    }
    if (
      (body.action === "feature" || body.action === "unfeature") &&
      (before.moderation_status !== "published" || !before.publication_mode)
    ) {
      return Response.json(
        { error: "Only a published, consented review can be featured." },
        { status: 409 },
      );
    }

    const featureAction = body.action === "feature" || body.action === "unfeature";
    const { data, error } = featureAction
      ? await auth.serviceClient.rpc("set_guest_review_featured", {
          p_actor_staff_profile_id: auth.staffProfile.id,
          p_expected_revision: body.revision,
          p_featured: body.action === "feature",
          p_review_id: body.reviewId,
        })
      : await auth.serviceClient.rpc("moderate_guest_review", {
          p_action: body.action,
          p_actor_staff_profile_id: auth.staffProfile.id,
          p_expected_revision: body.revision,
          p_note: note || null,
          p_review_id: body.reviewId,
        });
    if (error) {
      if (error.message.includes("REVIEW_STALE_REVISION")) {
        return Response.json(
          { error: "This review changed while you were viewing it. Refresh and try again." },
          { status: 409 },
        );
      }
      throw error;
    }

    await recordAuditEvent(auth.serviceClient, auth.staffProfile, auth.user, {
      action: `review.${body.action}`,
      afterValues: {
        featured: featureAction ? data.featured : before.featured,
        moderationStatus: featureAction ? before.moderation_status : data.moderation_status,
        publicationMode: featureAction ? before.publication_mode : data.publication_mode,
        revision: data.revision,
      },
      beforeValues: {
        featured: before.featured,
        moderationStatus: before.moderation_status,
        publicationMode: before.publication_mode,
        revision: before.revision,
      },
      changedFields: featureAction
        ? ["featured", "revision"]
        : ["moderationStatus", "publicationMode", "revision"],
      entityId: body.reviewId,
      entityLocation: before.venue,
      entityReference: body.reviewId,
      entityType: "review",
      outcome: "success",
      request,
      sourceArea: "Guest Reviews",
    });

    return Response.json({ review: data });
  } catch (error) {
    console.error("[Guest Reviews] Moderation failed", error);
    return Response.json({ error: "The review could not be updated." }, { status: 500 });
  }
}
