import { z } from "zod";
import { ROLE_TYPES, type RoleType } from "./enums.ts";

export interface AppConfig {
  readonly appName: string;
  readonly appTagline: string;
  readonly scrapeCron: string;
  readonly scrapeDlqName: string;
  readonly defaultMissedRunsToArchive: number;
  readonly sanityDropThreshold: number;
  readonly sanityMinPreviousCount: number;
  readonly r2: {
    readonly rawPrefix: string;
    readonly maxPayloadBytes: number;
    readonly maxDeleteBatch: number;
  };
  readonly db: {
    readonly inClauseChunkSize: number;
    readonly defaultPageSize: number;
    readonly feedPageSize: number;
    readonly maxPageSize: number;
    readonly companyProfilePageSize: number;
    readonly recentRunsLimit: number;
  };
  readonly queues: {
    readonly maxBatchSend: number;
  };
  readonly ui: {
    readonly detailDescriptionMaxChars: number;
  };
  readonly cache: {
    readonly versionTtlMs: number;
    readonly feedControl: string;
    readonly detailControl: string;
    readonly statusControl: string;
    readonly notFoundControl: string;
  };
  readonly ai: {
    readonly enabled: boolean;
    readonly model: string;
    readonly minConfidence: number;
    readonly maxJobsPerRun: number;
    readonly backfillPerTick: number;
    readonly promptVersion: number;
  };
  readonly ingest: {
    readonly defaultUiRoleFilter: readonly RoleType[];
    readonly maxJobsPerCompany: number;
    readonly maxDetailFetchesPerCompany: number;
    readonly detailRefreshDays: number;
    readonly detailRefreshQuotaFraction: number;
    readonly maxDetailRetryAttempts: number;
    readonly reparseConcurrency: number;
    readonly staleRunMinutes: number;
  };
  readonly http: {
    readonly userAgent: string;
    readonly timeoutMs: number;
    readonly maxResponseBytes: number;
    readonly maxRetryAfterMs: number;
    readonly maxConcurrencyPerCompany: number;
    readonly retryAttempts: number;
    readonly retryBaseDelayMs: number;
    readonly pageDelayMs: number;
  };
}

export interface SiteMeta {
  readonly appName: string;
  readonly appTagline: string;
  readonly scrapeCron: string;
}

export interface QueryFilterConfig {
  readonly defaultPageSize: number;
  readonly feedPageSize: number;
  readonly maxPageSize: number;
  readonly defaultUiRoleFilter: readonly RoleType[];
}

export interface ScrapeConfig {
  readonly defaultMissedRunsToArchive: number;
  readonly sanityDropThreshold: number;
  readonly sanityMinPreviousCount: number;
  readonly ai: Pick<AppConfig["ai"], "enabled" | "maxJobsPerRun">;
  readonly ingest: Pick<
    AppConfig["ingest"],
    | "defaultUiRoleFilter"
    | "maxJobsPerCompany"
    | "maxDetailFetchesPerCompany"
    | "detailRefreshDays"
    | "detailRefreshQuotaFraction"
    | "maxDetailRetryAttempts"
  >;
  readonly http: Pick<AppConfig["http"], "maxConcurrencyPerCompany">;
}

export interface ConfigEnv {
  readonly APP_NAME: string;
  readonly APP_TAGLINE: string;
  readonly SCRAPE_CRON: string;
  readonly SCRAPE_DLQ_NAME: string;
  readonly DEFAULT_MISSED_RUNS_TO_ARCHIVE: number | string;
  readonly SANITY_DROP_THRESHOLD: number | string;
  readonly SANITY_MIN_PREVIOUS_COUNT: number | string;
  readonly R2_RAW_PREFIX: string;
  readonly R2_MAX_PAYLOAD_BYTES: number | string;
  readonly R2_MAX_DELETE_BATCH: number | string;
  readonly DB_IN_CLAUSE_CHUNK_SIZE: number | string;
  readonly DB_DEFAULT_PAGE_SIZE: number | string;
  readonly DB_FEED_PAGE_SIZE: number | string;
  readonly DB_MAX_PAGE_SIZE: number | string;
  readonly DB_COMPANY_PROFILE_PAGE_SIZE: number | string;
  readonly DB_RECENT_RUNS_LIMIT: number | string;
  readonly QUEUES_MAX_BATCH_SEND: number | string;
  readonly UI_DETAIL_DESCRIPTION_MAX_CHARS: number | string;
  readonly CACHE_VERSION_TTL_MS: number | string;
  readonly CACHE_FEED_CONTROL: string;
  readonly CACHE_DETAIL_CONTROL: string;
  readonly CACHE_STATUS_CONTROL: string;
  readonly CACHE_NOT_FOUND_CONTROL: string;
  readonly AI_ENABLED: boolean | string;
  readonly AI_MODEL: string;
  readonly AI_MIN_CONFIDENCE: number | string;
  readonly AI_MAX_JOBS_PER_RUN: number | string;
  readonly AI_BACKFILL_PER_TICK: number | string;
  readonly AI_PROMPT_VERSION: number | string;
  readonly INGEST_DEFAULT_UI_ROLE_FILTER: readonly string[] | string;
  readonly INGEST_MAX_JOBS_PER_COMPANY: number | string;
  readonly INGEST_MAX_DETAIL_FETCHES_PER_COMPANY: number | string;
  readonly INGEST_DETAIL_REFRESH_DAYS: number | string;
  readonly INGEST_DETAIL_REFRESH_QUOTA_FRACTION: number | string;
  readonly INGEST_MAX_DETAIL_RETRY_ATTEMPTS: number | string;
  readonly INGEST_REPARSE_CONCURRENCY: number | string;
  readonly INGEST_STALE_RUN_MINUTES: number | string;
  readonly HTTP_USER_AGENT: string;
  readonly HTTP_TIMEOUT_MS: number | string;
  readonly HTTP_MAX_RESPONSE_BYTES: number | string;
  readonly HTTP_MAX_RETRY_AFTER_MS: number | string;
  readonly HTTP_MAX_CONCURRENCY_PER_COMPANY: number | string;
  readonly HTTP_RETRY_ATTEMPTS: number | string;
  readonly HTTP_RETRY_BASE_DELAY_MS: number | string;
  readonly HTTP_PAGE_DELAY_MS: number | string;
}

