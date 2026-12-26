import { Hono } from "hono";
import { listCompaniesDirectory } from "../db/companies.ts";
import { getJobDetailById, getSearchFacets, searchJobs } from "../db/jobs.ts";
import { getRecentScrapeRuns } from "../db/runs.ts";
import type { AppEnv } from "../types/env.ts";
import { parseSearchFiltersFromParams } from "../utils/format.ts";
import {
  attachDetailMode,
  CACHE_CONTROL_DETAIL,
  CACHE_CONTROL_FEED,
  CACHE_CONTROL_STATUS,
  setCacheControl,
} from "./shared.ts";

export const apiRoutes = new Hono<{ Bindings: AppEnv }>();

apiRoutes.get("/jobs", async (c) => {
  const filters = parseSearchFiltersFromParams(new URL(c.req.url));
  const result = await searchJobs(c.env.DB, filters);
  setCacheControl(c, CACHE_CONTROL_FEED);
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
  setCacheControl(c, CACHE_CONTROL_DETAIL);
  return c.json(job);
});

apiRoutes.get("/facets", async (c) => {
  const url = new URL(c.req.url);
  const hasScope = url.searchParams.has("role") || url.searchParams.has("archived");
  const facets = hasScope
    ? await getSearchFacets(c.env.DB, parseSearchFiltersFromParams(url))
    : await getSearchFacets(c.env.DB);
  setCacheControl(c, CACHE_CONTROL_FEED);
  return c.json(facets);
});

apiRoutes.get("/companies", async (c) => {
  const q = c.req.query("q");
  const sector = c.req.query("sector");
  const companies = await listCompaniesDirectory(c.env.DB, { q, sector });
  setCacheControl(c, CACHE_CONTROL_FEED);
  return c.json({ companies });
});

apiRoutes.get("/status", async (c) => {
  const [rawCompanies, runs] = await Promise.all([
    listCompaniesDirectory(c.env.DB),
    getRecentScrapeRuns(c.env.DB, 50),
  ]);
  const companies = attachDetailMode(rawCompanies);
  setCacheControl(c, CACHE_CONTROL_STATUS);
  return c.json({ companies, runs });
});
