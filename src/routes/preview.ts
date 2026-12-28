import { Hono } from "hono";
import {
  createEnrichDeps,
  createQueryDeps,
  createScrapeDeps,
  type WorkerEnv,
} from "../entry/deps.ts";
import { enrichJobById, type EnrichJobResult } from "../workflows/enrich-job.ts";
import { scrapeCompany } from "../workflows/scrape-company.ts";

function timingSafeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function readRequestToken(headerToken: string | undefined, authHeader: string | undefined): string {
  if (headerToken) return headerToken.trim();
  if (authHeader?.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  return "";
}

/**
 * Preview-only inline trigger endpoints.
 * Workers Previews do not run queue consumers, so these endpoints run bounded
 * scrape+enrich and single-job enrich inline behind PREVIEW_ADMIN_TOKEN.
 */
export const previewRoutes = new Hono<{ Bindings: WorkerEnv }>();

previewRoutes.use("*", async (c, next) => {
  if (c.env.ENVIRONMENT !== "preview") {
    return c.notFound();
  }
  const expected = c.env.PREVIEW_ADMIN_TOKEN;
  if (!expected) {
    return c.json({ error: "Preview admin token not configured" }, 503);
  }
  const provided = readRequestToken(c.req.header("x-preview-token"), c.req.header("authorization"));
  if (!provided || !timingSafeEqualString(provided, expected)) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  return next();
});

previewRoutes.post("/scrape/:slug", async (c) => {
  const slug = c.req.param("slug");
  const company = await createQueryDeps(c.env).companies.getConfig(slug);
  if (!company) {
    return c.json({ error: `Unknown company slug in D1: ${slug}` }, 404);
  }
  const maxDetailsRaw = c.req.query("maxDetails");
  const maxDetails = maxDetailsRaw ? Number.parseInt(maxDetailsRaw, 10) : undefined;
  const enrichDeps = createEnrichDeps(c.env);
  const enrichResults: Array<{ jobId: number; result?: EnrichJobResult; error?: string }> = [];

  const result = await scrapeCompany(createScrapeDeps(c.env, slug), company, "dev", {
    maxDetails: maxDetails && Number.isFinite(maxDetails) ? maxDetails : undefined,
    enrichInline: async (jobId, contentHash) => {
      try {
        const enrichRes = await enrichJobById(enrichDeps, jobId, contentHash);
        enrichResults.push({ jobId, result: enrichRes });
      } catch (err) {
        enrichResults.push({
          jobId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  });

  return c.json({ ok: result.status !== "failed", result, enrichResults });
});

previewRoutes.post("/enrich/:jobId", async (c) => {
  const jobId = Number.parseInt(c.req.param("jobId"), 10);
  if (!Number.isFinite(jobId) || jobId <= 0) {
    return c.json({ error: "Invalid jobId" }, 400);
  }
  const result = await enrichJobById(createEnrichDeps(c.env), jobId, undefined, { force: true });
  return c.json({ ok: true, jobId, ...result });
});
