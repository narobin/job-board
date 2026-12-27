import { APP_CONFIG } from "../../config/app.config.ts";
import type { CompanyConfig } from "../../shared/types/company.ts";
import { extractJsonLdJobPostings, extractMainContentText } from "../../shared/extract/html.ts";
import type { RawJobDetail, RawJobSummary } from "../../shared/types/domain.ts";
import { asNonEmptyString, isRecord } from "../../shared/json.ts";
import { HttpError } from "../http/client.ts";
import {
  buildDetailFromJsonLd,
  extractArrayLocationStrings,
  mergeLocationHints,
} from "./normalize.ts";
import type { JobBoardAdapter, ListJobsResult, ScrapeContext } from "./types.ts";

export function pickNewestDate(a?: string, b?: string): string | undefined {
  const ta = a ? Date.parse(a) : Number.NaN;
  const tb = b ? Date.parse(b) : Number.NaN;
  const validA = !Number.isNaN(ta);
  const validB = !Number.isNaN(tb);
  if (validA && validB) return tb > ta ? b : a;
  if (validA) return a;
  if (validB) return b;
  return a ?? b;
}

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
  needsExternalDetail: (company) =>
    company.adapter.type === "phenom" && company.adapter.fetchDetails,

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
        const externalId = job.reqId ?? job.jobId ?? job.jobUrl ?? job.title;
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
          // Some Phenom boards (e.g. Battelle) carry legacy 2018 postedDate on evergreen reqs.
          postedAt: pickNewestDate(job.postedDate, job.dateCreated),
          updatedAt: pickNewestDate(job.postedDate, job.dateCreated),
          employmentType: job.type,
          workModeHint: job.workLocation,
          raw: job,
        });
      }

      if (jobs.length < cfg.pageSize) break;
      await ctx.sleep(cfg.pageDelayMs ?? APP_CONFIG.http.pageDelayMs);
    }

    if (!truncated && rawCount < total && total < Number.POSITIVE_INFINITY) {
      truncated = true;
      truncationReason = `Reached maxPages (${cfg.maxPages}); fetched ${rawCount} of ${total}`;
    }

    ctx.log("info", "phenom fetched", { count: summaries.length, total, truncated });
    return { jobs: summaries, truncated, truncationReason };
  },

  async fetchJobDetail(
    ctx: ScrapeContext,
    company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail> {
    if (company.adapter.type !== "phenom") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const raw = summary.raw as PhenomJob;
    const skillsNote = raw.ml_skills?.length ? `\n\nSkills: ${raw.ml_skills.join(", ")}` : "";
    const teaserText = `${raw.descriptionTeaser ?? ""}${skillsNote}`.trim();

    if (!company.adapter.fetchDetails) {
      return {
        ...summary,
        descriptionText: teaserText,
      };
    }

    const html = await ctx.fetchText(summary.sourceUrl);
    const postings = extractJsonLdJobPostings(html);
    const p = postings[0];
    if (!p) {
      const mainText = extractMainContentText(html);
      const useMain = mainText.length > teaserText.length + 100;
      const descriptionText = useMain ? mainText : teaserText;
      return {
        ...summary,
        descriptionText,
        rawDetail: {
          fallback: useMain ? "html_main_no_jsonld" : "teaser_no_jsonld",
          descriptionText,
        },
      };
    }

    return buildDetailFromJsonLd(summary, p, {
      fallbackDescriptionText: teaserText,
      postedAt: pickNewestDate(summary.postedAt, p.datePosted),
      preferSummaryEmploymentType: true,
      preferSummaryWorkMode: true,
      rawDetail: { jsonLd: p },
    });
  },

  parseRawPayload(
    summary: RawJobSummary,
    rawSummary: Record<string, unknown>,
    rawDetail: Record<string, unknown>
  ): RawJobDetail {
    const mlSkills = Array.isArray(rawSummary["ml_skills"])
      ? rawSummary["ml_skills"].filter((s): s is string => typeof s === "string")
      : [];
    const teaser = asNonEmptyString(rawSummary["descriptionTeaser"]) ?? "";
    const skillsNote = mlSkills.length > 0 ? `\n\nSkills: ${mlSkills.join(", ")}` : "";
    const teaserText = `${teaser}${skillsNote}`.trim();
    const base: RawJobSummary = {
      ...summary,
      department:
        summary.department ??
        asNonEmptyString(rawSummary["department"]) ??
        asNonEmptyString(rawSummary["category"]),
      locationHints: mergeLocationHints(
        summary.locationHints,
        [asNonEmptyString(rawSummary["cityState"]), asNonEmptyString(rawSummary["location"])],
        extractArrayLocationStrings(rawSummary["multi_location"])
      ),
      employmentType: summary.employmentType ?? asNonEmptyString(rawSummary["type"]),
      workModeHint: summary.workModeHint ?? asNonEmptyString(rawSummary["workLocation"]),
    };
    const jsonLd = isRecord(rawDetail["jsonLd"]) ? rawDetail["jsonLd"] : undefined;
    if (jsonLd) {
      return buildDetailFromJsonLd(base, jsonLd, {
        fallbackDescriptionText: teaserText || undefined,
        preferSummaryEmploymentType: true,
        preferSummaryWorkMode: true,
        rawDetail,
      });
    }
    return {
      ...base,
      descriptionText: asNonEmptyString(rawDetail["descriptionText"]) ?? (teaserText || undefined),
    };
  },
};
