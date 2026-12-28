import { Hono } from "hono";
import { createQueryDeps, type WorkerEnv } from "../entry/deps.ts";
import { getCompanyLocations } from "../workflows/get-company-locations.ts";
import { getJobDetail } from "../workflows/get-job-detail.ts";
import { getSystemStatus } from "../workflows/get-system-status.ts";
import { listCompanies } from "../workflows/list-companies.ts";
import { getFacetsForUrl, searchJobsWithFilters } from "../workflows/search-jobs.ts";
import { setCacheControl } from "./cache.ts";

export const apiRoutes = new Hono<{ Bindings: WorkerEnv }>();

apiRoutes.use("*", async (c, next) => {
  await next();
  c.header("Access-Control-Allow-Origin", "*");
  c.header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  c.header("Access-Control-Allow-Headers", "Accept, Content-Type");
  c.header("Access-Control-Max-Age", "86400");
});

apiRoutes.options("*", (c) => c.body(null, 204));

apiRoutes.get("/jobs", async (c) => {
  const deps = createQueryDeps(c.env);
  const { result, filters } = await searchJobsWithFilters(deps, new URL(c.req.url));
  setCacheControl(c, deps.config.cache.feedControl);
  return c.json({ ...result, filters });
});

apiRoutes.get("/jobs/:id", async (c) => {
  const deps = createQueryDeps(c.env);
  const outcome = await getJobDetail(deps, c.req.param("id"));
  if (!outcome.ok) {
    return outcome.error === "invalid_id"
      ? c.json({ error: "Invalid job ID" }, 400)
      : c.json({ error: "Job not found" }, 404);
  }
  setCacheControl(c, deps.config.cache.detailControl);
  return c.json(outcome.value);
});

apiRoutes.get("/facets", async (c) => {
  const deps = createQueryDeps(c.env);
  const facets = await getFacetsForUrl(deps, new URL(c.req.url));
  setCacheControl(c, deps.config.cache.feedControl);
  return c.json(facets);
});

apiRoutes.get("/companies", async (c) => {
  const deps = createQueryDeps(c.env);
  const companies = await listCompanies(deps, {
    q: c.req.query("q"),
    sector: c.req.query("sector"),
  });
  setCacheControl(c, deps.config.cache.feedControl);
  return c.json({ companies });
});

apiRoutes.get("/companies/:slug/locations", async (c) => {
  const deps = createQueryDeps(c.env);
  const slug = c.req.param("slug");
  const locations = await getCompanyLocations(deps, slug, c.req.query("state"));
  setCacheControl(c, deps.config.cache.feedControl);
  return c.json({ slug, locations });
});

apiRoutes.get("/status", async (c) => {
  const deps = createQueryDeps(c.env);
  const status = await getSystemStatus(deps);
  setCacheControl(c, deps.config.cache.statusControl);
  return c.json(status);
});
