import { Hono } from "hono";
import { matchEdgeCache, prepareResponseForEdgeCache } from "../adapters/cache/edge.ts";
import { createLogger } from "../adapters/runtime.ts";
import { apiRoutes } from "../routes/api.ts";
import { devRoutes } from "../routes/dev.ts";
import { feedRoutes } from "../routes/feeds.ts";
import { mcpRoutes } from "../routes/mcp.ts";
import { pageRoutes } from "../routes/pages.tsx";
import { previewRoutes } from "../routes/preview.ts";
import { resolveAppConfig } from "../shared/config.ts";
import { isD1QuotaError, secondsUntilNextUtcMidnight } from "../shared/errors.ts";
import { CONTENT_SIGNAL_POLICY, POLICY_LINK_HEADER } from "../shared/schemas/api.ts";
import type { WorkerEnv } from "./deps.ts";

const app = new Hono<{ Bindings: WorkerEnv }>();

app.use("*", async (c, next) => {
  await next();
  c.res.headers.set("Content-Signal", CONTENT_SIGNAL_POLICY);
  c.res.headers.set("X-Robots-Tag", "noai, noimageai");
  c.res.headers.set("Link", POLICY_LINK_HEADER);
});

app.use("*", async (c, next) => {
  if (c.env.ENVIRONMENT === "development") {
    await next();
    return;
  }

  const { cache } = resolveAppConfig(c.env);
  let lookup = null;
  try {
    lookup = await matchEdgeCache(
      c.req.raw,
      c.env.DB.withSession("first-unconstrained"),
      cache.versionTtlMs
    );
  } catch (err) {
    createLogger({ path: c.req.path, component: "edge-cache" }).warn("cache match failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  if (lookup?.hit) {
    const body = c.req.method === "HEAD" ? null : lookup.hit.body;
    const hitRes = new Response(body, lookup.hit);
    hitRes.headers.set("X-Edge-Cache", "HIT");
    c.res = hitRes;
    return;
  }

  await next();

  if (!lookup) {
    c.res.headers.set("X-Edge-Cache", "BYPASS");
    return;
  }

  c.res.headers.set("X-Edge-Cache", "MISS");
  const cacheable = prepareResponseForEdgeCache(c.res.clone(), cache.notFoundControl);
  if (cacheable) {
    c.executionCtx.waitUntil(
      lookup.cache.put(lookup.cacheKey, cacheable).catch((err: unknown) => {
        createLogger({ path: c.req.path, component: "edge-cache" }).warn("cache put failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      })
    );
  }
});

app.get("/health", (c) => c.json({ ok: true, env: c.env.ENVIRONMENT }));

app.route("/api", apiRoutes);
app.route("/mcp", mcpRoutes);
app.route("/__dev", devRoutes);
app.route("/__preview", previewRoutes);
app.route("/", feedRoutes);
app.route("/", pageRoutes);

app.onError((err, c) => {
  const quotaKind = isD1QuotaError(err);
  if (quotaKind) {
    const retryAfterSeconds = secondsUntilNextUtcMidnight();
    createLogger({ path: c.req.path, component: "d1-quota" }).error("D1 daily quota exceeded", {
      quotaKind,
      retryAfterSeconds,
      error: err.message,
    });
    c.header("Retry-After", String(retryAfterSeconds));
    c.header("Cache-Control", "public, max-age=60, s-maxage=60");
    if (c.req.path.startsWith("/api/")) {
      return c.json(
        {
          error: "Database daily quota reached. Resets at 00:00 UTC.",
          quotaKind,
          retryAfterSeconds,
        },
        503
      );
    }
    return c.text(
      "Service temporarily unavailable: daily database quota reached. Resets at 00:00 UTC.",
      503
    );
  }

  createLogger({ path: c.req.path }).error(err.message);
  if (c.req.path.startsWith("/api/")) {
    return c.json({ error: "Internal server error" }, 500);
  }
  return c.text("Internal server error", 500);
});

export const fetch = app.fetch;
