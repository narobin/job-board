import type { CompanyConfig } from "../../shared/types/company.ts";
import type { RawJobDetail, RawJobSummary } from "../../shared/types/domain.ts";
import { asNonEmptyString, isRecord } from "../../shared/json.ts";
import { mergeLocationHints } from "./normalize.ts";
import type { JobBoardAdapter, ScrapeContext } from "./types.ts";

interface GreenhouseResponse {
  jobs?: Array<{
    id: number;
    title: string;
    absolute_url: string;
    updated_at?: string;
    first_published?: string;
    content?: string;
    location?: { name?: string };
    departments?: Array<{ name?: string }>;
    offices?: Array<{ name?: string; location?: string }>;
    metadata?: Array<{ name?: string; value?: unknown }>;
  }>;
}

export const greenhouseAdapter: JobBoardAdapter = {
  type: "greenhouse",
  needsExternalDetail: (company) =>
    company.adapter.type === "greenhouse" && !company.adapter.includeContent,

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<RawJobSummary[]> {
    if (company.adapter.type !== "greenhouse") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const { boardToken, includeContent } = company.adapter;
    const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(boardToken)}/jobs${includeContent ? "?content=true" : ""}`;
    const data = await ctx.fetchJson<GreenhouseResponse>(url);
    const jobs = data.jobs ?? [];

    ctx.log("info", "greenhouse fetched", { count: jobs.length, boardToken });

    return jobs.map((job) => {
      const locationHints = new Set<string>();
      if (job.location?.name) locationHints.add(job.location.name);
      for (const office of job.offices ?? []) {
        if (office.location) locationHints.add(office.location);
        else if (office.name) locationHints.add(office.name);
      }

      return {
        externalId: String(job.id),
        title: job.title,
        sourceUrl: job.absolute_url,
        applyUrl: job.absolute_url,
        department: job.departments?.[0]?.name,
        locationHints: [...locationHints],
        postedAt: job.first_published ?? job.updated_at,
        updatedAt: job.updated_at ?? job.first_published,
        raw: job,
      };
    });
  },

  async fetchJobDetail(
    ctx: ScrapeContext,
    company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail> {
    if (company.adapter.type !== "greenhouse") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const raw = summary.raw as { content?: string };
    if (raw.content) {
      return {
        ...summary,
        descriptionHtml: raw.content,
      };
    }

    const detailUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(company.adapter.boardToken)}/jobs/${encodeURIComponent(summary.externalId)}`;
    const detail = await ctx.fetchJson<{
      content?: string;
      absolute_url?: string;
      location?: { name?: string };
      offices?: Array<{ name?: string; location?: string }>;
      departments?: Array<{ name?: string }>;
      updated_at?: string;
    }>(detailUrl);

    const locationHints = new Set<string>(summary.locationHints ?? []);
    if (detail.location?.name) locationHints.add(detail.location.name);
    for (const office of detail.offices ?? []) {
      if (office.location) locationHints.add(office.location);
      else if (office.name) locationHints.add(office.name);
    }

    return {
      ...summary,
      department: summary.department ?? detail.departments?.[0]?.name,
      locationHints: [...locationHints],
      updatedAt: detail.updated_at ?? summary.updatedAt,
      descriptionHtml: detail.content,
      rawDetail: detail,
    };
  },

  parseRawPayload(
    summary: RawJobSummary,
    rawSummary: Record<string, unknown>,
    rawDetail: Record<string, unknown>
  ): RawJobDetail {
    const depts = Array.isArray(rawSummary["departments"])
      ? rawSummary["departments"]
      : Array.isArray(rawDetail["departments"])
        ? rawDetail["departments"]
        : [];
    const firstDept = isRecord(depts[0]) ? asNonEmptyString(depts[0]["name"]) : undefined;
    const sumLoc = isRecord(rawSummary["location"]) ? rawSummary["location"] : undefined;
    const detLoc = isRecord(rawDetail["location"]) ? rawDetail["location"] : undefined;
    return {
      ...summary,
      department: summary.department ?? firstDept,
      locationHints: mergeLocationHints(summary.locationHints, [
        asNonEmptyString(sumLoc?.["name"]),
        asNonEmptyString(detLoc?.["name"]),
      ]),
      descriptionHtml:
        asNonEmptyString(rawDetail["content"]) ?? asNonEmptyString(rawSummary["content"]),
    };
  },
};
