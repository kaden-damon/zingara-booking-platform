import type { MonthlyReviewRow } from "./monthlyGuestReviewReport";

export const reviewCategories = { overall: "Overall", ambiance: "Ambiance", food: "Food", service: "Service", value: "Value" } as const;
export type ReviewRatingCategory = keyof typeof reviewCategories;
export type ReviewReportBasis = "performance" | "submission";
export type ReviewRatingFilters = { category?: ReviewRatingCategory; stars?: number[]; basis?: ReviewReportBasis };
export const reviewReportBasisLabel = (basis: ReviewReportBasis) => basis === "performance" ? "Performance Date" : "Review Submission Date";
export const reviewStarLabel = (rating: number) => `${rating} ${rating === 1 ? "star" : "stars"}`;

export function parseReviewRatingFilters(category = "overall", stars = ""): ReviewRatingFilters {
  if (!Object.hasOwn(reviewCategories, category) || (stars && !/^[1-5](,[1-5]){0,4}$/.test(stars))) throw new Error("Invalid rating filters.");
  return { category: category as ReviewRatingCategory, stars: [...new Set(stars ? stars.split(",").map(Number) : [])].sort((a,b)=>b-a) };
}

export function selectedReviewScore(row: MonthlyReviewRow, category: ReviewRatingCategory = "overall") {
  const value = row[({overall:"rating",ambiance:"ambienceRating",food:"foodRating",service:"serviceRating",value:"valueRating"} as const)[category]];
  return typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 5 ? value : null;
}
