import { Hono } from "hono";
import { APP_CONFIG } from "../config/app.config.ts";
import { getCompanyDirectoryRow } from "../db/companies.ts";
import { searchJobs } from "../db/jobs.ts";
import type { SearchFilters } from "../types/domain.ts";
import type { AppEnv } from "../types/env.ts";
import {
  buildFeedQueryString,
  buildFeedSubtitle,
  buildFeedTitle,
  renderAtomFeed,
  renderRssFeed,
} from "../utils/feeds.ts";
import { parseSearchFiltersFromParams } from "../utils/format.ts";
import { CACHE_CONTROL_FEED, setCacheControl } from "./shared.ts";

export const feedRoutes = new Hono<{ Bindings: AppEnv }>();

function resolveFeedPageSize(url: URL): number {
  const raw = url.searchParams.get("limit");
  if (!raw) return APP_CONFIG.db.feedPageSize;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return APP_CONFIG.db.feedPageSize;
  return Math.min(APP_CONFIG.db.maxPageSize, parsed);
}

function buildSearchFeedFilters(url: URL): SearchFilters {
  const parsed = parseSearchFiltersFromParams(url);
  return {
    ...parsed,
    sort: parsed.sort ?? "newest",
    page: 1,
    pageSize: resolveFeedPageSize(url),
  };
}

function buildAlternateSearchUrl(url: URL): string {
  const qs = buildFeedQueryString(url);
  return qs ? `${url.origin}/?${qs}` : `${url.origin}/`;
}

async function handleSearchFeed(
  c: {
    req: { url: string };
    env: AppEnv;
    header: (name: string, value: string) => void;
    body: (data: string, status: 200, headers: Record<string, string>) => Response;
  },
  format: "rss" | "atom"
): Promise<Response> {
  const url = new URL(c.req.url);
  const filters = buildSearchFeedFilters(url);
  const results = await searchJobs(c.env.DB, filters);
  const qs = buildFeedQueryString(url);
  const ext = format === "atom" ? "atom" : "rss";
  const selfUrl = qs ? `${url.origin}/jobs.${ext}?${qs}` : `${url.origin}/jobs.${ext}`;
  const docOptions = {
    origin: url.origin,
    selfUrl,
    alternateHtmlUrl: buildAlternateSearchUrl(url),
    title: buildFeedTitle(filters),
    subtitle: buildFeedSubtitle(filters),
    items: results.items,
  };

  setCacheControl(c, CACHE_CONTROL_FEED);
  if (format === "atom") {
    return c.body(renderAtomFeed(docOptions), 200, {
      "Content-Type": "application/atom+xml; charset=utf-8",
    });
  }
  return c.body(renderRssFeed(docOptions), 200, {
    "Content-Type": "application/rss+xml; charset=utf-8",
  });
}

feedRoutes.get("/jobs.rss", (c) => handleSearchFeed(c, "rss"));
feedRoutes.get("/jobs.atom", (c) => handleSearchFeed(c, "atom"));

feedRoutes.get("/companies/:slug/feed.xml", async (c) => {
  const slug = c.req.param("slug");
  const company = await getCompanyDirectoryRow(c.env.DB, slug);
  if (!company) return c.text("Company not found", 404);

  const url = new URL(c.req.url);
  const tabParam = url.searchParams.get("tab");
  const tab: "intern" | "ohio" | "all" | undefined =
    tabParam === "intern" || tabParam === "ohio" || tabParam === "all" ? tabParam : undefined;

  const hasExplicitRole = url.searchParams.has("role");
  const parsed = parseSearchFiltersFromParams(url);

  const filters: SearchFilters = {
    ...parsed,
    company: slug,
    sort: parsed.sort ?? "newest",
    page: 1,
    pageSize: resolveFeedPageSize(url),
  };

  if (tab === "intern") {
    filters.roleTypes = hasExplicitRole
      ? parsed.roleTypes
      : [...APP_CONFIG.ingest.defaultUiRoleFilter];
    filters.allRoles = hasExplicitRole ? parsed.allRoles : false;
  } else if (tab === "ohio") {
    filters.roleTypes = hasExplicitRole ? parsed.roleTypes : undefined;
    filters.allRoles = hasExplicitRole ? parsed.allRoles : true;
    filters.state = parsed.state ?? "OH";
  } else if (tab === "all" || !hasExplicitRole) {
    filters.roleTypes = undefined;
    filters.allRoles = true;
  }

  const results = await searchJobs(c.env.DB, filters);
  const qs = buildFeedQueryString(url);
  const selfUrl = qs
    ? `${url.origin}/companies/${slug}/feed.xml?${qs}`
    : `${url.origin}/companies/${slug}/feed.xml`;
  const alternateHtmlUrl = tab
    ? `${url.origin}/companies/${slug}?tab=${tab}`
    : `${url.origin}/companies/${slug}`;

  const xml = renderAtomFeed({
    origin: url.origin,
    selfUrl,
    alternateHtmlUrl,
    title: buildFeedTitle(filters, { companyName: company.name, tab }),
    subtitle: buildFeedSubtitle(filters, company.name),
    items: results.items,
    hideCompany: true,
  });

  setCacheControl(c, CACHE_CONTROL_FEED);
  return c.body(xml, 200, {
    "Content-Type": "application/atom+xml; charset=utf-8",
  });
});
