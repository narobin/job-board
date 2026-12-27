import { bindings, defineConfig, triggers } from "cf/config";

const SCRAPE_CRON = "0 */6 * * *";
const SCRAPE_DLQ_NAME = "ohio-aero-scrape-dlq";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "job-board",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "./src/index.ts",
    previewUrls: true,

    observability: {
      enabled: true,
    },

    limits: {
      cpuMs: 30_000,
      subrequests: 2_000,
    },

    triggers: [
      triggers.scheduled({ schedule: SCRAPE_CRON }),
      triggers.queue({
        name: "ohio-aero-scrape-queue",
        deadLetterQueue: SCRAPE_DLQ_NAME,
        maxBatchSize: 1,
        maxBatchTimeout: 5,
        maxRetries: 2,
        maxConcurrency: 4,
      }),
      triggers.queue({
        name: SCRAPE_DLQ_NAME,
        maxBatchSize: 1,
        maxBatchTimeout: 10,
        maxRetries: 1,
      }),
      triggers.queue({
        name: "ohio-aero-enrich-queue",
        maxBatchSize: 5,
        maxBatchTimeout: 10,
        maxRetries: 2,
      }),
    ],

    env: {
      ENVIRONMENT: bindings.text(mode === "development" ? "development" : "production"),

      APP_NAME: bindings.text("AeroSearch OH"),
      APP_TAGLINE: bindings.text(
        "Aerospace internship & early-career search engine, built for Ohio."
      ),
      SCRAPE_CRON: bindings.text(SCRAPE_CRON),
      SCRAPE_DLQ_NAME: bindings.text(SCRAPE_DLQ_NAME),

      DEFAULT_MISSED_RUNS_TO_ARCHIVE: bindings.json(3),
      SANITY_DROP_THRESHOLD: bindings.json(0.6),
      SANITY_MIN_PREVIOUS_COUNT: bindings.json(10),

      R2_RAW_PREFIX: bindings.text("raw/"),
      R2_MAX_PAYLOAD_BYTES: bindings.json(2_000_000),
      R2_MAX_DELETE_BATCH: bindings.json(1000),

      DB_IN_CLAUSE_CHUNK_SIZE: bindings.json(90),
      DB_DEFAULT_PAGE_SIZE: bindings.json(25),
      DB_FEED_PAGE_SIZE: bindings.json(50),
      DB_MAX_PAGE_SIZE: bindings.json(100),
      DB_COMPANY_PROFILE_PAGE_SIZE: bindings.json(50),
      DB_RECENT_RUNS_LIMIT: bindings.json(50),

      QUEUES_MAX_BATCH_SEND: bindings.json(100),

      UI_DETAIL_DESCRIPTION_MAX_CHARS: bindings.json(12_000),

      CACHE_VERSION_TTL_MS: bindings.json(60_000),
      CACHE_FEED_CONTROL: bindings.text(
        "public, max-age=60, s-maxage=900, stale-while-revalidate=3600"
      ),
      CACHE_DETAIL_CONTROL: bindings.text(
        "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"
      ),
      CACHE_STATUS_CONTROL: bindings.text(
        "public, max-age=30, s-maxage=120, stale-while-revalidate=300"
      ),
      CACHE_NOT_FOUND_CONTROL: bindings.text("public, max-age=30, s-maxage=60"),

      AI_ENABLED: bindings.json(false),
      AI_MODEL: bindings.text("@cf/cloudflare/clef-flash"),
      AI_MIN_CONFIDENCE: bindings.json(0.7),
      AI_MAX_JOBS_PER_RUN: bindings.json(100),

      INGEST_DEFAULT_UI_ROLE_FILTER: bindings.json(["internship", "coop", "fellowship"]),
      INGEST_MAX_JOBS_PER_COMPANY: bindings.json(5000),
      INGEST_MAX_DETAIL_FETCHES_PER_COMPANY: bindings.json(200),
      INGEST_DETAIL_REFRESH_DAYS: bindings.json(30),
      INGEST_DETAIL_REFRESH_QUOTA_FRACTION: bindings.json(0.15),
      INGEST_MAX_DETAIL_RETRY_ATTEMPTS: bindings.json(3),
      INGEST_REPARSE_CONCURRENCY: bindings.json(6),
      INGEST_STALE_RUN_MINUTES: bindings.json(30),

      HTTP_USER_AGENT: bindings.text(
        "AeroSearchOH/0.1 (+https://github.com/noah/job-board; research internship aggregator)"
      ),
      HTTP_TIMEOUT_MS: bindings.json(15_000),
      HTTP_MAX_RESPONSE_BYTES: bindings.json(12_000_000),
      HTTP_MAX_RETRY_AFTER_MS: bindings.json(30_000),
      HTTP_MAX_CONCURRENCY_PER_COMPANY: bindings.json(4),
      HTTP_RETRY_ATTEMPTS: bindings.json(2),
      HTTP_RETRY_BASE_DELAY_MS: bindings.json(500),
      HTTP_PAGE_DELAY_MS: bindings.json(150),

      DB: bindings.d1({
        id: "06172f8d-57b5-4afe-9bec-f47872e1f19a",
        name: "ohio-aero-jobs-db",
      }),

      RAW_BUCKET: bindings.r2({
        name: "ohio-aero-jobs-raw",
      }),

      SCRAPE_QUEUE: bindings.queue({
        name: "ohio-aero-scrape-queue",
      }),

      ENRICH_QUEUE: bindings.queue({
        name: "ohio-aero-enrich-queue",
      }),

      // Enable Workers AI binding when AI_ENABLED is flipped to true
      // AI: bindings.ai(),

      // Optional secrets for federal USAJobs adapter (configured via .dev.vars or Worker secrets)
      USAJOBS_API_KEY: bindings.secret(),
      USAJOBS_USER_AGENT: bindings.secret(),
    },
  },
}));
