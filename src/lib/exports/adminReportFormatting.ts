export function isCurrencyExportLabel(label: string) {
  const normalized = label.toLowerCase();

  if (
    normalized.includes("status") ||
    normalized.includes("method") ||
    normalized.includes("description") ||
    normalized.includes("date") ||
    normalized.includes("reference") ||
    normalized.includes("count") ||
    normalized.includes("number") ||
    normalized.includes("guest") ||
    normalized.includes("table") ||
    normalized.includes("average") ||
    (normalized.includes("booking") &&
      !normalized.includes("income") &&
      !normalized.includes("payment") &&
      !normalized.includes("revenue") &&
      !normalized.includes("value"))
  ) {
    return false;
  }

  return [
    "amount",
    "balance",
    "cash",
    "collected",
    "deposit",
    "income",
    "outstanding",
    "payment",
    "refund",
    "revenue",
    "total",
    "value",
  ].some((token) => normalized.includes(token));
}
