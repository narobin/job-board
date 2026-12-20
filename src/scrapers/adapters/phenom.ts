import { APP_CONFIG } from "../../config/app.config.ts";
import type { CompanyConfig } from "../../config/companies/schema.ts";
import type { RawJobDetail, RawJobSummary } from "../../types/domain.ts";
import { HttpError } from "../http.ts";
import type { JobBoardAdapter, ListJobsResult, ScrapeContext } from "../types.ts";

interface PhenomJob {
  jobId?: string;
  reqId?: string;
  title: string;
  category?: string;
  department?: string;
  type?: string;
  postedDate?: string;
  dateCreated?: string;
  cityState?: string;
  city?: string;
  state?: string;
  country?: string;
  location?: string;
  multi_location?: string[];
  descriptionTeaser?: string;
  applyUrl?: string;
  jobUrl?: string;
  ml_skills?: string[];
  workLocation?: string;
}

interface PhenomResponse {
  refineSearch?: {
    status?: number;
    hits?: number;
    totalHits?: number;
    data?: {
      jobs?: PhenomJob[];
    };
  };
}

export const phenomAdapter: JobBoardAdapter = {
  type: "phenom",

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<ListJobsResult> {
    if (company.adapter.type !== "phenom") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const cfg = company.adapter;
    const endpoint = `${cfg.origin}${cfg.widgetsPath}`;
    const summaries: RawJobSummary[] = [];
    const seenIds = new Set<string>();
    let total = Number.POSITIVE_INFINITY;
    let rawCount = 0;
    let truncated = false;
    let truncationReason: string | undefined;

    for (let page = 0; page < cfg.maxPages; page++) {
      const from = page * cfg.pageSize;
      if (from >= total) break;

      const body = {
        lang: cfg.lang,
        deviceType: "desktop",
        country: cfg.country,
        pageName: cfg.pageName,
        ddoKey: "refineSearch",
        sortBy: "",
        subsearch: "",
        from,
        jobs: true,
        counts: page === 0,
        all_fields: ["category", "country", "state", "city", "type"],
        size: cfg.pageSize,
        clearAll: false,
        jdsource: "facets",
        isSliderEnable: false,
        pageId: cfg.pageId,
        siteType: cfg.siteType,
        keywords: "",
        global: true,
        selected_fields: cfg.selectedFields,
      };

      let data: PhenomResponse;
      try {
        data = await ctx.fetchJson<PhenomResponse>(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      } catch (err) {
        if (summaries.length > 0) {
          truncated = true;
          truncationReason =
            err instanceof HttpError
              ? `Rate-limited/stopped at offset ${from} (HTTP ${err.status})`
              : `Stopped at offset ${from}: ${err instanceof Error ? err.message : String(err)}`;
          ctx.log("warn", "phenom partial fetch preserved", {
            fetched: summaries.length,
            total,
            reason: truncationReason,
          });
          break;
        }
        throw err;
      }

      const rs = data.refineSearch;
      if (!rs) break;
      if (typeof rs.totalHits === "number") total = rs.totalHits;

      const jobs = rs.data?.jobs ?? [];
      if (jobs.length === 0) break;
      rawCount += jobs.length;

      for (const job of jobs) {
        const externalId = job.reqId ?? job.jobId ?? job.title;
        if (seenIds.has(externalId)) continue;
        seenIds.add(externalId);
        const locationHints = new Set<string>();
        if (job.cityState) locationHints.add(job.cityState);
        else if (job.city && job.state) {
          locationHints.add([job.city, job.state, job.country].filter(Boolean).join(", "));
        } else if (job.location) {
          locationHints.add(job.location);
        }
        for (const loc of job.multi_location ?? []) {
          if (loc) locationHints.add(loc);
        }

        const relOrAbs = job.jobUrl
          ? new URL(job.jobUrl, cfg.origin).toString()
          : `${cfg.origin}${cfg.jobPathPrefix}${encodeURIComponent(job.jobId ?? externalId)}`;

        summaries.push({
          externalId,
          title: job.title,
          sourceUrl: relOrAbs,
          applyUrl: job.applyUrl ? new URL(job.applyUrl, cfg.origin).toString() : relOrAbs,
          department: job.department ?? job.category,
          locationHints: [...locationHints],
          postedAt: job.postedDate ?? job.dateCreated,
          employmentType: job.type,
          workModeHint: job.workLocation,
          raw: job,
        });
      }

      if (jobs.length < cfg.pageSize) break;
      await ctx.sleep(APP_CONFIG.http.pageDelayMs);
    }

    if (!truncated && rawCount < total && total < Number.POSITIVE_INFINITY) {
      truncated = true;
      truncationReason = `Reached maxPages (${cfg.maxPages}); fetched ${rawCount} of ${total}`;
    }

    ctx.log("info", "phenom fetched", { count: summaries.length, total, truncated });
    return { jobs: summaries, truncated, truncationReason };
  },

  async fetchJobDetail(
    _ctx: ScrapeContext,
    _company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail> {
    const raw = summary.raw as PhenomJob;
    const skillsNote = raw.ml_skills?.length ? `\n\nSkills: ${raw.ml_skills.join(", ")}` : "";
    return {
      ...summary,
      descriptionText: `${raw.descriptionTeaser ?? ""}${skillsNote}`.trim(),
    };
  },
};