const nonEmptyString = z.string().trim().min(1);

const finiteNumber = z.union([z.number(), z.string().trim().min(1)]).transform((val, ctx) => {
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n)) {
    ctx.addIssue({ code: "custom", message: `Expected finite number, got ${String(val)}` });
    return z.NEVER;
  }
  return n;
});

const positiveInt = finiteNumber.refine((n) => Number.isInteger(n) && n > 0, {
  error: "Expected positive integer",
});

const nonNegativeInt = finiteNumber.refine((n) => Number.isInteger(n) && n >= 0, {
  error: "Expected non-negative integer",
});

const unitFraction = finiteNumber.refine((n) => n >= 0 && n <= 1, {
  error: "Expected number between 0 and 1",
});

const boolValue = z.union([z.boolean(), z.string().trim()]).transform((val, ctx) => {
  if (typeof val === "boolean") return val;
  if (val === "true") return true;
  if (val === "false") return false;
  ctx.addIssue({ code: "custom", message: `Expected boolean ("true"/"false"), got ${val}` });
  return z.NEVER;
});

const roleFilterValue = z
  .union([z.array(z.string()), z.string().trim().min(1)])
  .transform((val, ctx) => {
    if (Array.isArray(val)) return val;
    try {
      const parsed: unknown = JSON.parse(val);
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
        return parsed;
      }
    } catch {
      // handled below
    }
    ctx.addIssue({ code: "custom", message: `Expected JSON array of role types, got ${val}` });
    return z.NEVER;
  })
  .pipe(z.array(z.enum(ROLE_TYPES)).min(1));

const envSchema = z.object({
  APP_NAME: nonEmptyString,
  APP_TAGLINE: nonEmptyString,
  SCRAPE_CRON: nonEmptyString,
  SCRAPE_DLQ_NAME: nonEmptyString,
  DEFAULT_MISSED_RUNS_TO_ARCHIVE: positiveInt,
  SANITY_DROP_THRESHOLD: unitFraction,
  SANITY_MIN_PREVIOUS_COUNT: nonNegativeInt,
  R2_RAW_PREFIX: nonEmptyString,
  R2_MAX_PAYLOAD_BYTES: positiveInt,
  R2_MAX_DELETE_BATCH: positiveInt,
  DB_IN_CLAUSE_CHUNK_SIZE: positiveInt.refine((n) => n <= 99, {
    error: "DB_IN_CLAUSE_CHUNK_SIZE must be <= 99 to stay within D1's 100 bind-param limit",
  }),
  DB_DEFAULT_PAGE_SIZE: positiveInt,
  DB_FEED_PAGE_SIZE: positiveInt,
  DB_MAX_PAGE_SIZE: positiveInt,
  DB_COMPANY_PROFILE_PAGE_SIZE: positiveInt,
  DB_RECENT_RUNS_LIMIT: positiveInt,
  QUEUES_MAX_BATCH_SEND: positiveInt,
  UI_DETAIL_DESCRIPTION_MAX_CHARS: positiveInt,
  CACHE_VERSION_TTL_MS: nonNegativeInt,
  CACHE_FEED_CONTROL: nonEmptyString,
  CACHE_DETAIL_CONTROL: nonEmptyString,
  CACHE_STATUS_CONTROL: nonEmptyString,
  CACHE_NOT_FOUND_CONTROL: nonEmptyString,
  AI_ENABLED: boolValue,
  AI_MODEL: nonEmptyString,
  AI_MIN_CONFIDENCE: unitFraction,
  AI_MAX_JOBS_PER_RUN: nonNegativeInt,
  AI_BACKFILL_PER_TICK: nonNegativeInt,
  AI_PROMPT_VERSION: positiveInt,
  INGEST_DEFAULT_UI_ROLE_FILTER: roleFilterValue,
  INGEST_MAX_JOBS_PER_COMPANY: positiveInt,
  INGEST_MAX_DETAIL_FETCHES_PER_COMPANY: positiveInt,
  INGEST_DETAIL_REFRESH_DAYS: positiveInt,
  INGEST_DETAIL_REFRESH_QUOTA_FRACTION: unitFraction,
  INGEST_MAX_DETAIL_RETRY_ATTEMPTS: positiveInt,
  INGEST_REPARSE_CONCURRENCY: positiveInt,
  INGEST_STALE_RUN_MINUTES: positiveInt,
  HTTP_USER_AGENT: nonEmptyString,
  HTTP_TIMEOUT_MS: positiveInt,
  HTTP_MAX_RESPONSE_BYTES: positiveInt,
  HTTP_MAX_RETRY_AFTER_MS: positiveInt,
  HTTP_MAX_CONCURRENCY_PER_COMPANY: positiveInt,
  HTTP_RETRY_ATTEMPTS: nonNegativeInt,
  HTTP_RETRY_BASE_DELAY_MS: nonNegativeInt,
  HTTP_PAGE_DELAY_MS: nonNegativeInt,
});

