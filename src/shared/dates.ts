/**
 * Normalizes Workday-style relative dates ("Posted Today", "Posted 5 Days Ago")
 * or passes through ISO dates and Unix timestamps.
 */
export function normalizePostedDate(
  raw: string | undefined | null,
  now = new Date()
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^\d{10,13}$/.test(trimmed)) {
    const num = Number.parseInt(trimmed, 10);
    const ms = trimmed.length === 10 ? num * 1000 : num;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString();
  }

  if (/today|just\s+posted/i.test(trimmed)) return now.toISOString();
  if (/yesterday/i.test(trimmed)) {
    return new Date(now.getTime() - 86_400_000).toISOString();
  }
  const daysAgo = trimmed.match(/(\d+)\+?\s*days?\s+ago/i);
  if (daysAgo?.[1]) {
    const days = Number.parseInt(daysAgo[1], 10);
    return new Date(now.getTime() - days * 86_400_000).toISOString();
  }

  return null;
}
