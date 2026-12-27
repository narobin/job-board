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
  companies: Pick<CompanyRepo, "getDirectoryRow">;
  jobsRead: Pick<JobReadRepo, "search">;
}

export async function buildCompanyFeed(
  deps: BuildCompanyFeedDeps,
  url: URL,
  slug: string
): Promise<Result<FeedDocumentOptions, "not_found">> {
  const company = await deps.companies.getDirectoryRow(slug);
  if (!company) return err("not_found");

  const { filters, tab } = buildCompanyFeedFilters(url, slug);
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
    title: buildFeedTitle(filters, { companyName: company.name, tab }),
    subtitle: buildFeedSubtitle(filters, company.name),
    items: results.items,
    hideCompany: true,
  });
}
