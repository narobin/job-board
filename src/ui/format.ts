export {
  CLEARANCE_LABELS,
  DEGREE_LABELS,
  EXPORT_CONTROL_LABELS,
  MAJOR_LABELS,
  ROLE_LABELS,
  TERM_LABELS,
  WORK_MODE_LABELS,
} from "../shared/enums.ts";

export function formatCronUtcSummary(cron: string): string {
  const parts = cron.trim().split(/\s+/);
  const minute = parts[0];
  const hour = parts[1];
  const dom = parts[2];
  const month = parts[3];
  const dow = parts[4];
  if (
    minute &&
    hour &&
    dom === "*" &&
    month === "*" &&
    dow === "*" &&
    /^\d+$/.test(minute) &&
    /^\d+$/.test(hour)
  ) {
    return `daily ${hour.padStart(2, "0")}:${minute.padStart(2, "0")} UTC`;
  }
  return cron;
}

export function formatPay(
  min: number | null,
  max: number | null,
  currency: string | null,
  period: string | null
): string | null {
  if (min == null && max == null) return null;
  const sym = !currency || currency === "USD" ? "$" : `${currency} `;
  const fmt = (n: number) =>
    period === "hourly"
      ? `${sym}${Number.isInteger(n) ? n : n.toFixed(2)}`
      : `${sym}${Math.round(n).toLocaleString("en-US")}`;
  const suffix =
    period === "hourly" ? "/hr" : period === "monthly" ? "/mo" : period === "annual" ? "/yr" : "";
  if (min != null && max != null && min !== max) return `${fmt(min)}–${fmt(max)}${suffix}`;
  const single = max ?? min;
  if (single == null) return null;
  return `${fmt(single)}${suffix}`;
}

export function formatRelativeDate(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "Never";
  const diffHours = Math.floor((Date.now() - ms) / 3_600_000);
  if (diffHours < 1) return "Just now";
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "1d ago";
  if (diffDays < 30) return `${diffDays}d ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths}mo ago`;
  return new Date(ms).toISOString().slice(0, 10);
}

export function formatShortAge(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  const diffHours = Math.floor((Date.now() - ms) / 3_600_000);
  if (diffHours < 1) return "now";
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths}mo`;
  return new Date(ms).toISOString().slice(0, 7);
}

export { isQualificationsDuplicate } from "../shared/extract/html.ts";

/**
 * Truncates long posting text cleanly at a paragraph or word boundary.
 */
export function truncatePostingText(
  text: string,
  maxLen = 10_000
): {
  text: string;
  truncated: boolean;
} {
  if (text.length <= maxLen) return { text, truncated: false };
  const slice = text.slice(0, maxLen);
  const lastBreak = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf("\n"));
  const lastSpace = slice.lastIndexOf(" ");
  const cut =
    lastBreak > maxLen * 0.75 ? lastBreak : lastSpace > maxLen * 0.85 ? lastSpace : maxLen;
  return { text: slice.slice(0, cut).trimEnd() + "…", truncated: true };
}

/**
 * Escapes HTML except `<mark>` and `</mark>` produced by SQLite FTS5 `snippet()`.
 */
export function sanitizeFtsSnippet(snippet: string): string {
  const escaped = snippet
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  return escaped.replace(/&lt;mark&gt;/g, "<mark>").replace(/&lt;\/mark&gt;/g, "</mark>");
}

export function buildFilterUrl(
  baseUrl: URL,
  overrides: Record<string, string | number | undefined | null>
): string {
  const params = new URLSearchParams(baseUrl.search);
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined || v === null || v === "") params.delete(k);
    else params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${baseUrl.pathname}?${qs}` : baseUrl.pathname;
}
