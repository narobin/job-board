import { Hono } from "hono";
import { createLogger } from "../adapters/runtime.ts";
import { apiRoutes } from "../routes/api.ts";
import { devRoutes } from "../routes/dev.ts";
import { feedRoutes } from "../routes/feeds.ts";
import { pageRoutes } from "../routes/pages.tsx";
import type { WorkerEnv } from "./deps.ts";

const app = new Hono<{ Bindings: WorkerEnv }>();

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
