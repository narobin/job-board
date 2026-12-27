import {
  buildFeedQueryString,
  buildFeedSubtitle,
  buildFeedTitle,
  type FeedDocumentOptions,
} from "../shared/feeds.ts";
import type { JobReadRepo } from "../shared/types/deps.ts";
import { buildSearchFeedFilters } from "../steps/queries/filters.ts";

export interface BuildSearchFeedDeps {
  jobsRead: Pick<JobReadRepo, "search">;
}

export async function buildSearchFeed(
  deps: BuildSearchFeedDeps,
  url: URL,
  format: "rss" | "atom"
): Promise<FeedDocumentOptions> {
  const filters = buildSearchFeedFilters(url);
  const results = await deps.jobsRead.search(filters);
  const qs = buildFeedQueryString(url);
  const selfUrl = qs ? `${url.origin}/jobs.${format}?${qs}` : `${url.origin}/jobs.${format}`;
  const alternateHtmlUrl = qs ? `${url.origin}/?${qs}` : `${url.origin}/`;

  return {
    origin: url.origin,
    selfUrl,
    alternateHtmlUrl,
    title: buildFeedTitle(filters),
    subtitle: buildFeedSubtitle(filters),
    items: results.items,
  };
}
