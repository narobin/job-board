import type { AppConfig } from "../shared/config.ts";
import type { JobReadRepo } from "../shared/types/deps.ts";
import type { SearchFacets, SearchFilters, SearchResult } from "../shared/types/domain.ts";
import { parseSearchFiltersFromParams } from "../steps/queries/filters.ts";

export interface SearchJobsDeps {
  config: AppConfig;
  jobsRead: Pick<JobReadRepo, "search" | "getFacets">;
}

export async function searchJobsWithFilters(
  deps: SearchJobsDeps,
  url: URL
): Promise<{ result: SearchResult; filters: SearchFilters }> {
  const filters = parseSearchFiltersFromParams(url, deps.config.db, { allowLimit: true });
  const result = await deps.jobsRead.search(filters);
  return { result, filters };
}

export async function searchJobsPage(
  deps: SearchJobsDeps,
  url: URL
): Promise<{ result: SearchResult; filters: SearchFilters; facets: SearchFacets }> {
  const filters = parseSearchFiltersFromParams(url, deps.config.db);
  const [result, facets] = await Promise.all([
    deps.jobsRead.search(filters),
    deps.jobsRead.getFacets(filters, {
      mode: "ui",
      includeOhioMetros: filters.state === "OH",
    }),
  ]);
  return { result, filters, facets };
}

export async function getFacetsForUrl(
  deps: Pick<SearchJobsDeps, "jobsRead" | "config">,
  url: URL
): Promise<SearchFacets> {
  const hasScope = url.searchParams.has("role") || url.searchParams.has("archived");
  return hasScope
    ? deps.jobsRead.getFacets(parseSearchFiltersFromParams(url, deps.config.db))
    : deps.jobsRead.getFacets();
}
