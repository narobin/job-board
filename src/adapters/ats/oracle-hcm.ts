import { APP_CONFIG } from "../../config/app.config.ts";
import type { CompanyConfig } from "../../shared/types/company.ts";
import type { RawJobDetail, RawJobSummary } from "../../shared/types/domain.ts";
import { asNonEmptyString } from "../../shared/json.ts";
import { HttpError } from "../http/client.ts";
import { extractArrayLocationStrings, mergeLocationHints } from "./normalize.ts";
import type { JobBoardAdapter, ListJobsResult, ScrapeContext } from "./types.ts";

interface OracleReq {
  Id: string;
  Title: string;
  PrimaryLocation?: string;
  PrimaryLocationCountry?: string;
  PostedDate?: string;
  ExternalPostedStartDate?: string;
  ExternalPostedEndDate?: string;
  ShortDescriptionStr?: string;
  ExternalDescriptionStr?: string;
  ExternalQualificationsStr?: string;
  WorkplaceType?: string;
  JobFamily?: string;
  JobSchedule?: string;
  RequisitionType?: string;
  secondaryLocations?: Array<{ Name?: string }>;
}

interface OracleListResponse {
  items?: Array<{
    TotalJobsCount?: number;
    requisitionList?: OracleReq[];
  }>;
}

interface OracleDetailResponse {
  items?: OracleReq[];
}

