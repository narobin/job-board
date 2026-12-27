import { Hono } from "hono";
import { matchEdgeCache, prepareResponseForEdgeCache } from "../adapters/cache/edge.ts";
import { createLogger } from "../adapters/runtime.ts";
import { apiRoutes } from "../routes/api.ts";
import { devRoutes } from "../routes/dev.ts";
import { feedRoutes } from "../routes/feeds.ts";
import { pageRoutes } from "../routes/pages.tsx";
import { resolveAppConfig } from "../shared/config.ts";
import type { WorkerEnv } from "./deps.ts";

const app = new Hono<{ Bindings: WorkerEnv }>();

app.use("*", async (c, next) => {
  if (c.env.ENVIRONMENT === "development") {
    await next();
    return;
  }

  const { cache } = resolveAppConfig(c.env);
  let lookup = null;
  try {
    lookup = await matchEdgeCache(c.req.raw, c.env.DB, cache.versionTtlMs);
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
app.route("/__dev", devRoutes);
app.route("/", feedRoutes);
app.route("/", pageRoutes);

app.onError((err, c) => {
  createLogger({ path: c.req.path }).error(err.message);
  if (c.req.path.startsWith("/api/")) {
    return c.json({ error: "Internal server error" }, 500);
  }
  return c.text("Internal server error", 500);
});

export const fetch = app.fetch;
