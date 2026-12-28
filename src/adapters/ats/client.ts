import type { AppConfig } from "../../shared/config.ts";
import type { CompanyConfig } from "../../shared/types/company.ts";
import type { AtsClient, Clock, Logger } from "../../shared/types/deps.ts";
import type { ListJobsResult, RawJobDetail, RawJobSummary } from "../../shared/types/domain.ts";
import { createHostThrottle, createScrapeContext, type HostThrottle } from "../http/client.ts";
import { getAdapter } from "./registry.ts";
import type { ScrapeCredentials } from "./types.ts";

function normalizeListResult(raw: RawJobSummary[] | ListJobsResult): ListJobsResult {
  if (Array.isArray(raw)) return { jobs: raw, truncated: false };
  return raw;
}

const sharedThrottles = new Map<string, HostThrottle>();

export function resolveThrottleKey(company: Pick<CompanyConfig, "slug" | "adapter">): string {
  return company.adapter.type === "workday" ? "workday" : company.slug;
}

export function getSharedThrottle(key: string): HostThrottle {
  let throttle = sharedThrottles.get(key);
  if (!throttle) {
    throttle = createHostThrottle();
    sharedThrottles.set(key, throttle);
  }
  return throttle;
}

export function createAtsClient(
  credentials: ScrapeCredentials,
  options: { http: AppConfig["http"]; logger?: Logger | undefined; clock?: Clock | undefined }
): AtsClient {
  const ctxFor = (company: CompanyConfig) =>
    createScrapeContext(credentials, company.slug, {
      http: options.http,
      timeoutMs: company.timeoutMs,
      logger: options.logger,
      clock: options.clock,
      throttle: getSharedThrottle(resolveThrottleKey(company)),
    });

  return {
    async listJobs(company: CompanyConfig): Promise<ListJobsResult> {
      const adapter = getAdapter(company.adapter.type);
      const raw = await adapter.listJobs(ctxFor(company), company);
      return normalizeListResult(raw);
    },
    needsExternalDetail(company: CompanyConfig): boolean {
      const adapter = getAdapter(company.adapter.type);
      return Boolean(adapter.fetchJobDetail && adapter.needsExternalDetail?.(company));
    },
    hasDetailFetcher(company: CompanyConfig): boolean {
      return "fetchJobDetail" in getAdapter(company.adapter.type);
    },
    async fetchJobDetail(company: CompanyConfig, summary: RawJobSummary): Promise<RawJobDetail> {
      const adapter = getAdapter(company.adapter.type);
      if (!adapter.fetchJobDetail) return summary;
      return adapter.fetchJobDetail(ctxFor(company), company, summary);
    },
    parseRawPayload(
      company: CompanyConfig,
      summary: RawJobSummary,
      rawSummary: Record<string, unknown>,
      rawDetail: Record<string, unknown>
    ): RawJobDetail {
      const adapter = getAdapter(company.adapter.type);
      return adapter.parseRawPayload(summary, rawSummary, rawDetail);
    },
  };
}