export const oracleHcmAdapter: JobBoardAdapter = {
  type: "oracle_hcm",
  needsExternalDetail: (company) =>
    company.adapter.type === "oracle_hcm" && company.adapter.fetchDetails,

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<ListJobsResult> {
    if (company.adapter.type !== "oracle_hcm") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const { host, siteNumber, pageSize, maxPages, locationId } = company.adapter;
    const summaries: RawJobSummary[] = [];
    const seenIds = new Set<string>();
    let total = Number.POSITIVE_INFINITY;
    let rawCount = 0;
    let truncated = false;
    let truncationReason: string | undefined;

    for (let page = 0; page < maxPages; page++) {
      const offset = page * pageSize;
      if (offset >= total) break;

      const finderParts = [
        `siteNumber=${encodeURIComponent(siteNumber)}`,
        "facetsList=LOCATIONS%3BWORK_LOCATIONS%3BWORKPLACE_TYPES%3BTITLES%3BCATEGORIES",
        `limit=${pageSize}`,
        `offset=${offset}`,
      ];
      if (locationId) finderParts.push(`locationId=${encodeURIComponent(locationId)}`);

      const url = `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;${finderParts.join(",")}`;

      let data: OracleListResponse;
      try {
        data = await ctx.fetchJson<OracleListResponse>(url);
      } catch (err) {
        if (summaries.length > 0) {
          truncated = true;
          truncationReason =
            err instanceof HttpError
              ? `Rate-limited/stopped at offset ${offset} (HTTP ${err.status})`
              : `Stopped at offset ${offset}: ${err instanceof Error ? err.message : String(err)}`;
          ctx.log("warn", "oracle_hcm partial fetch preserved", {
            fetched: summaries.length,
            total,
            reason: truncationReason,
          });
          break;
        }
        throw err;
      }

      const container = data.items?.[0];
      if (!container) break;
      if (typeof container.TotalJobsCount === "number") total = container.TotalJobsCount;

      const reqs = container.requisitionList ?? [];
      if (reqs.length === 0) break;
      rawCount += reqs.length;

      for (const req of reqs) {
        if (seenIds.has(req.Id)) continue;
        seenIds.add(req.Id);
        const locationHints = new Set<string>();
        if (req.PrimaryLocation) locationHints.add(req.PrimaryLocation);
        for (const sec of req.secondaryLocations ?? []) {
          if (sec.Name) locationHints.add(sec.Name);
        }
        const sourceUrl = `https://${host}/hcmUI/CandidateExperience/${company.adapter.lang}/sites/${siteNumber}/job/${encodeURIComponent(req.Id)}`;
        summaries.push({
          externalId: req.Id,
          title: req.Title,
          sourceUrl,
          applyUrl: sourceUrl,
          department: req.JobFamily,
          locationHints: [...locationHints],
          postedAt: req.PostedDate ?? req.ExternalPostedStartDate,
          updatedAt: req.PostedDate ?? req.ExternalPostedStartDate,
          employmentType: req.JobSchedule,
          workModeHint: req.WorkplaceType,
          raw: req,
        });
      }

      if (reqs.length < pageSize) break;
      await ctx.sleep(APP_CONFIG.http.pageDelayMs);
    }

    if (!truncated && rawCount < total && total < Number.POSITIVE_INFINITY) {
      truncated = true;
      truncationReason = `Reached maxPages (${maxPages}); fetched ${rawCount} of ${total}`;
    }

    ctx.log("info", "oracle_hcm fetched", { count: summaries.length, total, truncated });
    return { jobs: summaries, truncated, truncationReason };
  },

  async fetchJobDetail(
    ctx: ScrapeContext,
    company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail> {
    if (company.adapter.type !== "oracle_hcm") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const raw = summary.raw as OracleReq;
    if (!company.adapter.fetchDetails) {
      return {
        ...summary,
        descriptionText: raw.ShortDescriptionStr,
      };
    }

    const { host, siteNumber } = company.adapter;
    const url = `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?onlyData=true&finder=ById;Id=%22${encodeURIComponent(summary.externalId)}%22,siteNumber=${encodeURIComponent(siteNumber)}`;
    const data = await ctx.fetchJson<OracleDetailResponse>(url);
    const detail = data.items?.[0];
    if (!detail) return { ...summary, descriptionText: raw.ShortDescriptionStr };

    const locationHints = new Set<string>(summary.locationHints ?? []);
    if (detail.PrimaryLocation) locationHints.add(detail.PrimaryLocation);
    for (const sec of detail.secondaryLocations ?? []) {
      if (sec.Name) locationHints.add(sec.Name);
    }

    return {
      ...summary,
      locationHints: [...locationHints],
      workModeHint: detail.WorkplaceType ?? summary.workModeHint,
      postedAt: detail.ExternalPostedStartDate ?? summary.postedAt,
      expiresAt: detail.ExternalPostedEndDate ?? summary.expiresAt,
      employmentType: detail.JobSchedule ?? summary.employmentType,
      descriptionHtml: detail.ExternalDescriptionStr ?? raw.ShortDescriptionStr,
      qualificationsHtml: detail.ExternalQualificationsStr,
      rawDetail: detail,
    };
  },

  parseRawPayload(
    summary: RawJobSummary,
    rawSummary: Record<string, unknown>,
    rawDetail: Record<string, unknown>
  ): RawJobDetail {
    const locationHints = mergeLocationHints(
      summary.locationHints,
      [
        asNonEmptyString(rawSummary["PrimaryLocation"]),
        asNonEmptyString(rawDetail["PrimaryLocation"]),
      ],
      extractArrayLocationStrings(rawSummary["secondaryLocations"]),
      extractArrayLocationStrings(rawDetail["secondaryLocations"])
    );
    const descriptionHtml = asNonEmptyString(rawDetail["ExternalDescriptionStr"]);
    return {
      ...summary,
      department: summary.department ?? asNonEmptyString(rawSummary["JobFamily"]),
      locationHints,
      employmentType:
        summary.employmentType ??
        asNonEmptyString(rawDetail["JobSchedule"]) ??
        asNonEmptyString(rawSummary["JobSchedule"]),
      workModeHint:
        summary.workModeHint ??
        asNonEmptyString(rawDetail["WorkplaceType"]) ??
        asNonEmptyString(rawSummary["WorkplaceType"]),
      descriptionHtml,
      descriptionText: descriptionHtml
        ? undefined
        : asNonEmptyString(rawSummary["ShortDescriptionStr"]),
      qualificationsHtml: asNonEmptyString(rawDetail["ExternalQualificationsStr"]),
    };
  },
};
