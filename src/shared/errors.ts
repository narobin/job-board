export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

export type D1QuotaKind = "read" | "write" | "unknown";

export function isD1QuotaError(error: unknown): D1QuotaKind | null {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (!message) return null;
  const lower = message.toLowerCase();
  const isDailyLimit =
    lower.includes("exceeded d1's free tier daily") ||
    lower.includes("exceeded daily row") ||
    (lower.includes("d1") && lower.includes("daily") && lower.includes("limit"));
  if (!isDailyLimit) return null;
  if (lower.includes("row read") || lower.includes("rows read")) return "read";
  if (lower.includes("row write") || lower.includes("rows write")) return "write";
  return "unknown";
}

export function isSubrequestLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (!message) return false;
  const lower = message.toLowerCase();
  return lower.includes("too many subrequests") || lower.includes("too many api requests");
}

export function isRateLimitError(error: unknown): boolean {
  if (error instanceof Error && error.name === "HttpError" && "status" in error) {
    return error.status === 429;
  }
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (!message) return false;
  return /\bHTTP 429\b|\bToo Many Requests\b/i.test(message);
}

export function secondsUntilNextUtcMidnight(nowMs = Date.now()): number {
  const now = new Date(nowMs);
  const nextMidnightMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
    0
  );
  return Math.max(60, Math.ceil((nextMidnightMs - nowMs) / 1000));
}
