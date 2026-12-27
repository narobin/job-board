import type { CompanyConfig } from "../../shared/types/company.ts";
import type { RawJobDetail, RawJobSummary } from "../../shared/types/domain.ts";
import { asFiniteNumber, asNonEmptyString, isRecord } from "../../shared/json.ts";
import { mapPayPeriod, mergeLocationHints } from "./normalize.ts";
import type { JobBoardAdapter, ScrapeContext } from "./types.ts";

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

function parseAshbyDetail(
  summary: RawJobSummary,
  rawSummary: Record<string, unknown>
): RawJobDetail {
  const compensation = isRecord(rawSummary["compensation"])
    ? rawSummary["compensation"]
    : undefined;
  const components = Array.isArray(compensation?.["summaryComponents"])
    ? compensation["summaryComponents"].filter(isRecord)
    : [];
  const comp =
    components.find((c) => {
      const t = asNonEmptyString(c["compensationType"])?.toLowerCase() ?? "";
      return t === "salary" || t === "hourly" || c["interval"] !== undefined;
    }) ?? components[0];
  const locationHints = mergeLocationHints(summary.locationHints, [
    asNonEmptyString(rawSummary["location"]),
  ]);
  return {
    ...summary,
    department:
      summary.department ??
      asNonEmptyString(rawSummary["department"]) ??
      asNonEmptyString(rawSummary["team"]),
    locationHints,
    employmentType: summary.employmentType ?? asNonEmptyString(rawSummary["employmentType"]),
    workModeHint:
      summary.workModeHint ??
      asNonEmptyString(rawSummary["workplaceType"]) ??
      (rawSummary["isRemote"] === true ? "remote" : undefined),
    descriptionHtml: asNonEmptyString(rawSummary["descriptionHtml"]),
    descriptionText: asNonEmptyString(rawSummary["descriptionPlain"]),
    payMin: asFiniteNumber(comp?.["minValue"]),
    payMax: asFiniteNumber(comp?.["maxValue"]),
    payCurrency: asNonEmptyString(comp?.["currencyCode"]),
    payPeriod: mapPayPeriod(comp?.["interval"]),
  };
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
    return Promise.resolve(parseAshbyDetail(summary, summary.raw as Record<string, unknown>));
  },

  parseRawPayload(summary: RawJobSummary, rawSummary: Record<string, unknown>): RawJobDetail {
    return parseAshbyDetail(summary, rawSummary);
  },
};
