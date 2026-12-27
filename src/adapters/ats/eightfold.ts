import type { CompanyConfig } from "../../shared/types/company.ts";
import type { RawJobDetail, RawJobSummary } from "../../shared/types/domain.ts";
import { asNonEmptyString, isRecord } from "../../shared/json.ts";
import { HttpError } from "../http/client.ts";
import { extractArrayLocationStrings, mergeLocationHints } from "./normalize.ts";
import type { JobBoardAdapter, ListJobsResult, ScrapeContext } from "./types.ts";

interface EightfoldPosition {
  id: number | string;
  displayJobId?: string;
  atsJobId?: string;
  name: string;
  locations?: string[];
  standardizedLocations?: string[];
  postedTs?: number;
  creationTs?: number;
  department?: string;
  workLocationOption?: string;
  positionUrl?: string;
  jobDescription?: string;
}

interface EightfoldResponse {
  status?: number;
  data?: {
    positions?: EightfoldPosition[];
    count?: number;
  };
}

interface EightfoldDetailResponse {
  status?: number;
  data?: EightfoldPosition;
}

export const eightfoldAdapter: JobBoardAdapter = {
  type: "eightfold",
  needsExternalDetail: (company) =>
    company.adapter.type === "eightfold" && company.adapter.fetchDetails,

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<ListJobsResult> {
    if (company.adapter.type !== "eightfold") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const cfg = company.adapter;
    const delayMs = cfg.pageDelayMs;
    const summaries: RawJobSummary[] = [];
    const seenIds = new Set<string>();
    let total = Number.POSITIVE_INFINITY;
    let rawCount = 0;
    let truncated = false;
    let truncationReason: string | undefined;

    for (let page = 0; page < cfg.maxPages; page++) {
      const start = page * cfg.pageSize;
      if (start >= total) break;

      const params = new URLSearchParams({
        domain: cfg.domain,
        query: "",
        location: cfg.location,
        start: String(start),
        sort_by: "timestamp",
      });
      const url = `${cfg.origin}/api/pcsx/search?${params.toString()}`;

      let data: EightfoldResponse;
      try {
        data = await ctx.fetchJson<EightfoldResponse>(url);
      } catch (err) {
        if (summaries.length > 0) {
          truncated = true;
          truncationReason =
            err instanceof HttpError
              ? `Rate-limited/stopped at offset ${start} (HTTP ${err.status})`
              : `Stopped at offset ${start}: ${err instanceof Error ? err.message : String(err)}`;
          ctx.log("warn", "eightfold partial fetch preserved", {
            fetched: summaries.length,
            total,
            reason: truncationReason,
          });
          break;
        }
        throw err;
      }

      if (typeof data.data?.count === "number") total = data.data.count;

      const positions = data.data?.positions ?? [];
      if (positions.length === 0) break;
      rawCount += positions.length;

      for (const pos of positions) {
        const externalId = String(pos.atsJobId ?? pos.displayJobId ?? pos.id);
        if (seenIds.has(externalId)) continue;
        seenIds.add(externalId);

        const sourceUrl = pos.positionUrl
          ? new URL(pos.positionUrl, cfg.origin).toString()
          : `${cfg.origin}/careers?pid=${encodeURIComponent(String(pos.id))}`;
        const locationHints =
          pos.standardizedLocations && pos.standardizedLocations.length > 0
            ? pos.standardizedLocations
            : (pos.locations ?? []);

        summaries.push({
          externalId,
          title: pos.name,
          sourceUrl,
          applyUrl: sourceUrl,
          department: pos.department,
          locationHints,
          postedAt: pos.postedTs
            ? String(pos.postedTs)
            : pos.creationTs
              ? String(pos.creationTs)
              : undefined,
          updatedAt: pos.postedTs
            ? String(pos.postedTs)
            : pos.creationTs
              ? String(pos.creationTs)
              : undefined,
          workModeHint: pos.workLocationOption,
          raw: pos,
        });
      }

      if (positions.length < cfg.pageSize) break;
      await ctx.sleep(delayMs);
    }

    if (!truncated && rawCount < total && total < Number.POSITIVE_INFINITY) {
      truncated = true;
      truncationReason = `Reached maxPages (${cfg.maxPages}); fetched ${rawCount} of ${total}`;
    }

    ctx.log("info", "eightfold fetched", { count: summaries.length, total, truncated });
    return { jobs: summaries, truncated, truncationReason };
  },

  async fetchJobDetail(
    ctx: ScrapeContext,
    company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail> {
    if (company.adapter.type !== "eightfold") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const raw = summary.raw as EightfoldPosition;
    if (!company.adapter.fetchDetails || raw.jobDescription) {
      return {
        ...summary,
        descriptionHtml: raw.jobDescription,
      };
    }

    const { origin, domain } = company.adapter;
    const params = new URLSearchParams({
      position_id: String(raw.id),
      domain,
      hl: "en",
    });
    const detailUrl = `${origin}/api/pcsx/position_details?${params.toString()}`;
    await ctx.sleep(300);
    const data = await ctx.fetchJson<EightfoldDetailResponse>(detailUrl);
    const d = data.data;
    if (!d) return summary;

    const locationHints =
      d.standardizedLocations && d.standardizedLocations.length > 0
        ? d.standardizedLocations
        : d.locations && d.locations.length > 0
          ? d.locations
          : summary.locationHints;

    return {
      ...summary,
      title: d.name || summary.title,
      department: d.department ?? summary.department,
      locationHints,
      postedAt: d.postedTs
        ? String(d.postedTs)
        : d.creationTs
          ? String(d.creationTs)
          : summary.postedAt,
      workModeHint: d.workLocationOption ?? summary.workModeHint,
      descriptionHtml: d.jobDescription,
      rawDetail: data,
    };
  },

  parseRawPayload(
    summary: RawJobSummary,
    rawSummary: Record<string, unknown>,
    rawDetail: Record<string, unknown>
  ): RawJobDetail {
    const d = isRecord(rawDetail["data"]) ? rawDetail["data"] : undefined;
    const locationHints = mergeLocationHints(
      summary.locationHints,
      extractArrayLocationStrings(d?.["standardizedLocations"]),
      extractArrayLocationStrings(d?.["locations"]),
      extractArrayLocationStrings(rawSummary["standardizedLocations"]),
      extractArrayLocationStrings(rawSummary["locations"])
    );
    return {
      ...summary,
      department:
        summary.department ??
        asNonEmptyString(d?.["department"]) ??
        asNonEmptyString(rawSummary["department"]),
      locationHints,
      workModeHint:
        summary.workModeHint ??
        asNonEmptyString(d?.["workLocationOption"]) ??
        asNonEmptyString(rawSummary["workLocationOption"]),
      descriptionHtml:
        asNonEmptyString(d?.["jobDescription"]) ?? asNonEmptyString(rawSummary["jobDescription"]),
    };
  },
};
