import { Hono } from "hono";
import { getCompanyDetailMode } from "../config/companies/index.ts";
import { listCompaniesDirectory } from "../db/companies.ts";
import { getJobDetailById, getSearchFacets, searchJobs } from "../db/jobs.ts";
import { getRecentScrapeRuns } from "../db/runs.ts";
import type { AppEnv } from "../types/env.ts";
import { parseSearchFiltersFromParams } from "../utils/format.ts";

export const apiRoutes = new Hono<{ Bindings: AppEnv }>();

const API_CACHE_FEED = "public, max-age=60, s-maxage=300, stale-while-revalidate=600";
const API_CACHE_DETAIL = "public, max-age=300, s-maxage=1800, stale-while-revalidate=3600";
const API_CACHE_STATUS = "public, max-age=30, s-maxage=60";

function setApiCache(
  c: { env: AppEnv; header: (name: string, value: string) => void },
  value: string
): void {
  if (c.env.ENVIRONMENT !== "development") {
    c.header("Cache-Control", value);
  }
}

apiRoutes.get("/jobs", async (c) => {
  const filters = parseSearchFiltersFromParams(new URL(c.req.url));
  const result = await searchJobs(c.env.DB, filters);
  setApiCache(c, API_CACHE_FEED);
  return c.json({
    ...result,
    filters,
  });
});

apiRoutes.get("/jobs/:id", async (c) => {
  const id = Number.parseInt(c.req.param("id"), 10);
  if (!Number.isFinite(id) || id <= 0) {
    return c.json({ error: "Invalid job ID" }, 400);
  }
  const job = await getJobDetailById(c.env.DB, id);
  if (!job) return c.json({ error: "Job not found" }, 404);
  setApiCache(c, API_CACHE_DETAIL);
  return c.json(job);
});

apiRoutes.get("/facets", async (c) => {
  const url = new URL(c.req.url);
  const hasScope = url.searchParams.has("role") || url.searchParams.has("archived");
  const facets = hasScope
    ? await getSearchFacets(c.env.DB, parseSearchFiltersFromParams(url))
    : await getSearchFacets(c.env.DB);
  setApiCache(c, API_CACHE_FEED);
  return c.json(facets);
});

apiRoutes.get("/companies", async (c) => {
  const q = c.req.query("q");
  const sector = c.req.query("sector");
  const companies = await listCompaniesDirectory(c.env.DB, { q, sector });
  setApiCache(c, API_CACHE_FEED);
  return c.json({ companies });
});

apiRoutes.get("/status", async (c) => {
  const [rawCompanies, runs] = await Promise.all([
    listCompaniesDirectory(c.env.DB),
    getRecentScrapeRuns(c.env.DB, 50),
  ]);
  const companies = rawCompanies.map((row) =>
    Object.assign({}, row, { detail_mode: getCompanyDetailMode(row.slug) })
  );
  setApiCache(c, API_CACHE_STATUS);
  return c.json({ companies, runs });
});
