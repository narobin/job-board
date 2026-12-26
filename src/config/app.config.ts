interface AppConfig {
  readonly appName: string;
  readonly appTagline: string;
  readonly scrapeCron: string;
  readonly defaultMissedRunsToArchive: number;
  readonly sanityDropThreshold: number;
  readonly sanityMinPreviousCount: number;
  readonly r2: {
    readonly rawPrefix: string;
    readonly debugPrefix: string;
    readonly safetyExpiryDays: number;
    readonly maxPayloadBytes: number;
  };
  readonly ai: {
    readonly enabled: boolean;
    readonly model: "@cf/cloudflare/clef-flash";
    readonly minConfidence: number;
    readonly maxJobsPerRun: number;
  };
  readonly ingest: {
    readonly countries: readonly ["US"];
    readonly roleTypes: "all";
    readonly defaultUiRoleFilter: readonly ["internship", "coop", "fellowship"];
    readonly defaultUiState: "";
    readonly maxJobsPerCompany: number;
    readonly maxDetailFetchesPerCompany: number;
    readonly detailRefreshDays: number;
    readonly detailRefreshQuotaFraction: number;
    readonly maxDetailRetryAttempts: number;
    readonly staleRunMinutes: number;
  };
  readonly http: {
    readonly userAgent: string;
    readonly timeoutMs: number;
    readonly maxConcurrencyPerCompany: number;
    readonly retryAttempts: number;
    readonly retryBaseDelayMs: number;
    readonly pageDelayMs: number;
  };
}

export const APP_CONFIG: AppConfig = {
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
    model: "@cf/cloudflare/clef-flash",
    minConfidence: 0.7,
    maxJobsPerRun: 100,
  },
  ingest: {
    countries: ["US"],
    roleTypes: "all",
    defaultUiRoleFilter: ["internship", "coop", "fellowship"],
    defaultUiState: "",
    maxJobsPerCompany: 5000,
    maxDetailFetchesPerCompany: 200,
    detailRefreshDays: 14,
    detailRefreshQuotaFraction: 0.15,
    maxDetailRetryAttempts: 3,
    staleRunMinutes: 30,
  },

  /**
   * Outbound HTTP defaults for polite scraping.
   */
  http: {
    userAgent:
      "AeroSearchOH/0.1 (+https://github.com/noah/job-board; research internship aggregator)",
    timeoutMs: 15_000,
    maxConcurrencyPerCompany: 4,
    retryAttempts: 2,
    retryBaseDelayMs: 500,
    pageDelayMs: 150,
  },
};
