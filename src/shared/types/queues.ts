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

export type WorkerQueueMessage = ScrapeQueueMessage | EnrichQueueMessage;
