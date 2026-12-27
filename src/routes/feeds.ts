import { Hono } from "hono";
import { createQueryDeps, type WorkerEnv } from "../entry/deps.ts";
import { renderAtomFeed, renderRssFeed } from "../ui/feeds/render.ts";
import { buildCompanyFeed } from "../workflows/build-company-feed.ts";
import { buildSearchFeed } from "../workflows/build-search-feed.ts";
import { CACHE_CONTROL_FEED, setCacheControl } from "./cache.ts";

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
  const docOptions = await buildSearchFeed(createQueryDeps(c.env), new URL(c.req.url), format);
  setCacheControl(c, CACHE_CONTROL_FEED);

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
  const outcome = await buildCompanyFeed(
    createQueryDeps(c.env),
    new URL(c.req.url),
    c.req.param("slug")
  );
  if (!outcome.ok) return c.text("Company not found", 404);

  setCacheControl(c, CACHE_CONTROL_FEED);
  return c.body(renderAtomFeed(outcome.value), 200, {
    "Content-Type": "application/atom+xml; charset=utf-8",
  });
});