export function resolveAppConfig(env: ConfigEnv): AppConfig {
  const parsed = envSchema.parse(env);

  return {
    appName: parsed.APP_NAME,
    appTagline: parsed.APP_TAGLINE,
    scrapeCron: parsed.SCRAPE_CRON,
    scrapeDlqName: parsed.SCRAPE_DLQ_NAME,
    defaultMissedRunsToArchive: parsed.DEFAULT_MISSED_RUNS_TO_ARCHIVE,
    sanityDropThreshold: parsed.SANITY_DROP_THRESHOLD,
    sanityMinPreviousCount: parsed.SANITY_MIN_PREVIOUS_COUNT,
    r2: {
      rawPrefix: parsed.R2_RAW_PREFIX,
      maxPayloadBytes: parsed.R2_MAX_PAYLOAD_BYTES,
      maxDeleteBatch: parsed.R2_MAX_DELETE_BATCH,
    },
    db: {
      inClauseChunkSize: parsed.DB_IN_CLAUSE_CHUNK_SIZE,
      defaultPageSize: parsed.DB_DEFAULT_PAGE_SIZE,
      feedPageSize: parsed.DB_FEED_PAGE_SIZE,
      maxPageSize: parsed.DB_MAX_PAGE_SIZE,
      companyProfilePageSize: parsed.DB_COMPANY_PROFILE_PAGE_SIZE,
      recentRunsLimit: parsed.DB_RECENT_RUNS_LIMIT,
    },
    queues: {
      maxBatchSend: parsed.QUEUES_MAX_BATCH_SEND,
    },
    ui: {
      detailDescriptionMaxChars: parsed.UI_DETAIL_DESCRIPTION_MAX_CHARS,
    },
    cache: {
      versionTtlMs: parsed.CACHE_VERSION_TTL_MS,
      feedControl: parsed.CACHE_FEED_CONTROL,
      detailControl: parsed.CACHE_DETAIL_CONTROL,
      statusControl: parsed.CACHE_STATUS_CONTROL,
      notFoundControl: parsed.CACHE_NOT_FOUND_CONTROL,
    },
    ai: {
      enabled: parsed.AI_ENABLED,
      model: parsed.AI_MODEL,
      minConfidence: parsed.AI_MIN_CONFIDENCE,
      maxJobsPerRun: parsed.AI_MAX_JOBS_PER_RUN,
      backfillPerTick: parsed.AI_BACKFILL_PER_TICK,
      promptVersion: parsed.AI_PROMPT_VERSION,
    },
    ingest: {
      defaultUiRoleFilter: parsed.INGEST_DEFAULT_UI_ROLE_FILTER,
      maxJobsPerCompany: parsed.INGEST_MAX_JOBS_PER_COMPANY,
      maxDetailFetchesPerCompany: parsed.INGEST_MAX_DETAIL_FETCHES_PER_COMPANY,
      detailRefreshDays: parsed.INGEST_DETAIL_REFRESH_DAYS,
      detailRefreshQuotaFraction: parsed.INGEST_DETAIL_REFRESH_QUOTA_FRACTION,
      maxDetailRetryAttempts: parsed.INGEST_MAX_DETAIL_RETRY_ATTEMPTS,
      reparseConcurrency: parsed.INGEST_REPARSE_CONCURRENCY,
      staleRunMinutes: parsed.INGEST_STALE_RUN_MINUTES,
    },
    http: {
      userAgent: parsed.HTTP_USER_AGENT,
      timeoutMs: parsed.HTTP_TIMEOUT_MS,
      maxResponseBytes: parsed.HTTP_MAX_RESPONSE_BYTES,
      maxRetryAfterMs: parsed.HTTP_MAX_RETRY_AFTER_MS,
      maxConcurrencyPerCompany: parsed.HTTP_MAX_CONCURRENCY_PER_COMPANY,
      retryAttempts: parsed.HTTP_RETRY_ATTEMPTS,
      retryBaseDelayMs: parsed.HTTP_RETRY_BASE_DELAY_MS,
      pageDelayMs: parsed.HTTP_PAGE_DELAY_MS,
    },
  };
}
