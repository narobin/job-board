export interface AppEnv {
  DB: D1Database;
  RAW_BUCKET: R2Bucket;
  SCRAPE_QUEUE?: Queue<ScrapeQueueMessage>;
  ENRICH_QUEUE?: Queue<EnrichQueueMessage>;
  AI?: Ai;
  ASSETS?: Fetcher;
  ENVIRONMENT: string;
  USAJOBS_API_KEY?: string;
  USAJOBS_USER_AGENT?: string;
}

export interface ScrapeQueueMessage {
  kind: "scrape_company";
  companySlug: string;
  trigger: "cron" | "queue" | "dev";
  enqueuedAt: string;
}

export interface EnrichQueueMessage {
  kind: "enrich_job";
  jobId: number;
  companySlug: string;
  contentHash: string;
  enqueuedAt: string;
}
