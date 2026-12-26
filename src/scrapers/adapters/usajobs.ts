import { APP_CONFIG } from "../../config/app.config.ts";
import type { CompanyConfig } from "../../config/companies/schema.ts";
import type { PayPeriod, RawJobDetail, RawJobSummary } from "../../types/domain.ts";
import { HttpError } from "../http.ts";
import type { JobBoardAdapter, ListJobsResult, ScrapeContext } from "../types.ts";

interface UsaJobsSearchResponse {
  SearchResult?: {
    SearchResultCountAll?: number;
    SearchResultItems?: Array<{
      MatchedObjectId: string;
      MatchedObjectDescriptor?: {
        PositionID?: string;
        PositionTitle: string;
        PositionURI: string;
        ApplyURI?: string[];
        OrganizationName?: string;
        DepartmentName?: string;
        PositionLocation?: Array<{ LocationName?: string }>;
        PositionLocationDisplay?: string;
        PublicationStartDate?: string;
        ApplicationCloseDate?: string;
        PositionSchedule?: Array<{ Name?: string }>;
        PositionRemuneration?: Array<{
          MinimumRange?: string;
          MaximumRange?: string;
          RateIntervalCode?: string;
        }>;
        QualificationSummary?: string;
        UserArea?: {
          Details?: {
            JobSummary?: string;
            MajorDuties?: string[];
            SecurityClearance?: string;
            TeleworkEligible?: boolean;
          };
        };
      };
    }>;
  };
}

function mapRateInterval(code: string | undefined): PayPeriod {
  if (!code) return "unspecified";
  const lower = code.toLowerCase();
  if (lower.includes("hour")) return "hourly";
  if (lower.includes("month")) return "monthly";
  if (lower.includes("year") || lower.includes("ann")) return "annual";
  return "unspecified";
}

export const usajobsAdapter: JobBoardAdapter = {
  type: "usajobs",

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<ListJobsResult> {
    if (company.adapter.type !== "usajobs") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const apiKey = ctx.env.USAJOBS_API_KEY;
    if (!apiKey) {
      throw new Error(
        `Missing USAJOBS_API_KEY secret required for ${company.slug}. Add it to .dev.vars or Worker secrets.`
      );
    }

    const cfg = company.adapter;
    const headers = {
      "Authorization-Key": apiKey,
      "User-Agent": ctx.env.USAJOBS_USER_AGENT ?? APP_CONFIG.http.userAgent,
    };

    const summaries: RawJobSummary[] = [];
    const seen = new Set<string>();
    let total = Number.POSITIVE_INFINITY;
    let rawCount = 0;
    let truncated = false;
    let truncationReason: string | undefined;

    for (let page = 1; page <= cfg.maxPages; page++) {
      const params = new URLSearchParams({
        ResultsPerPage: String(cfg.resultsPerPage),
        Page: String(page),
      });
      if (cfg.keywords.length > 0) params.set("Keyword", cfg.keywords.join(" "));
      if (cfg.organizationCodes.length > 0) {
        params.set("Organization", cfg.organizationCodes.join(";"));
      }
      if (cfg.locationName) params.set("LocationName", cfg.locationName);
      if (cfg.hiringPath) params.set("HiringPath", cfg.hiringPath);

      const url = `https://data.usajobs.gov/api/search?${params.toString()}`;
      let data: UsaJobsSearchResponse;
      try {
        data = await ctx.fetchJson<UsaJobsSearchResponse>(url, { headers });
      } catch (err) {
        if (summaries.length > 0) {
          truncated = true;
          truncationReason =
            err instanceof HttpError
              ? `Rate-limited/stopped at page ${page} (HTTP ${err.status})`
              : `Stopped at page ${page}: ${err instanceof Error ? err.message : String(err)}`;
          ctx.log("warn", "usajobs partial fetch preserved", {
            fetched: summaries.length,
            total,
            reason: truncationReason,
          });
          break;
        }
        throw err;
      }

      if (typeof data.SearchResult?.SearchResultCountAll === "number") {
        total = data.SearchResult.SearchResultCountAll;
      }
      const items = data.SearchResult?.SearchResultItems ?? [];
      if (items.length === 0) break;
      rawCount += items.length;

      for (const item of items) {
        const d = item.MatchedObjectDescriptor;
        if (!d) continue;
        const externalId = d.PositionID ?? item.MatchedObjectId;
        if (seen.has(externalId)) continue;
        seen.add(externalId);

        const locationHints = (d.PositionLocation ?? [])
          .map((l) => l.LocationName)
          .filter((l): l is string => Boolean(l));
        if (locationHints.length === 0 && d.PositionLocationDisplay) {
          locationHints.push(d.PositionLocationDisplay);
        }

        summaries.push({
          externalId,
          title: d.PositionTitle,
          sourceUrl: d.PositionURI,
          applyUrl: d.ApplyURI?.[0] ?? d.PositionURI,
          department: d.OrganizationName ?? d.DepartmentName,
          locationHints,
          postedAt: d.PublicationStartDate,
          updatedAt: d.PublicationStartDate,
          expiresAt: d.ApplicationCloseDate,
          employmentType: d.PositionSchedule?.[0]?.Name,
          workModeHint: d.UserArea?.Details?.TeleworkEligible ? "hybrid" : undefined,
          raw: d,
        });
      }

      if (items.length < cfg.resultsPerPage) break;
      if (rawCount >= total) break;
      await ctx.sleep(APP_CONFIG.http.pageDelayMs);
    }

    if (!truncated && rawCount < total && total < Number.POSITIVE_INFINITY) {
      truncated = true;
      truncationReason = `Reached maxPages (${cfg.maxPages}); fetched ${rawCount} of ${total}`;
    }

    ctx.log("info", "usajobs fetched", { count: summaries.length, total, truncated });
    return { jobs: summaries, truncated, truncationReason };
  },

  fetchJobDetail(
    _ctx: ScrapeContext,
    _company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail> {
    const d = summary.raw as NonNullable<
      NonNullable<UsaJobsSearchResponse["SearchResult"]>["SearchResultItems"]
    >[number]["MatchedObjectDescriptor"];
    const details = d?.UserArea?.Details;
    const pay = d?.PositionRemuneration?.[0];
    const descParts = [
      details?.JobSummary ?? "",
      details?.MajorDuties?.length ? `\nDuties:\n${details.MajorDuties.join("\n")}` : "",
      details?.SecurityClearance ? `\nSecurity Clearance: ${details.SecurityClearance}` : "",
    ].filter(Boolean);

    return Promise.resolve({
      ...summary,
      descriptionText: descParts.join("\n"),
      qualificationsText: d?.QualificationSummary,
      payMin: pay?.MinimumRange ? Number.parseFloat(pay.MinimumRange) : undefined,
      payMax: pay?.MaximumRange ? Number.parseFloat(pay.MaximumRange) : undefined,
      payCurrency: pay ? "USD" : undefined,
      payPeriod: mapRateInterval(pay?.RateIntervalCode),
    });
  },
};
