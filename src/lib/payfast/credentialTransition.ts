import { createHash } from "node:crypto";

export function getPayFastCredentialTransition(
  env: NodeJS.ProcessEnv = process.env,
  now = Date.now(),
) {
  const previousPassphrase = env.PAYFAST_CURRENT_PASSPHRASE?.trim()
    ? env.PAYFAST_PASSPHRASE?.trim()
    : undefined;
  const cutoff = Date.parse(env.PAYFAST_ROTATION_CUTOFF_AT ?? "");
  const expires = Date.parse(env.PAYFAST_PREVIOUS_PASSPHRASE_EXPIRES_AT ?? "");
  if (!previousPassphrase || !Number.isFinite(cutoff) || !Number.isFinite(expires) ||
      cutoff > now || expires <= now || expires <= cutoff) return null;
  return { previousPassphrase, cutoff, expires };
}

export function isPreRotationAttempt(
  attempt: { created_at?: string; booking_id?: string; id?: string; provider_transaction_id?: string | null; amount?: number; provider_gross_amount?: number; transaction_fee_amount?: number; payment_status?: string } | null,
  bookingId: string,
  paymentId: string,
  providerId: string | undefined,
  cutoff: number,
) {
  const created = Date.parse(attempt?.created_at ?? "");
  return Boolean(providerId?.trim() && attempt && attempt.booking_id === bookingId && attempt.id === paymentId &&
    Number.isFinite(created) && created <= cutoff &&
    Number(attempt.amount) > 0 && Number(attempt.provider_gross_amount) > 0 &&
    attempt.transaction_fee_amount !== null && attempt.transaction_fee_amount !== undefined &&
    Number(attempt.transaction_fee_amount) >= 0 &&
    Math.round((Number(attempt.amount) + Number(attempt.transaction_fee_amount)) * 100) === Math.round(Number(attempt.provider_gross_amount) * 100) &&
    (attempt.payment_status === "pending_payment" || attempt.provider_transaction_id === providerId) &&
    (!attempt.provider_transaction_id || attempt.provider_transaction_id === providerId));
}

export function getRecoverableItnPayload(rawBody: string) {
  const entries = [...new URLSearchParams(rawBody).entries()];
  // Keep ordinary provider data private; never retain supplied credential fields.
  if (Buffer.byteLength(rawBody, "utf8") > 65_536 ||
      entries.some(([key]) => /passphrase|merchant_key|password|authorization|secret|token|card/i.test(key)) ||
      new Set(entries.map(([key]) => key)).size !== entries.length) return null;
  return rawBody;
}

export function createItnRecoveryRequest(
  receipt: { receipt_hash: string; request_ip: string | null; evidence: unknown },
) {
  const evidence = receipt.evidence as { recoveryPayload?: unknown } | null;
  const raw = evidence?.recoveryPayload;
  if (typeof raw !== "string" || getRecoverableItnPayload(raw) === null ||
      createHash("sha256").update(raw).digest("hex") !== receipt.receipt_hash) {
    throw new Error("The original notification is unavailable or changed. Verify this payment against PayFast before manual reconciliation.");
  }
  return new Request("https://book.zingara.co.za/api/payfast/itn", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "x-forwarded-for": receipt.request_ip ?? "" },
    body: raw,
  });
}
