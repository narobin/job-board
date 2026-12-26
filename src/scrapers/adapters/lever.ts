import type { CompanyConfig } from "../../config/companies/schema.ts";
import type { RawJobDetail, RawJobSummary } from "../../types/domain.ts";
import type { JobBoardAdapter, ScrapeContext } from "../types.ts";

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
    const raw = summary.raw as LeverPosting;
    const listsHtml = (raw.lists ?? [])
      .map((l) => `<h3>${l.text ?? ""}</h3>${l.content ?? ""}`)
      .join("\n");
    const sr = raw.salaryRange;
    const iv = sr?.interval?.toLowerCase() ?? "";
    const payPeriod = iv.includes("hour")
      ? "hourly"
      : iv.includes("month")
        ? "monthly"
        : iv.includes("year") || iv.includes("ann")
          ? "annual"
          : "unspecified";
    return Promise.resolve({
      ...summary,
      descriptionHtml: [raw.description ?? "", listsHtml, raw.additional ?? ""]
        .filter(Boolean)
        .join("\n"),
      descriptionText: raw.descriptionPlain,
      payMin: sr?.min,
      payMax: sr?.max,
      payCurrency: sr?.currency,
      payPeriod,
    });
  },
};
