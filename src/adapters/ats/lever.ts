import type { CompanyConfig } from "../../shared/types/company.ts";
import type { RawJobDetail, RawJobSummary } from "../../shared/types/domain.ts";
import { asFiniteNumber, asNonEmptyString, isRecord } from "../../shared/json.ts";
import { mapPayPeriod } from "./normalize.ts";
import type { JobBoardAdapter, ScrapeContext } from "./types.ts";

interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number;
  categories?: {
    commitment?: string;
    department?: string;
    location?: string;
    allLocations?: string[];
  };
  workplaceType?: string;
  salaryRange?: {
    min?: number;
    max?: number;
    currency?: string;
    interval?: string;
  };
  description?: string;
  descriptionPlain?: string;
  lists?: Array<{ text?: string; content?: string }>;
  additional?: string;
}

function parseLeverDetail(
  summary: RawJobSummary,
  rawSummary: Record<string, unknown>
): RawJobDetail {
  const lists = Array.isArray(rawSummary["lists"]) ? rawSummary["lists"].filter(isRecord) : [];
  const listsHtml = lists
    .map(
      (l) => `<h3>${asNonEmptyString(l["text"]) ?? ""}</h3>${asNonEmptyString(l["content"]) ?? ""}`
    )
    .join("\n");
  const descriptionHtml = [
    asNonEmptyString(rawSummary["description"]) ?? "",
    listsHtml,
    asNonEmptyString(rawSummary["additional"]) ?? "",
  ]
    .filter(Boolean)
    .join("\n");
  const cats = isRecord(rawSummary["categories"]) ? rawSummary["categories"] : undefined;
  const sr = isRecord(rawSummary["salaryRange"]) ? rawSummary["salaryRange"] : undefined;

  return {
    ...summary,
    department: summary.department ?? asNonEmptyString(cats?.["department"]),
    employmentType: summary.employmentType ?? asNonEmptyString(cats?.["commitment"]),
    workModeHint: summary.workModeHint ?? asNonEmptyString(rawSummary["workplaceType"]),
    descriptionHtml: descriptionHtml || undefined,
    descriptionText: asNonEmptyString(rawSummary["descriptionPlain"]),
    payMin: asFiniteNumber(sr?.["min"]),
    payMax: asFiniteNumber(sr?.["max"]),
    payCurrency: asNonEmptyString(sr?.["currency"]),
    payPeriod: mapPayPeriod(sr?.["interval"]),
  };
}

export const leverAdapter: JobBoardAdapter = {
  type: "lever",

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<RawJobSummary[]> {
    if (company.adapter.type !== "lever") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const { site } = company.adapter;
    const url = `https://api.lever.co/v0/postings/${encodeURIComponent(site)}?mode=json`;
    const postings = await ctx.fetchJson<LeverPosting[]>(url);
    if (!Array.isArray(postings)) {
      throw new Error(`Unexpected non-array response from Lever for ${company.slug}`);
    }

    ctx.log("info", "lever fetched", { count: postings.length, site });

    return postings.map((job) => {
      const locationHints = new Set<string>();
      if (job.categories?.location) locationHints.add(job.categories.location);
      for (const loc of job.categories?.allLocations ?? []) {
        if (loc) locationHints.add(loc);
      }

      return {
        externalId: job.id,
        title: job.text,
        sourceUrl: job.hostedUrl,
        applyUrl: job.applyUrl ?? job.hostedUrl,
        department: job.categories?.department,
        locationHints: [...locationHints],
        postedAt: job.createdAt ? new Date(job.createdAt).toISOString() : undefined,
        employmentType: job.categories?.commitment,
        workModeHint: job.workplaceType,
        raw: job,
      };
    });
  },

  fetchJobDetail(
    _ctx: ScrapeContext,
    _company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail> {
    return Promise.resolve(parseLeverDetail(summary, summary.raw as Record<string, unknown>));
  },

  parseRawPayload(summary: RawJobSummary, rawSummary: Record<string, unknown>): RawJobDetail {
    return parseLeverDetail(summary, rawSummary);
  },
};
