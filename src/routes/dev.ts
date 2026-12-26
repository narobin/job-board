import { Hono } from "hono";
import { COMPANIES, getCompanyBySlug } from "../config/companies/index.ts";
import { syncCompaniesToDb } from "../db/companies.ts";
import { enrichJobById } from "../jobs/enrich-job.ts";
import { triggerAllScrapes } from "../jobs/orchestrator.ts";
import { reparseCompanyFromR2 } from "../jobs/reparse-company.ts";
import { scrapeCompany } from "../jobs/scrape-company.ts";
import type { AppEnv } from "../types/env.ts";

/**
 * Local-development-only trigger endpoints.
 * Strictly guarded so they return 404 outside ENVIRONMENT === "development".
 */
export const devRoutes = new Hono<{ Bindings: AppEnv }>();

devRoutes.use("*", async (c, next) => {
  if (c.env.ENVIRONMENT !== "development") {
    return c.notFound();
  }
  return next();
});

devRoutes.post("/sync", async (c) => {
  await syncCompaniesToDb(c.env.DB, COMPANIES);
  return c.json({ ok: true, synced: COMPANIES.length });
});

devRoutes.post("/scrape", async (c) => {
  const inline = c.req.query("mode") !== "queue";
  const result = await triggerAllScrapes(c.env, "dev", { inline });
  return c.json({ ok: true, ...result });
});

devRoutes.post("/scrape/:slug", async (c) => {
  const slug = c.req.param("slug");
  const company = getCompanyBySlug(slug);
  if (!company) {
    return c.json({ error: `Unknown company slug: ${slug}` }, 404);
  }
  const maxDetailsRaw = c.req.query("maxDetails");
  const maxDetails = maxDetailsRaw ? Number.parseInt(maxDetailsRaw, 10) : undefined;
  const result = await scrapeCompany(c.env, company, "dev", {
    maxDetails: maxDetails && Number.isFinite(maxDetails) ? maxDetails : undefined,
  });
  return c.json({ ok: result.status !== "failed", result });
});

devRoutes.post("/reparse/:slug", async (c) => {
  const slug = c.req.param("slug");
  const company = getCompanyBySlug(slug);
  if (!company) {
    return c.json({ error: `Unknown company slug: ${slug}` }, 404);
  }
  const result = await reparseCompanyFromR2(c.env, company);
  return c.json({ ok: true, companySlug: slug, ...result });
});

devRoutes.post("/enrich/:jobId", async (c) => {
  const jobId = Number.parseInt(c.req.param("jobId"), 10);
  if (!Number.isFinite(jobId) || jobId <= 0) {
    return c.json({ error: "Invalid jobId" }, 400);
  }
  const result = await enrichJobById(c.env, jobId);
  return c.json({ ok: true, jobId, ...result });
});
