import { APP_CONFIG } from "../config/app.config.ts";
import type {
  ClearanceLevel,
  DegreeLevel,
  ExportControl,
  MajorSlug,
  RoleType,
  SearchFilters,
  TermSeason,
  WorkMode,
} from "../types/domain.ts";
import { isOneOf } from "./json.ts";

const VALID_ROLE_TYPES: readonly RoleType[] = [
  "internship",
  "coop",
  "fellowship",
  "rotational",
  "new_grad",
  "full_time",
  "part_time",
  "contract",
  "other",
];
const VALID_TERMS: readonly TermSeason[] = ["summer", "fall", "spring", "winter", "year_round"];
const VALID_DEGREES: readonly DegreeLevel[] = ["associate", "bachelors", "masters", "phd"];
const VALID_MAJORS: readonly MajorSlug[] = [
  "aerospace",
  "mechanical",
  "electrical",
  "computer_science",
  "software",
  "systems",
  "materials",
  "manufacturing",
  "industrial",
  "chemical",
  "physics",
  "math",
  "robotics",
  "civil",
  "other",
];
const VALID_WORK_MODES: readonly WorkMode[] = ["onsite", "hybrid", "remote", "unspecified"];
const VALID_CLEARANCES: readonly ClearanceLevel[] = [
  "none",
  "public_trust",
  "secret",
  "top_secret",
  "ts_sci",
  "eligible",
  "unspecified",
];
const VALID_CITIZENSHIP = ["required", "not_required", "unspecified"] as const;
const VALID_EXPORT_CONTROLS: readonly ExportControl[] = [
  "none",
  "itar",
  "ear",
  "us_person",
  "unspecified",
];
const VALID_SORTS = ["relevance", "newest", "pay"] as const;

export const ROLE_LABELS: Record<string, string> = {
  internship: "Internship",
  coop: "Co-op",
  fellowship: "Fellowship",
  rotational: "Rotational",
  new_grad: "New Grad",
  full_time: "Full-time",
  part_time: "Part-time",
  contract: "Contract",
  other: "Other",
};

export const WORK_MODE_LABELS: Record<string, string> = {
  onsite: "On-site",
  hybrid: "Hybrid",
  remote: "Remote",
  unspecified: "Unspecified",
};

export const CLEARANCE_LABELS: Record<string, string> = {
  none: "None required",
  public_trust: "Public Trust",
  secret: "Secret",
  top_secret: "Top Secret",
  ts_sci: "TS/SCI",
  eligible: "Clearance Eligible",
  unspecified: "Unspecified",
};

export const EXPORT_CONTROL_LABELS: Record<string, string> = {
  none: "None",
  itar: "ITAR",
  ear: "EAR",
  us_person: "U.S. Person",
  unspecified: "Unspecified",
};

export const DEGREE_LABELS: Record<string, string> = {
  associate: "Associate",
  bachelors: "Bachelor's",
  masters: "Master's",
  phd: "PhD",
};

export const TERM_LABELS: Record<string, string> = {
  summer: "Summer",
  fall: "Fall",
  spring: "Spring",
  winter: "Winter",
  year_round: "Year-round",
};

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

/**
 * Returns true when an extracted qualifications block already appears inside
 * the posting body text so detail pages avoid rendering verbatim duplicates.
 */
function normalizeForComparison(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function isQualificationsDuplicate(
  qualificationsText: string | null | undefined,
  descriptionText: string | null | undefined
): boolean {
  if (!qualificationsText?.trim() || !descriptionText?.trim()) return false;
  const normQuals = normalizeForComparison(qualificationsText);
  const normDesc = normalizeForComparison(descriptionText);
  if (normQuals.length < 24) return true;
  if (normDesc.includes(normQuals)) return true;
  // Also catch near-verbatim overlaps (e.g. minor trailing punctuation or section cutoff).
  const probe = normQuals.slice(0, Math.min(normQuals.length, 160));
  return probe.length >= 60 && normDesc.includes(probe);
}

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

export function parseSearchFiltersFromParams(url: URL): SearchFilters {
  const sp = url.searchParams;
  const roleParam = sp.get("role");
  const allRoles = roleParam === "all";
  let roleTypes: RoleType[] | undefined;

  if (allRoles) {
    roleTypes = undefined;
  } else if (roleParam && roleParam.trim()) {
    roleTypes = roleParam
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is RoleType => isOneOf(VALID_ROLE_TYPES, s));
  } else if (!sp.has("role")) {
    roleTypes = [...APP_CONFIG.ingest.defaultUiRoleFilter];
  }

  const postedDaysRaw = sp.get("days");
  const postedDays = postedDaysRaw ? Number.parseInt(postedDaysRaw, 10) : undefined;
  const termYearRaw = sp.get("year");
  const termYear = termYearRaw ? Number.parseInt(termYearRaw, 10) : undefined;
  const pageRaw = sp.get("page");
  const page = pageRaw ? Number.parseInt(pageRaw, 10) : 1;

  const termRaw = sp.get("term")?.trim();
  const degreeRaw = sp.get("degree")?.trim();
  const majorRaw = sp.get("major")?.trim();
  const workModeRaw = sp.get("work_mode")?.trim();
  const clearanceRaw = sp.get("clearance")?.trim();
  const citizenshipRaw = sp.get("citizenship")?.trim();
  const exportControlRaw = sp.get("export")?.trim();
  const sortRaw = sp.get("sort")?.trim();

  return {
    q: sp.get("q")?.trim() || undefined,
    state: sp.get("state")?.trim().toUpperCase() || undefined,
    metro: sp.get("metro")?.trim() || undefined,
    company: sp.get("company")?.trim() || undefined,
    term: isOneOf(VALID_TERMS, termRaw) ? termRaw : undefined,
    termYear: termYear && Number.isFinite(termYear) ? termYear : undefined,
    degree: isOneOf(VALID_DEGREES, degreeRaw) ? degreeRaw : undefined,
    major: isOneOf(VALID_MAJORS, majorRaw) ? majorRaw : undefined,
    roleTypes,
    allRoles,
    workMode: isOneOf(VALID_WORK_MODES, workModeRaw) ? workModeRaw : undefined,
    clearance: isOneOf(VALID_CLEARANCES, clearanceRaw) ? clearanceRaw : undefined,
    citizenship: isOneOf(VALID_CITIZENSHIP, citizenshipRaw) ? citizenshipRaw : undefined,
    exportControl: isOneOf(VALID_EXPORT_CONTROLS, exportControlRaw) ? exportControlRaw : undefined,
    hasPay: sp.get("has_pay") === "1" || sp.get("has_pay") === "true",
    postedDays: postedDays && Number.isFinite(postedDays) ? postedDays : undefined,
    includeArchived: sp.get("archived") === "1",
    sort: isOneOf(VALID_SORTS, sortRaw) ? sortRaw : undefined,
    page: Number.isFinite(page) && page > 0 ? page : 1,
    pageSize: 25,
  };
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
