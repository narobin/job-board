export const APP_CONFIG = {
  appName: "AeroSearch OH",
  appTagline: "Aerospace internship & early-career search engine, built for Ohio.",

  /**
   * Default scrape schedule (UTC cron).
   * Keep in sync with `triggers.scheduled({ schedule })` in cloudflare.config.ts.
   */
  scrapeCron: "0 6 * * *",

  /**
   * Consecutive complete scrapes where a posting is absent before archiving
   * and deleting its raw R2 payload.
   */
  defaultMissedRunsToArchive: 3,

  /**
   * Guard against broken/partial ATS responses wiping out a company's board.
   * If a run sees fewer than (1 - sanityDropThreshold) * previousActiveCount
   * postings (when previousActiveCount >= sanityMinPreviousCount), skip
   * archiving for that run and mark it `skipped_sanity`.
   */
  sanityDropThreshold: 0.6,
  sanityMinPreviousCount: 10,

  /**
   * R2 storage hygiene settings.
   * Each active job occupies a single deterministic key overwritten in place.
   */
  r2: {
    rawPrefix: "raw/",
    debugPrefix: "debug/",
    safetyExpiryDays: 45,
    maxPayloadBytes: 2_000_000,
  },

  /**
   * Workers AI (Clef decision model) settings.
   * Disabled by default during deterministic scraper development.
   */
  ai: {
    enabled: false,
    model: "@cf/cloudflare/clef-flash" as const,
    minConfidence: 0.7,
    maxJobsPerRun: 100,
  },

  /**
   * Ingestion & default UI filter policy.
   * All US postings are ingested; the UI filters by state & role type.
   */
  ingest: {
    countries: ["US"] as const,
    roleTypes: "all" as const,
    defaultUiRoleFilter: ["internship", "coop", "fellowship"] as const,
    defaultUiState: "" as const, // "" = All US by default
    maxJobsPerCompany: 5000,
    maxDetailFetchesPerCompany: 200,
  },

  /**
   * Outbound HTTP defaults for polite scraping.
   */
  http: {
    userAgent: "AeroSearchOH/0.1 (+https://github.com/noah/job-board; research internship aggregator)",
    timeoutMs: 15_000,
    maxConcurrencyPerCompany: 4,
    retryAttempts: 2,
    retryBaseDelayMs: 500,
    pageDelayMs: 150,
  },
} as const;

export type AppConfig = typeof APP_CONFIG;
