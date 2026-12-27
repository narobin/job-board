import {
  lookupLabel,
  MAJOR_LABELS,
  ROLE_LABELS,
  TERM_LABELS,
  WORK_MODE_LABELS,
  DEGREE_LABELS,
} from "./enums.ts";
import type { SearchFilters } from "./types/domain.ts";

export interface FeedJobItem {
  id: number;
  company_slug: string;
  company_name: string;
  title: string;
  source_url: string;
  apply_url: string | null;
  status: "active" | "archived";
  role_type: string;
  work_mode: string;
  pay_min: number | null;
  pay_max: number | null;
  pay_currency: string | null;
  pay_period: string | null;
  us_citizenship_required: number | null;
  export_control: string;
  clearance_level: string;
  locations_text: string;
  majors_text: string;
  terms_text: string;
  summary_snippet: string;
  posted_at: string | null;
  first_seen_at: string;
  has_ohio: number;
}

export interface FeedDocumentOptions {
  origin: string;
  selfUrl: string;
  alternateHtmlUrl: string;
  appName: string;
  title: string;
  subtitle: string;
  items: FeedJobItem[];
  hideCompany?: boolean | undefined;
}

// Strip illegal XML 1.0 C0 control characters (keep tab, LF, CR).
export function stripInvalidXmlChars(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    const isIllegalC0 =
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f);
    if (!isIllegalC0) out += input[i] ?? "";
  }
  return out;
}

export function escapeXml(input: string): string {
  return stripInvalidXmlChars(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function escapeHtml(input: string): string {
  return stripInvalidXmlChars(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function toRfc3339(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

export function toRfc2822(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toUTCString();
}

export function resolveItemPublishedIso(
  job: Pick<FeedJobItem, "posted_at" | "first_seen_at">
): string {
  return toRfc3339(job.posted_at) ?? toRfc3339(job.first_seen_at) ?? "1970-01-01T00:00:00.000Z";
}

export function resolveFeedUpdatedIso(items: FeedJobItem[]): string {
  let latestMs = -Infinity;
  for (const item of items) {
    const ms = Date.parse(resolveItemPublishedIso(item));
    if (!Number.isNaN(ms) && ms > latestMs) latestMs = ms;
  }
  return Number.isFinite(latestMs) ? new Date(latestMs).toISOString() : "1970-01-01T00:00:00.000Z";
}

const NON_FEED_PARAMS = new Set(["page", "view", "limit"]);

export function buildFeedQueryString(url: URL): string {
  const params = new URLSearchParams();
  for (const [k, v] of url.searchParams.entries()) {
    if (NON_FEED_PARAMS.has(k)) continue;
    if (!v.trim()) continue;
    params.append(k, v);
  }
  return params.toString();
}

export function hasActiveSearchFilters(url: URL): boolean {
  return buildFeedQueryString(url).length > 0;
}

export function buildFeedTitle(
  filters: SearchFilters,
  appName: string,
  options?: { companyName?: string | undefined; tab?: "intern" | "ohio" | "all" | undefined }
): string {
  const app = appName;
  if (options?.companyName) {
    if (options.tab === "intern") return `${app} — ${options.companyName} (Internships)`;
    if (options.tab === "ohio") return `${app} — ${options.companyName} (Ohio)`;
    return `${app} — ${options.companyName}`;
  }

  const parts: string[] = [];
  if (filters.metro) parts.push(filters.metro);
  else if (filters.state) parts.push(filters.state === "OH" ? "Ohio" : filters.state);

  if (filters.term) parts.push(lookupLabel(TERM_LABELS, filters.term));

  if (filters.allRoles) {
    parts.push("All roles");
  } else if (filters.roleTypes && filters.roleTypes.length === 1 && filters.roleTypes[0]) {
    parts.push(lookupLabel(ROLE_LABELS, filters.roleTypes[0]));
  } else {
    parts.push("Internships");
  }

  if (filters.major) parts.push(lookupLabel(MAJOR_LABELS, filters.major));
  if (filters.degree) parts.push(lookupLabel(DEGREE_LABELS, filters.degree));
  if (filters.workMode && filters.workMode !== "unspecified") {
    parts.push(lookupLabel(WORK_MODE_LABELS, filters.workMode));
  }
  if (filters.hasPay) parts.push("With pay");
  if (filters.q) parts.push(`“${filters.q}”`);
  if (filters.company) parts.push(filters.company);

  return `${app} — ${parts.join(" · ")}`;
}

export function buildFeedSubtitle(
  filters: SearchFilters,
  branding: { appName: string; appTagline: string },
  companyName?: string
): string {
  if (companyName) {
    return `Direct job postings tracked from ${companyName}. ${branding.appTagline}`;
  }
  if (filters.q || filters.state || filters.major || filters.company || filters.term) {
    return `Filtered feed from ${branding.appName}. ${branding.appTagline}`;
  }
  return branding.appTagline;
}
