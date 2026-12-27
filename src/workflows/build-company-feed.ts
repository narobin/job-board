import type { AppConfig } from "../shared/config.ts";
import { err, ok, type Result } from "../shared/errors.ts";
import {
  buildFeedQueryString,
  buildFeedSubtitle,
  buildFeedTitle,
  type FeedDocumentOptions,
} from "../shared/feeds.ts";
import type { CompanyRepo, JobReadRepo } from "../shared/types/deps.ts";
import { buildCompanyFeedFilters } from "../steps/queries/filters.ts";

export interface BuildCompanyFeedDeps {
  config: AppConfig;
  companies: Pick<CompanyRepo, "getSummary">;
  jobsRead: Pick<JobReadRepo, "search">;
}

export async function buildCompanyFeed(
  deps: BuildCompanyFeedDeps,
  url: URL,
  slug: string
): Promise<Result<FeedDocumentOptions, "not_found">> {
  const company = await deps.companies.getSummary(slug);
  if (!company) return err("not_found");

  const filterConfig = {
    defaultPageSize: deps.config.db.defaultPageSize,
    feedPageSize: deps.config.db.feedPageSize,
    maxPageSize: deps.config.db.maxPageSize,
    defaultUiRoleFilter: deps.config.ingest.defaultUiRoleFilter,
  };
  const { filters, tab } = buildCompanyFeedFilters(url, slug, filterConfig);
  const results = await deps.jobsRead.search(filters);
  const qs = buildFeedQueryString(url);
  const selfUrl = qs
    ? `${url.origin}/companies/${slug}/feed.xml?${qs}`
    : `${url.origin}/companies/${slug}/feed.xml`;
  const alternateHtmlUrl = url.searchParams.has("tab")
    ? `${url.origin}/companies/${slug}?tab=${tab}`
    : `${url.origin}/companies/${slug}`;

  return ok({
    origin: url.origin,
    selfUrl,
    alternateHtmlUrl,
    appName: deps.config.appName,
    title: buildFeedTitle(filters, deps.config.appName, { companyName: company.name, tab }),
    subtitle: buildFeedSubtitle(filters, deps.config, company.name),
    items: results.items,
    hideCompany: true,
  });
}
