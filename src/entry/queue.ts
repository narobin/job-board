import { createLogger } from "../adapters/runtime.ts";
import { resolveAppConfig } from "../shared/config.ts";
import type { WorkerQueueMessage } from "../shared/types/queues.ts";
import { enrichJobById } from "../workflows/enrich-job.ts";
import { scrapeCompany } from "../workflows/scrape-company.ts";
import { createEnrichDeps, createQueryDeps, createScrapeDeps, type WorkerEnv } from "./deps.ts";

export async function queue(
  batch: MessageBatch<WorkerQueueMessage>,
  env: WorkerEnv
): Promise<void> {
  const log = createLogger({ queue: batch.queue });

  if (batch.queue === resolveAppConfig(env).scrapeDlqName) {
    for (const message of batch.messages) {
      log.error("scrape DLQ message received", {
        attempts: message.attempts,
        body: message.body,
      });
      message.ack();
    }
    return;
  }

  for (const message of batch.messages) {
    try {
      const body = message.body;
      if (body.kind === "scrape_company") {
        const company = await createQueryDeps(env).companies.getConfig(body.companySlug);
        if (!company) {
          log.warn("unknown company in queue", { companySlug: body.companySlug });
          message.ack();
          continue;
        }
        await scrapeCompany(createScrapeDeps(env, company.slug), company, body.trigger);
        message.ack();
      } else {
        await enrichJobById(createEnrichDeps(env), body.jobId, body.contentHash);
        message.ack();
      }
    } catch (err) {
      log.error("queue message failed", {
        attempts: message.attempts,
        error: err instanceof Error ? err.message : String(err),
      });
      message.retry();
    }
  }
}
