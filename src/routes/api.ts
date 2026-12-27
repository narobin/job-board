import { Hono } from "hono";
import { createQueryDeps, type WorkerEnv } from "../entry/deps.ts";
import { getCompanyLocations } from "../workflows/get-company-locations.ts";
import { getJobDetail } from "../workflows/get-job-detail.ts";
import { getSystemStatus } from "../workflows/get-system-status.ts";
import { listCompanies } from "../workflows/list-companies.ts";
import { getFacetsForUrl, searchJobsWithFilters } from "../workflows/search-jobs.ts";
import {
  CACHE_CONTROL_DETAIL,
  CACHE_CONTROL_FEED,
  CACHE_CONTROL_STATUS,
  setCacheControl,
} from "./cache.ts";

export const apiRoutes = new Hono<{ Bindings: WorkerEnv }>();

apiRoutes.get("/jobs", async (c) => {
  const { result, filters } = await searchJobsWithFilters(
    createQueryDeps(c.env),
    new URL(c.req.url)
  );
  setCacheControl(c, CACHE_CONTROL_FEED);
  return c.json({ ...result, filters });
});

apiRoutes.get("/jobs/:id", async (c) => {
  const outcome = await getJobDetail(createQueryDeps(c.env), c.req.param("id"));
  if (!outcome.ok) {
    return outcome.error === "invalid_id"
      ? c.json({ error: "Invalid job ID" }, 400)
      : c.json({ error: "Job not found" }, 404);
  }
  setCacheControl(c, CACHE_CONTROL_DETAIL);
  return c.json(outcome.value);
});

apiRoutes.get("/facets", async (c) => {
  const facets = await getFacetsForUrl(createQueryDeps(c.env), new URL(c.req.url));
  setCacheControl(c, CACHE_CONTROL_FEED);
  return c.json(facets);
});

apiRoutes.get("/companies", async (c) => {
  const companies = await listCompanies(createQueryDeps(c.env), {
    q: c.req.query("q"),
    sector: c.req.query("sector"),
  });
  setCacheControl(c, CACHE_CONTROL_FEED);
  return c.json({ companies });
});

apiRoutes.get("/companies/:slug/locations", async (c) => {
  const slug = c.req.param("slug");
  const locations = await getCompanyLocations(createQueryDeps(c.env), slug, c.req.query("state"));
  setCacheControl(c, CACHE_CONTROL_FEED);
  return c.json({ slug, locations });
});

apiRoutes.get("/status", async (c) => {
  const status = await getSystemStatus(createQueryDeps(c.env));
  setCacheControl(c, CACHE_CONTROL_STATUS);
  return c.json(status);
});
