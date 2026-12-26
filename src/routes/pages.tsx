import { Hono } from "hono";
import { APP_CONFIG } from "../config/app.config.ts";
import { getCompanyDirectoryRow, listCompaniesDirectory } from "../db/companies.ts";
import { getJobDetailById, getSearchFacets, searchJobs } from "../db/jobs.ts";
import { getRecentScrapeRuns } from "../db/runs.ts";
import type { AppEnv } from "../types/env.ts";
import { parseSearchFiltersFromParams } from "../utils/format.ts";
import { CompaniesDirectoryPage, CompanyProfilePage } from "../views/companies.tsx";
import { JobDetailPage } from "../views/job-detail.tsx";
import { SearchPage } from "../views/search.tsx";
import { StatusPage } from "../views/status.tsx";
import {
  attachDetailMode,
  CACHE_CONTROL_DETAIL,
  CACHE_CONTROL_FEED,
  CACHE_CONTROL_STATUS,
  setCacheControl,
} from "./shared.ts";

export const pageRoutes = new Hono<{ Bindings: AppEnv }>();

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

  setCacheControl(c, CACHE_CONTROL_FEED);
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
  setCacheControl(c, CACHE_CONTROL_DETAIL);
  return c.html(<JobDetailPage job={job} />);
});

pageRoutes.get("/companies", async (c) => {
  const q = c.req.query("q");
  const sector = c.req.query("sector");
  const companies = await listCompaniesDirectory(c.env.DB, { q, sector });
  setCacheControl(c, CACHE_CONTROL_FEED);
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
    roleTypes: tab === "intern" ? [...APP_CONFIG.ingest.defaultUiRoleFilter] : undefined,
    allRoles: tab !== "intern",
    state: tab === "ohio" ? "OH" : undefined,
    pageSize: 50,
    sort: "newest",
  });
  setCacheControl(c, CACHE_CONTROL_FEED);
  return c.html(<CompanyProfilePage company={company} jobs={jobsRes.items} tab={tab} />);
});

pageRoutes.get("/status", async (c) => {
  const [rawCompanies, runs] = await Promise.all([
    listCompaniesDirectory(c.env.DB),
    getRecentScrapeRuns(c.env.DB, 50),
  ]);
  const companies = attachDetailMode(rawCompanies);
  setCacheControl(c, CACHE_CONTROL_STATUS);
  return c.html(<StatusPage companies={companies} runs={runs} />);
});
