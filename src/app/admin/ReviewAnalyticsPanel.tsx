"use client";

import MonthlyGuestReviewReport from "./MonthlyGuestReviewReport";

// Both existing Reports entry points use the same monthly report and loader.
export default function ReviewAnalyticsPanel(props: {
  permittedLocations: ("cape-town" | "johannesburg")[];
  onOpenReview?: (reviewId: string, status: string) => void;
}) {
  return <MonthlyGuestReviewReport {...props} />;
}
