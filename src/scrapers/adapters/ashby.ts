import type { CompanyConfig } from "../../config/companies/schema.ts";
import type { PayPeriod, RawJobDetail, RawJobSummary } from "../../types/domain.ts";
import type { JobBoardAdapter, ScrapeContext } from "../types.ts";

interface AshbyJob {
  id: string;
  title: string;
  department?: string;
  team?: string;
  employmentType?: string;
  location?: string;
  secondaryLocations?: Array<{
    location?: string;
    address?: { addressLocality?: string; addressRegion?: string; addressCountry?: string };
  }>;
  publishedAt?: string;
  isListed?: boolean;
  isRemote?: boolean;
  workplaceType?: string;
  address?: {
    postalAddress?: {
      addressLocality?: string;
      addressRegion?: string;
      addressCountry?: string;
    };
  };
  jobUrl: string;
  applyUrl?: string;
  descriptionHtml?: string;
  descriptionPlain?: string;
  compensation?: {
    summaryComponents?: Array<{
      compensationType?: string;
      minValue?: number;
      maxValue?: number;
      currencyCode?: string;
      interval?: string;
    }>;
  };
}

interface AshbyResponse {
  jobs?: AshbyJob[];
}

export const ashbyAdapter: JobBoardAdapter = {
  type: "ashby",

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<RawJobSummary[]> {
    if (company.adapter.type !== "ashby") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const { boardName, includeCompensation } = company.adapter;
    const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(boardName)}${includeCompensation ? "?includeCompensation=true" : ""}`;
    const data = await ctx.fetchJson<AshbyResponse>(url);
    const jobs = (data.jobs ?? []).filter((j) => j.isListed !== false);

    ctx.log("info", "ashby fetched", { count: jobs.length, boardName });

    return jobs.map((job) => {
      const locationHints = new Set<string>();
      const postal = job.address?.postalAddress;
      if (postal?.addressLocality && postal.addressRegion) {
        locationHints.add(
          [postal.addressLocality, postal.addressRegion, postal.addressCountry]
            .filter(Boolean)
            .join(", ")
        );
      } else if (job.location) {
        locationHints.add(job.location);
      }

      for (const sec of job.secondaryLocations ?? []) {
        if (sec.address?.addressLocality && sec.address.addressRegion) {
          locationHints.add(
            [sec.address.addressLocality, sec.address.addressRegion, sec.address.addressCountry]
              .filter(Boolean)
              .join(", ")
          );
        } else if (sec.location) {
          locationHints.add(sec.location);
        }
      }

      const workModeHint = job.workplaceType ?? (job.isRemote ? "remote" : undefined);

      return {
        externalId: job.id,
        title: job.title,
        sourceUrl: job.jobUrl,
        applyUrl: job.applyUrl ?? job.jobUrl,
        department: job.department ?? job.team,
        locationHints: [...locationHints],
        postedAt: job.publishedAt,
        employmentType: job.employmentType,
        workModeHint,
        raw: job,
      };
    });
  },

  fetchJobDetail(
    _ctx: ScrapeContext,
    _company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail> {
    const raw = summary.raw as AshbyJob;
    const components = raw.compensation?.summaryComponents ?? [];
    const comp =
      components.find((c) => {
        const t = c.compensationType?.toLowerCase() ?? "";
        return t === "salary" || t === "hourly" || Boolean(c.interval);
      }) ?? components[0];
    let payPeriod: PayPeriod = "unspecified";
    if (comp?.interval) {
      const iv = comp.interval.toLowerCase();
      if (iv.includes("hour")) payPeriod = "hourly";
      else if (iv.includes("month")) payPeriod = "monthly";
      else if (iv.includes("year")) payPeriod = "annual";
    }
    return Promise.resolve({
      ...summary,
      descriptionHtml: raw.descriptionHtml,
      descriptionText: raw.descriptionPlain,
      payMin: comp?.minValue,
      payMax: comp?.maxValue,
      payCurrency: comp?.currencyCode,
      payPeriod,
    });
  },
};
