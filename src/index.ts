import { Hono } from "hono";
import { getCompanyBySlug } from "./config/companies/index.ts";
import { handleEnrichQueueMessage } from "./jobs/enrich-job.ts";
import { triggerAllScrapes } from "./jobs/orchestrator.ts";
import { scrapeCompany } from "./jobs/scrape-company.ts";
import { STYLES_CSS } from "./public/styles.ts";
import { apiRoutes } from "./routes/api.ts";
import { devRoutes } from "./routes/dev.ts";
import { pageRoutes } from "./routes/pages.tsx";
import type { AppEnv, EnrichQueueMessage, ScrapeQueueMessage } from "./types/env.ts";

const app = new Hono<{ Bindings: AppEnv }>();

// Lightweight inline stylesheet served cleanly in both local dev and edge prod.
app.get("/styles.css", (c) => {
  return c.body(STYLES_CSS, 200, {
    "Content-Type": "text/css; charset=utf-8",
    "Cache-Control": c.env.ENVIRONMENT === "development" ? "no-cache" : "public, max-age=3600",
  });
});

app.get("/health", (c) => c.json({ ok: true, env: c.env.ENVIRONMENT }));

app.route("/api", apiRoutes);
app.route("/__dev", devRoutes);
app.route("/", pageRoutes);

app.onError((err, c) => {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      path: c.req.path,
      msg: err.message,
    })
  );
  if (c.req.path.startsWith("/api/")) {
    return c.json({ error: "Internal server error" }, 500);
  }
  return c.text("Internal server error", 500);
});

export default {
  fetch: app.fetch,

  scheduled(controller: ScheduledController, env: AppEnv, ctx: ExecutionContext): void {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "info",
        msg: "scheduled scrape started",
        cron: controller.cron,
      })
    );
    ctx.waitUntil(
      triggerAllScrapes(env, "cron", { inline: !env.SCRAPE_QUEUE }).then((res) => {
        console.log(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: "info",
            msg: "scheduled scrape dispatched",
            ...res,
          })
        );
        return res;
      })
    );
  },

  async queue(
    batch: MessageBatch<ScrapeQueueMessage | EnrichQueueMessage>,
    env: AppEnv
  ): Promise<void> {
    if (batch.queue === "ohio-aero-scrape-dlq") {
      for (const message of batch.messages) {
        console.error(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: "error",
            msg: "scrape DLQ message received",
            attempts: message.attempts,
            body: message.body,
          })
        );
        message.ack();
      }
      return;
    }

    for (const message of batch.messages) {
      try {
        const body = message.body;
        if (body.kind === "scrape_company") {
          const company = getCompanyBySlug(body.companySlug);
          if (!company) {
            console.warn(
              JSON.stringify({
                ts: new Date().toISOString(),
                level: "warn",
                msg: "unknown company in queue",
                companySlug: body.companySlug,
              })
            );
            message.ack();
            continue;
          }
          await scrapeCompany(env, company, body.trigger);
          message.ack();
        } else {
          await handleEnrichQueueMessage(env, body);
          message.ack();
        }
      } catch (err) {
        console.error(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: "error",
            msg: "queue message failed",
            queue: batch.queue,
            attempts: message.attempts,
            error: err instanceof Error ? err.message : String(err),
          })
        );
        message.retry();
      }
    }
  },
};
