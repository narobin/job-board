import { Hono } from "hono";
import { createQueryDeps, type WorkerEnv } from "../entry/deps.ts";
import { renderAtomFeed, renderRssFeed } from "../ui/feeds/render.ts";
import { buildCompanyFeed } from "../workflows/build-company-feed.ts";
import { buildSearchFeed } from "../workflows/build-search-feed.ts";
import { setCacheControl } from "./cache.ts";

export const feedRoutes = new Hono<{ Bindings: WorkerEnv }>();

async function handleSearchFeed(
  c: {
    req: { url: string };
    env: WorkerEnv;
    header: (name: string, value: string) => void;
    body: (data: string, status: 200, headers: Record<string, string>) => Response;
  },
  format: "rss" | "atom"
): Promise<Response> {
  const deps = createQueryDeps(c.env);
  const docOptions = await buildSearchFeed(deps, new URL(c.req.url), format);
  setCacheControl(c, deps.config.cache.feedControl);

  if (format === "atom") {
    return c.body(renderAtomFeed(docOptions), 200, {
      "Content-Type": "application/atom+xml; charset=utf-8",
    });
  }
  return c.body(renderRssFeed(docOptions), 200, {
    "Content-Type": "application/rss+xml; charset=utf-8",
  });
}

feedRoutes.get("/jobs.rss", (c) => handleSearchFeed(c, "rss"));
feedRoutes.get("/jobs.atom", (c) => handleSearchFeed(c, "atom"));

feedRoutes.get("/companies/:slug/feed.xml", async (c) => {
  const deps = createQueryDeps(c.env);
  const outcome = await buildCompanyFeed(deps, new URL(c.req.url), c.req.param("slug"));
  if (!outcome.ok) return c.text("Company not found", 404);

  setCacheControl(c, deps.config.cache.feedControl);
  return c.body(renderAtomFeed(outcome.value), 200, {
    "Content-Type": "application/atom+xml; charset=utf-8",
  });
});
