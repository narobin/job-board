import type { QueryFilterConfig } from "../../shared/config.ts";
import {
  CITIZENSHIP_FILTERS,
  CLEARANCE_LEVELS,
  DEGREE_LEVELS,
  EXPORT_CONTROLS,
  MAJOR_SLUGS,
  ROLE_TYPES,
  SORT_OPTIONS,
  TERM_SEASONS,
  WORK_MODES,
} from "../../shared/enums.ts";
import { isOneOf } from "../../shared/json.ts";
import type { RoleType, SearchFilters } from "../../shared/types/domain.ts";

export type CompanyTab = "intern" | "ohio" | "all";

export function resolveCompanyTab(tabParam: string | null | undefined): CompanyTab {
  if (tabParam === "intern" || tabParam === "ohio" || tabParam === "all") {
    return tabParam;
  }
  return "all";
}

function resolveBoundedPageSize(url: URL, defaultSize: number, maxSize: number): number {
  const raw = url.searchParams.get("limit");
  if (!raw) return defaultSize;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return defaultSize;
  return Math.min(maxSize, parsed);
}

export function parseSearchFiltersFromParams(
  url: URL,
  config: Pick<QueryFilterConfig, "defaultPageSize"> &
    Partial<Pick<QueryFilterConfig, "maxPageSize">>,
  options?: { allowLimit?: boolean }
): SearchFilters {
  const sp = url.searchParams;
  const roleParam = sp.get("role");
  let allRoles = false;
  let roleTypes: RoleType[] | undefined;

  if (!roleParam || !roleParam.trim() || roleParam === "all") {
    allRoles = true;
    roleTypes = undefined;
  } else {
    roleTypes = roleParam
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is RoleType => isOneOf(ROLE_TYPES, s));
    if (roleTypes.length === 0) {
      allRoles = true;
      roleTypes = undefined;
    }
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
    term: isOneOf(TERM_SEASONS, termRaw) ? termRaw : undefined,
    termYear: termYear && Number.isFinite(termYear) ? termYear : undefined,
    degree: isOneOf(DEGREE_LEVELS, degreeRaw) ? degreeRaw : undefined,
    major: isOneOf(MAJOR_SLUGS, majorRaw) ? majorRaw : undefined,
    roleTypes,
    allRoles,
    workMode: isOneOf(WORK_MODES, workModeRaw) ? workModeRaw : undefined,
    clearance: isOneOf(CLEARANCE_LEVELS, clearanceRaw) ? clearanceRaw : undefined,
    citizenship: isOneOf(CITIZENSHIP_FILTERS, citizenshipRaw) ? citizenshipRaw : undefined,
    exportControl: isOneOf(EXPORT_CONTROLS, exportControlRaw) ? exportControlRaw : undefined,
    hasPay: sp.get("has_pay") === "1" || sp.get("has_pay") === "true",
    postedDays: postedDays && Number.isFinite(postedDays) ? postedDays : undefined,
    includeArchived: sp.get("archived") === "1",
    sort: isOneOf(SORT_OPTIONS, sortRaw) ? sortRaw : undefined,
    page: Number.isFinite(page) && page > 0 ? page : 1,
    pageSize:
      options?.allowLimit && config.maxPageSize !== undefined
        ? resolveBoundedPageSize(url, config.defaultPageSize, config.maxPageSize)
        : config.defaultPageSize,
  };
}

function resolveFeedPageSize(
  url: URL,
  config: Pick<QueryFilterConfig, "feedPageSize" | "maxPageSize">
): number {
  return resolveBoundedPageSize(url, config.feedPageSize, config.maxPageSize);
}

export function buildSearchFeedFilters(url: URL, config: QueryFilterConfig): SearchFilters {
  const parsed = parseSearchFiltersFromParams(url, config);
  return {
    ...parsed,
    sort: parsed.sort ?? "newest",
    page: 1,
    pageSize: resolveFeedPageSize(url, config),
  };
}

export function buildCompanyFeedFilters(
  url: URL,
  slug: string,
  config: QueryFilterConfig
): {
  filters: SearchFilters;
  tab: CompanyTab;
} {
  const tab = resolveCompanyTab(url.searchParams.get("tab"));
  const hasExplicitRole = url.searchParams.has("role");
  const parsed = parseSearchFiltersFromParams(url, config);

  const filters: SearchFilters = {
    ...parsed,
    company: slug,
    sort: parsed.sort ?? "newest",
    page: 1,
    pageSize: resolveFeedPageSize(url, config),
  };

  if (tab === "intern") {
    filters.roleTypes = hasExplicitRole ? parsed.roleTypes : [...config.defaultUiRoleFilter];
    filters.allRoles = hasExplicitRole ? parsed.allRoles : false;
  } else if (tab === "ohio") {
    filters.roleTypes = hasExplicitRole ? parsed.roleTypes : undefined;
    filters.allRoles = hasExplicitRole ? parsed.allRoles : true;
    filters.state = parsed.state ?? "OH";
  } else if (!hasExplicitRole) {
    filters.roleTypes = undefined;
    filters.allRoles = true;
  }

  return { filters, tab };
}
