import type { AdapterType, CompanyConfig } from "../config/companies/schema.ts";
import type { RawJobDetail, RawJobSummary } from "../types/domain.ts";
import type { AppEnv } from "../types/env.ts";

export interface ScrapeContext {
  env: AppEnv;
  fetchJson: <T>(url: string, init?: RequestInit) => Promise<T>;
  fetchText: (url: string, init?: RequestInit) => Promise<string>;
  sleep: (ms: number) => Promise<void>;
  log: (level: "info" | "warn" | "error", msg: string, meta?: Record<string, unknown>) => void;
}

export interface ListJobsResult {
  jobs: RawJobSummary[];
  /** True if pagination stopped early (e.g. HTTP 429 or maxPages cap). */
  truncated?: boolean | undefined;
  truncationReason?: string | undefined;
}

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
  parseRawPayload?(
    summary: RawJobSummary,
    rawSummary: Record<string, unknown>,
    rawDetail: Record<string, unknown>
  ): RawJobDetail;
}
