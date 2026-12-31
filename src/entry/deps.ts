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
import { resolveAppConfig } from "../shared/config.ts";
import type { BackfillEnrichDeps } from "../workflows/backfill-enrich.ts";
import type { EnrichJobDeps } from "../workflows/enrich-job.ts";
import type { ReparseCompanyDeps } from "../workflows/reparse-company.ts";
import type { ScrapeCompanyDeps } from "../workflows/scrape-company.ts";
import type { TriggerScrapesDeps } from "../workflows/trigger-scrapes.ts";

/**
 * Generated `Env` comes from `.cloudflare/types/index.d.ts`.
 * `AI` and `PREVIEW_ADMIN_TOKEN` stay optional across environments.
 */
export type WorkerEnv = Env & {
  AI?: Ai | undefined;
  PREVIEW_ADMIN_TOKEN?: string | undefined;
};

export function createQueryDeps(env: WorkerEnv) {
  const config = resolveAppConfig(env);
  return {
    config,
    companies: createCompanyRepo(env.DB, config.db.inClauseChunkSize),
    jobsRead: createJobReadRepo(env.DB, {
      defaultPageSize: config.db.defaultPageSize,
      maxPageSize: config.db.maxPageSize,
      defaultUiRoleFilter: config.ingest.defaultUiRoleFilter,
    }),
    runs: createRunRepo(env.DB),
  };
}

export function createScrapeDeps(env: WorkerEnv, companySlug: string): ScrapeCompanyDeps {
  const config = resolveAppConfig(env);
  const logger = createLogger({ companySlug }, systemClock);
  const metrics = createD1Metrics();
  return {
    config,
    companies: createCompanyRepo(env.DB, config.db.inClauseChunkSize, metrics),
    jobsRead: createJobReadRepo(
      env.DB,
      {
        defaultPageSize: config.db.defaultPageSize,
        maxPageSize: config.db.maxPageSize,
        defaultUiRoleFilter: config.ingest.defaultUiRoleFilter,
      },
      metrics
    ),
    jobsWrite: createJobWriteRepo(
      env.DB,
      {
        inClauseChunkSize: config.db.inClauseChunkSize,
        defaultUiRoleFilter: config.ingest.defaultUiRoleFilter,
      },
      metrics
    ),
    runs: createRunRepo(env.DB, metrics),
    rawStore: createRawPayloadStore(env.RAW_BUCKET, config.r2),
    queues: createQueueProducers(env.SCRAPE_QUEUE, env.ENRICH_QUEUE, config.queues),
    ats: createAtsClient(
      {
        usajobsApiKey: env.USAJOBS_API_KEY,
        usajobsUserAgent: env.USAJOBS_USER_AGENT,
      },
      { http: config.http, logger, clock: systemClock }
    ),
    clock: systemClock,
    log: logger,
    runWithConcurrency: forEachWithConcurrency,
    getD1Metrics: () => ({ rowsRead: metrics.rowsRead, rowsWritten: metrics.rowsWritten }),
  };
}

export function createTriggerDeps(env: WorkerEnv): TriggerScrapesDeps {
  const config = resolveAppConfig(env);
  const logger = createLogger({ component: "orchestrator" }, systemClock);
  const metrics = createD1Metrics();
  return {
    config,
    companies: createCompanyRepo(env.DB, config.db.inClauseChunkSize, metrics),
    jobsRead: createJobReadRepo(
      env.DB,
      {
        defaultPageSize: config.db.defaultPageSize,
        maxPageSize: config.db.maxPageSize,
        defaultUiRoleFilter: config.ingest.defaultUiRoleFilter,
      },
      metrics
    ),
    jobsWrite: createJobWriteRepo(
      env.DB,
      {
        inClauseChunkSize: config.db.inClauseChunkSize,
        defaultUiRoleFilter: config.ingest.defaultUiRoleFilter,
      },
      metrics
    ),
    runs: createRunRepo(env.DB, metrics),
    rawStore: createRawPayloadStore(env.RAW_BUCKET, config.r2),
    queues: createQueueProducers(env.SCRAPE_QUEUE, env.ENRICH_QUEUE, config.queues),
    ats: createAtsClient(
      {
        usajobsApiKey: env.USAJOBS_API_KEY,
        usajobsUserAgent: env.USAJOBS_USER_AGENT,
      },
      { http: config.http, logger, clock: systemClock }
    ),
    clock: systemClock,
    log: logger,
    runWithConcurrency: forEachWithConcurrency,
    getD1Metrics: () => ({ rowsRead: metrics.rowsRead, rowsWritten: metrics.rowsWritten }),
  };
}

export function createReparseDeps(env: WorkerEnv, companySlug: string): ReparseCompanyDeps {
  const config = resolveAppConfig(env);
  const logger = createLogger({ companySlug, component: "reparse" }, systemClock);
  return {
    config: {
      reparseConcurrency: config.ingest.reparseConcurrency,
      defaultUiRoleFilter: config.ingest.defaultUiRoleFilter,
    },
    jobsRead: createJobReadRepo(env.DB, {
      defaultPageSize: config.db.defaultPageSize,
      maxPageSize: config.db.maxPageSize,
      defaultUiRoleFilter: config.ingest.defaultUiRoleFilter,
    }),
    jobsWrite: createJobWriteRepo(env.DB, {
      inClauseChunkSize: config.db.inClauseChunkSize,
      defaultUiRoleFilter: config.ingest.defaultUiRoleFilter,
    }),
    runs: createRunRepo(env.DB),
    rawStore: createRawPayloadStore(env.RAW_BUCKET, config.r2),
    ats: createAtsClient(
      {
        usajobsApiKey: env.USAJOBS_API_KEY,
        usajobsUserAgent: env.USAJOBS_USER_AGENT,
      },
      { http: config.http, logger, clock: systemClock }
    ),
    clock: systemClock,
    runWithConcurrency: forEachWithConcurrency,
  };
}

export function createEnrichDeps(env: WorkerEnv): EnrichJobDeps {
  const config = resolveAppConfig(env);
  return {
    config: {
      enabled: config.ai.enabled,
      minConfidence: config.ai.minConfidence,
      promptVersion: config.ai.promptVersion,
      studentRoleTypes: config.ingest.defaultUiRoleFilter,
    },
    jobsRead: createJobReadRepo(env.DB, {
      defaultPageSize: config.db.defaultPageSize,
      maxPageSize: config.db.maxPageSize,
      defaultUiRoleFilter: config.ingest.defaultUiRoleFilter,
    }),
    jobsWrite: createJobWriteRepo(env.DB, {
      inClauseChunkSize: config.db.inClauseChunkSize,
      defaultUiRoleFilter: config.ingest.defaultUiRoleFilter,
    }),
    ai: createAiEnricher(env.AI, config.ai, config.ingest.defaultUiRoleFilter),
    clock: systemClock,
  };
}

export function createBackfillDeps(env: WorkerEnv): BackfillEnrichDeps {
  const config = resolveAppConfig(env);
  return {
    config: {
      enabled: config.ai.enabled,
      backfillPerTick: config.ai.backfillPerTick,
      promptVersion: config.ai.promptVersion,
    },
    jobsRead: createJobReadRepo(env.DB, {
      defaultPageSize: config.db.defaultPageSize,
      maxPageSize: config.db.maxPageSize,
      defaultUiRoleFilter: config.ingest.defaultUiRoleFilter,
    }),
    queues: createQueueProducers(env.SCRAPE_QUEUE, env.ENRICH_QUEUE, config.queues),
    clock: systemClock,
  };
}
