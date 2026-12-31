import { createLogger, systemClock } from "../adapters/runtime.ts";
import { resolveAppConfig } from "../shared/config.ts";
import { isD1QuotaError, isRateLimitError } from "../shared/errors.ts";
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

  const dirtyRollupCompanies = new Set<string>();
  let nonRollupFieldsChanged = false;
  const enrichDeps = batch.messages.some((m) => m.body.kind === "enrich_job")
    ? createEnrichDeps(env)
    : null;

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
        const result = await scrapeCompany(
          createScrapeDeps(env, company.slug),
          company,
          body.trigger
        );
        if (result.status === "failed") {
          const quotaKind = isD1QuotaError(result.errorMessage);
          if (quotaKind) {
            log.error("D1 daily quota exceeded during scrape; acknowledging without retry", {
              companySlug: company.slug,
              quotaKind,
              error: result.errorMessage,
            });
            message.ack();
            continue;
          }
          if (isRateLimitError(result.errorMessage) && message.attempts <= 2) {
            const delaySeconds = Math.min(900, 60 * 2 ** Math.max(0, message.attempts - 1));
            log.warn("rate-limited scrape failed; scheduling delayed queue retry", {
              companySlug: company.slug,
              attempts: message.attempts,
              delaySeconds,
            });
            message.retry({ delaySeconds });
            continue;
          }
        }
        message.ack();
      } else {
        const deps = enrichDeps ?? createEnrichDeps(env);
        const result = await enrichJobById(deps, body.jobId, body.contentHash, {
          deferRollup: true,
        });
        if (result.updated) {
          if (result.roleTypeChanged && result.companySlug) {
            dirtyRollupCompanies.add(result.companySlug);
          } else {
            nonRollupFieldsChanged = true;
          }
        }
        message.ack();
      }
    } catch (err) {
      const quotaKind = isD1QuotaError(err);
      if (quotaKind) {
        log.error("D1 daily quota exceeded in queue consumer; acknowledging without retry", {
          attempts: message.attempts,
          quotaKind,
          error: err instanceof Error ? err.message : String(err),
        });
        message.ack();
        continue;
      }
      if (isRateLimitError(err)) {
        const delaySeconds = Math.min(900, 60 * 2 ** Math.max(0, message.attempts - 1));
        log.warn("rate-limited queue message failed; scheduling delayed retry", {
          attempts: message.attempts,
          delaySeconds,
          error: err instanceof Error ? err.message : String(err),
        });
        message.retry({ delaySeconds });
        continue;
      }
      log.error("queue message failed", {
        attempts: message.attempts,
        error: err instanceof Error ? err.message : String(err),
      });
      message.retry();
    }
  }

  if (enrichDeps && (dirtyRollupCompanies.size > 0 || nonRollupFieldsChanged)) {
    const nowIso = systemClock.nowIso();
    let versionBumped = false;
    try {
      for (const companySlug of dirtyRollupCompanies) {
        const res = await enrichDeps.jobsWrite.refreshCompanyRollups(companySlug, nowIso);
        if (res.changed) versionBumped = true;
      }
      if (nonRollupFieldsChanged && !versionBumped) {
        await enrichDeps.jobsWrite.bumpDataVersion(nowIso);
      }
    } catch (err) {
      log.error("failed to flush batched enrichment rollups", {
        dirtyCompanies: [...dirtyRollupCompanies],
        nonRollupFieldsChanged,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
