import { createAiEnricher } from "../adapters/ai/clef.ts";
import { createAtsClient } from "../adapters/ats/client.ts";
import { createCompanyRepo } from "../adapters/d1/companies.ts";
import { createJobReadRepo } from "../adapters/d1/jobs-read.ts";
import { createJobWriteRepo } from "../adapters/d1/jobs-write.ts";
import { createD1Metrics } from "../adapters/d1/metrics.ts";
import { createRunRepo } from "../adapters/d1/runs.ts";
import { forEachWithConcurrency } from "../adapters/http/client.ts";
import { createQueueProducers } from "../adapters/queues/producers.ts";
import { createRawPayloadStore } from "../adapters/r2/raw-payloads.ts";
import { createLogger, systemClock } from "../adapters/runtime.ts";
import type { EnrichJobDeps } from "../workflows/enrich-job.ts";
import type { ReparseCompanyDeps } from "../workflows/reparse-company.ts";
import type { ScrapeCompanyDeps } from "../workflows/scrape-company.ts";
import type { TriggerScrapesDeps } from "../workflows/trigger-scrapes.ts";

/**
 * Generated `Env` comes from `.cloudflare/types/index.d.ts`.
 * `AI` stays optional until `bindings.ai()` is enabled in `cloudflare.config.ts`.
 */
export type WorkerEnv = Env & { AI?: Ai | undefined };

export function createQueryDeps(env: WorkerEnv) {
  return {
    companies: createCompanyRepo(env.DB),
    jobsRead: createJobReadRepo(env.DB),
    runs: createRunRepo(env.DB),
  };
}

export function createScrapeDeps(env: WorkerEnv, companySlug: string): ScrapeCompanyDeps {
  const logger = createLogger({ companySlug }, systemClock);
  const metrics = createD1Metrics();
  return {
    companies: createCompanyRepo(env.DB, metrics),
    jobsRead: createJobReadRepo(env.DB, metrics),
    jobsWrite: createJobWriteRepo(env.DB, metrics),
    runs: createRunRepo(env.DB, metrics),
    rawStore: createRawPayloadStore(env.RAW_BUCKET),
    queues: createQueueProducers(env.SCRAPE_QUEUE, env.ENRICH_QUEUE),
    ats: createAtsClient(
      {
        usajobsApiKey: env.USAJOBS_API_KEY,
        usajobsUserAgent: env.USAJOBS_USER_AGENT,
      },
      { logger, clock: systemClock }
    ),
    clock: systemClock,
    log: logger,
    runWithConcurrency: forEachWithConcurrency,
    getD1Metrics: () => ({ rowsRead: metrics.rowsRead, rowsWritten: metrics.rowsWritten }),
  };
}

export function createTriggerDeps(env: WorkerEnv): TriggerScrapesDeps {
  const logger = createLogger({ component: "orchestrator" }, systemClock);
  const metrics = createD1Metrics();
  return {
    companies: createCompanyRepo(env.DB, metrics),
    jobsRead: createJobReadRepo(env.DB, metrics),
    jobsWrite: createJobWriteRepo(env.DB, metrics),
    runs: createRunRepo(env.DB, metrics),
    rawStore: createRawPayloadStore(env.RAW_BUCKET),
    queues: createQueueProducers(env.SCRAPE_QUEUE, env.ENRICH_QUEUE),
    ats: createAtsClient(
      {
        usajobsApiKey: env.USAJOBS_API_KEY,
        usajobsUserAgent: env.USAJOBS_USER_AGENT,
      },
      { logger, clock: systemClock }
    ),
    clock: systemClock,
    log: logger,
    runWithConcurrency: forEachWithConcurrency,
    getD1Metrics: () => ({ rowsRead: metrics.rowsRead, rowsWritten: metrics.rowsWritten }),
  };
}

export function createReparseDeps(env: WorkerEnv, companySlug: string): ReparseCompanyDeps {
  const logger = createLogger({ companySlug, component: "reparse" }, systemClock);
  return {
    jobsRead: createJobReadRepo(env.DB),
    jobsWrite: createJobWriteRepo(env.DB),
    runs: createRunRepo(env.DB),
    rawStore: createRawPayloadStore(env.RAW_BUCKET),
    ats: createAtsClient(
      {
        usajobsApiKey: env.USAJOBS_API_KEY,
        usajobsUserAgent: env.USAJOBS_USER_AGENT,
      },
      { logger, clock: systemClock }
    ),
    clock: systemClock,
    runWithConcurrency: forEachWithConcurrency,
  };
}

export function createEnrichDeps(env: WorkerEnv): EnrichJobDeps {
  return {
    jobsRead: createJobReadRepo(env.DB),
    jobsWrite: createJobWriteRepo(env.DB),
    ai: createAiEnricher(env.AI),
  };
}
