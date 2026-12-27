import type { AppConfig } from "../shared/config.ts";
import {
  buildFeedQueryString,
  buildFeedSubtitle,
  buildFeedTitle,
  type FeedDocumentOptions,
} from "../shared/feeds.ts";
import type { JobReadRepo } from "../shared/types/deps.ts";
import { buildSearchFeedFilters } from "../steps/queries/filters.ts";

export interface BuildSearchFeedDeps {
  config: AppConfig;
  jobsRead: Pick<JobReadRepo, "search">;
}

export async function buildSearchFeed(
  deps: BuildSearchFeedDeps,
  url: URL,
  format: "rss" | "atom"
): Promise<FeedDocumentOptions> {
  const filterConfig = {
    defaultPageSize: deps.config.db.defaultPageSize,
    feedPageSize: deps.config.db.feedPageSize,
    maxPageSize: deps.config.db.maxPageSize,
    defaultUiRoleFilter: deps.config.ingest.defaultUiRoleFilter,
  };
  const filters = buildSearchFeedFilters(url, filterConfig);
  const results = await deps.jobsRead.search(filters);
  const qs = buildFeedQueryString(url);
  const selfUrl = qs ? `${url.origin}/jobs.${format}?${qs}` : `${url.origin}/jobs.${format}`;
  const alternateHtmlUrl = qs ? `${url.origin}/?${qs}` : `${url.origin}/`;

  return {
    origin: url.origin,
    selfUrl,
    alternateHtmlUrl,
    appName: deps.config.appName,
    title: buildFeedTitle(filters, deps.config.appName),
    subtitle: buildFeedSubtitle(filters, deps.config),
    items: results.items,
  };
}
