import { Hono } from "hono";
import {
  createEnrichDeps,
  createQueryDeps,
  createReparseDeps,
  createScrapeDeps,
  createTriggerDeps,
  type WorkerEnv,
} from "../entry/deps.ts";
import { enrichJobById } from "../workflows/enrich-job.ts";
import { reparseCompanyFromR2 } from "../workflows/reparse-company.ts";
import { scrapeCompany } from "../workflows/scrape-company.ts";
import { triggerAllScrapes } from "../workflows/trigger-scrapes.ts";

/**
 * Local-development-only trigger endpoints.
 * Strictly guarded so they return 404 outside ENVIRONMENT === "development".
 */
export const devRoutes = new Hono<{ Bindings: WorkerEnv }>();

devRoutes.use("*", async (c, next) => {
  if (c.env.ENVIRONMENT !== "development") {
    return c.notFound();
  }
  return next();
});

devRoutes.post("/scrape", async (c) => {
  const inline = c.req.query("mode") !== "queue";
  const result = await triggerAllScrapes(createTriggerDeps(c.env), "dev", { inline });
  return c.json({ ok: true, ...result });
});

devRoutes.post("/scrape/:slug", async (c) => {
  const slug = c.req.param("slug");
  const company = await createQueryDeps(c.env).companies.getConfig(slug);
  if (!company) {
    return c.json(
      { error: `Unknown company slug in D1: ${slug} (run npm run db:seed -- --local)` },
      404
    );
  }
  const maxDetailsRaw = c.req.query("maxDetails");
  const maxDetails = maxDetailsRaw ? Number.parseInt(maxDetailsRaw, 10) : undefined;
  const result = await scrapeCompany(createScrapeDeps(c.env, slug), company, "dev", {
    maxDetails: maxDetails && Number.isFinite(maxDetails) ? maxDetails : undefined,
  });
  return c.json({ ok: result.status !== "failed", result });
});

devRoutes.post("/reparse/:slug", async (c) => {
  const slug = c.req.param("slug");
  const company = await createQueryDeps(c.env).companies.getConfig(slug);
  if (!company) {
    return c.json({ error: `Unknown company slug in D1: ${slug}` }, 404);
  }
  const result = await reparseCompanyFromR2(createReparseDeps(c.env, slug), company);
  return c.json({ ok: true, companySlug: slug, ...result });
});

devRoutes.post("/enrich/:jobId", async (c) => {
  const jobId = Number.parseInt(c.req.param("jobId"), 10);
  if (!Number.isFinite(jobId) || jobId <= 0) {
    return c.json({ error: "Invalid jobId" }, 400);
  }
  const result = await enrichJobById(createEnrichDeps(c.env), jobId);
  return c.json({ ok: true, jobId, ...result });
});
