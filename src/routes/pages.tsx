import { Hono } from "hono";
import { getCompanyDetailMode } from "../config/companies/index.ts";
import { getCompanyDirectoryRow, listCompaniesDirectory } from "../db/companies.ts";
import { getJobDetailById, getSearchFacets, searchJobs } from "../db/jobs.ts";
import { getRecentScrapeRuns } from "../db/runs.ts";
import type { AppEnv } from "../types/env.ts";
import { parseSearchFiltersFromParams } from "../utils/format.ts";
import { CompaniesDirectoryPage, CompanyProfilePage } from "../views/companies.tsx";
import { JobDetailPage } from "../views/job-detail.tsx";
import { SearchPage } from "../views/search.tsx";
import { StatusPage } from "../views/status.tsx";

export const pageRoutes = new Hono<{ Bindings: AppEnv }>();

const PAGE_CACHE_FEED = "public, max-age=60, s-maxage=300, stale-while-revalidate=600";
const PAGE_CACHE_DETAIL = "public, max-age=300, s-maxage=1800, stale-while-revalidate=3600";
const PAGE_CACHE_STATUS = "public, max-age=30, s-maxage=60";

function setPageCache(
  c: { env: AppEnv; header: (name: string, value: string) => void },
  value: string
): void {
  if (c.env.ENVIRONMENT !== "development") {
    c.header("Cache-Control", value);
  }
}

pageRoutes.get("/", async (c) => {
  const url = new URL(c.req.url);
  const filters = parseSearchFiltersFromParams(url);
  const [results, facets] = await Promise.all([
    searchJobs(c.env.DB, filters),
    getSearchFacets(c.env.DB, filters, {
      mode: "ui",
      includeOhioMetros: filters.state === "OH",
    }),
  ]);

  setPageCache(c, PAGE_CACHE_FEED);
  return c.html(
    <SearchPage
      url={url}
      filters={filters}
      items={results.items}
      total={results.total}
      page={results.page}
      pageSize={results.pageSize}
      facets={facets}
    />
  );
});

pageRoutes.get("/jobs/:id", async (c) => {
  const id = Number.parseInt(c.req.param("id"), 10);
  if (!Number.isFinite(id) || id <= 0) {
    return c.text("Invalid job ID", 400);
  }
  const job = await getJobDetailById(c.env.DB, id);
  if (!job) return c.text("Posting not found", 404);
  setPageCache(c, PAGE_CACHE_DETAIL);
  return c.html(<JobDetailPage job={job} />);
});

pageRoutes.get("/companies", async (c) => {
  const q = c.req.query("q");
  const sector = c.req.query("sector");
  const companies = await listCompaniesDirectory(c.env.DB, { q, sector });
  setPageCache(c, PAGE_CACHE_FEED);
  return c.html(<CompaniesDirectoryPage companies={companies} q={q} sector={sector} />);
});

pageRoutes.get("/companies/:slug", async (c) => {
  const slug = c.req.param("slug");
  const company = await getCompanyDirectoryRow(c.env.DB, slug);
  if (!company) return c.text("Company not found", 404);

  const tabParam = c.req.query("tab");
  const tab: "intern" | "ohio" | "all" =
    tabParam === "intern" || tabParam === "ohio" || tabParam === "all"
      ? tabParam
      : company.intern_count > 0
        ? "intern"
        : "all";

  const jobsRes = await searchJobs(c.env.DB, {
    company: slug,
    roleTypes: tab === "intern" ? ["internship", "coop", "fellowship"] : undefined,
    allRoles: tab !== "intern",
    state: tab === "ohio" ? "OH" : undefined,
    pageSize: 50,
    sort: "newest",
  });
  setPageCache(c, PAGE_CACHE_FEED);
  return c.html(<CompanyProfilePage company={company} jobs={jobsRes.items} tab={tab} />);
});

pageRoutes.get("/status", async (c) => {
  const [rawCompanies, runs] = await Promise.all([
    listCompaniesDirectory(c.env.DB),
    getRecentScrapeRuns(c.env.DB, 50),
  ]);
  const companies = rawCompanies.map((row) =>
    Object.assign({}, row, { detail_mode: getCompanyDetailMode(row.slug) })
  );
  setPageCache(c, PAGE_CACHE_STATUS);
  return c.html(<StatusPage companies={companies} runs={runs} />);
});
