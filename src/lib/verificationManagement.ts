export const verificationReviewSections = [["guest", "Guest Experience"], ["reports", "Scam Reports"], ["gallery", "Preview Gallery"], ["feedback", "Feedback"]] as const;
export function parseVerificationFeedback(value: unknown) {
  const body = value as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.id) ||
    !verificationReviewSections.some(([key]) => key === body.section) || typeof body.comment !== "string" || !body.comment.trim() || body.comment.length > 3000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body.comment)) throw new Error("Choose a section and enter up to 3,000 characters.");
  return { id: body.id, section: body.section as string, comment: body.comment.trim() };
}
