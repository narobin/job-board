import { APP_CONFIG } from "../../config/app.config.ts";
import type { CompanyConfig } from "../../shared/types/company.ts";
import type { RawJobDetail, RawJobSummary } from "../../shared/types/domain.ts";
import { asNonEmptyString, isRecord } from "../../shared/json.ts";
import { HttpError } from "../http/client.ts";
import { extractArrayLocationStrings, mergeLocationHints } from "./normalize.ts";
import type { JobBoardAdapter, ListJobsResult, ScrapeContext } from "./types.ts";

interface WorkdayListResponse {
  total?: number;
  jobPostings?: Array<{
    title: string;
    externalPath: string;
    locationsText?: string;
    postedOn?: string;
    timeType?: string;
    bulletFields?: string[];
  }>;
}

interface WorkdayDetailResponse {
  jobPostingInfo?: {
    id?: string;
    title?: string;
    jobDescription?: string;
    location?: string;
    additionalLocations?: string[];
    postedOn?: string;
    startDate?: string;
    endDate?: string;
    timeType?: string;
    externalUrl?: string;
    remoteType?: string;
    jobReqId?: string;
  };
}

const REQ_ID_CANDIDATE_RE = /^[A-Za-z0-9._-]{2,40}$/;

function pickWorkdayExternalId(bulletFields: string[] | undefined, externalPath: string): string {
  const candidate = bulletFields?.[0]?.trim();
  if (candidate && /\d/.test(candidate) && REQ_ID_CANDIDATE_RE.test(candidate)) {
    return candidate;
  }
  return externalPath;
}

export const workdayAdapter: JobBoardAdapter = {
  type: "workday",
  needsExternalDetail: (company) =>
    company.adapter.type === "workday" && company.adapter.fetchDetails,

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<ListJobsResult> {
    if (company.adapter.type !== "workday") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const { host, tenant, site, pageSize, maxPages, appliedFacets } = company.adapter;
    const endpoint = `https://${host}/wday/cxs/${encodeURIComponent(tenant)}/${encodeURIComponent(site)}/jobs`;
    const summaries: RawJobSummary[] = [];
    const seenIds = new Set<string>();
    let total = Number.POSITIVE_INFINITY;
    let rawCount = 0;
    let truncated = false;
    let truncationReason: string | undefined;

    for (let page = 0; page < maxPages; page++) {
      const offset = page * pageSize;
      if (offset >= total) break;

      let data: WorkdayListResponse;
      try {
        data = await ctx.fetchJson<WorkdayListResponse>(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            appliedFacets: appliedFacets ?? {},
            limit: pageSize,
            offset,
            searchText: "",
          }),
        });
      } catch (err) {
        if (summaries.length > 0) {
          truncated = true;
          truncationReason =
            err instanceof HttpError
              ? `Rate-limited/stopped at offset ${offset} (HTTP ${err.status})`
              : `Stopped at offset ${offset}: ${err instanceof Error ? err.message : String(err)}`;
          ctx.log("warn", "workday partial fetch preserved", {
            fetched: summaries.length,
            total,
            reason: truncationReason,
          });
          break;
        }
        throw err;
      }

      if (typeof data.total === "number") total = data.total;
      const postings = data.jobPostings ?? [];
      if (postings.length === 0) break;
      rawCount += postings.length;

      for (const p of postings) {
        const externalId = pickWorkdayExternalId(p.bulletFields, p.externalPath);
        if (seenIds.has(externalId)) continue;
        seenIds.add(externalId);
        const sourceUrl = `https://${host}/${site}${p.externalPath}`;
        summaries.push({
          externalId,
          title: p.title,
          sourceUrl,
          applyUrl: sourceUrl,
          locationHints: p.locationsText ? [p.locationsText] : [],
          postedAt: p.postedOn,
          updatedAt: p.postedOn,
          employmentType: p.timeType,
          raw: p,
        });
      }

      if (postings.length < pageSize) break;
      await ctx.sleep(APP_CONFIG.http.pageDelayMs);
    }

    if (!truncated && rawCount < total && total < Number.POSITIVE_INFINITY) {
      truncated = true;
      truncationReason = `Reached maxPages (${maxPages}); fetched ${rawCount} of ${total}`;
    }

    ctx.log("info", "workday fetched", { count: summaries.length, total, truncated });
    return { jobs: summaries, truncated, truncationReason };
  },

  async fetchJobDetail(
    ctx: ScrapeContext,
    company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail> {
    if (company.adapter.type !== "workday") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    if (!company.adapter.fetchDetails) return summary;

    const raw = summary.raw as { externalPath?: string };
    if (!raw.externalPath) return summary;

    const { host, tenant, site } = company.adapter;
    const detailUrl = `https://${host}/wday/cxs/${encodeURIComponent(tenant)}/${encodeURIComponent(site)}${raw.externalPath}`;
    const data = await ctx.fetchJson<WorkdayDetailResponse>(detailUrl);
    const info = data.jobPostingInfo;
    if (!info) return summary;

    const locationHints = new Set<string>(summary.locationHints ?? []);
    if (info.location) locationHints.add(info.location);
    for (const loc of info.additionalLocations ?? []) {
      if (loc) locationHints.add(loc);
    }

    return {
      ...summary,
      title: info.title ?? summary.title,
      sourceUrl: info.externalUrl ?? summary.sourceUrl,
      applyUrl: info.externalUrl ?? summary.applyUrl,
      locationHints: [...locationHints],
      postedAt: info.startDate ?? info.postedOn ?? summary.postedAt,
      expiresAt: info.endDate,
      employmentType: info.timeType ?? summary.employmentType,
      workModeHint: info.remoteType ?? summary.workModeHint,
      descriptionHtml: info.jobDescription,
      rawDetail: data,
    };
  },

  parseRawPayload(
    summary: RawJobSummary,
    rawSummary: Record<string, unknown>,
    rawDetail: Record<string, unknown>
  ): RawJobDetail {
    const info = isRecord(rawDetail["jobPostingInfo"]) ? rawDetail["jobPostingInfo"] : rawDetail;
    const locationHints = mergeLocationHints(
      summary.locationHints,
      [asNonEmptyString(info["location"]), asNonEmptyString(rawSummary["locationsText"])],
      extractArrayLocationStrings(info["additionalLocations"])
    );
    return {
      ...summary,
      locationHints,
      employmentType:
        summary.employmentType ??
        asNonEmptyString(info["timeType"]) ??
        asNonEmptyString(rawSummary["timeType"]),
      workModeHint: summary.workModeHint ?? asNonEmptyString(info["remoteType"]),
      descriptionHtml: asNonEmptyString(info["jobDescription"]),
    };
  },
};
