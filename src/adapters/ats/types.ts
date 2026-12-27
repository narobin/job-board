import type { AdapterType, CompanyConfig } from "../../shared/types/company.ts";
import type { ListJobsResult, RawJobDetail, RawJobSummary } from "../../shared/types/domain.ts";

export interface ScrapeCredentials {
  usajobsApiKey?: string | undefined;
  usajobsUserAgent?: string | undefined;
}

export interface ScrapeContext {
  credentials: ScrapeCredentials;
  userAgent: string;
  pageDelayMs: number;
  fetchJson: <T>(url: string, init?: RequestInit) => Promise<T>;
  fetchText: (url: string, init?: RequestInit) => Promise<string>;
  sleep: (ms: number) => Promise<void>;
  log: (level: "info" | "warn" | "error", msg: string, meta?: Record<string, unknown>) => void;
}

export type { ListJobsResult };

export interface JobBoardAdapter {
  type: AdapterType;
  needsExternalDetail?: (company: CompanyConfig) => boolean;
  listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<RawJobSummary[] | ListJobsResult>;
  fetchJobDetail?(
    ctx: ScrapeContext,
    company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail>;
  /** Re-normalizes an already-fetched R2 raw payload without issuing HTTP requests. */
  parseRawPayload(
    summary: RawJobSummary,
    rawSummary: Record<string, unknown>,
    rawDetail: Record<string, unknown>
  ): RawJobDetail;
}
