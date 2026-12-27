import type { CompanyConfig } from "../../shared/types/company.ts";
import {
  decodeHtmlEntities,
  extractBalancedElementInnerHtml,
  extractJsonLdJobPostings,
  extractMainContentText,
  htmlToText,
} from "../../shared/extract/html.ts";
import type { RawJobDetail, RawJobSummary } from "../../shared/types/domain.ts";
import { asNonEmptyString, isRecord } from "../../shared/json.ts";
import { HttpError } from "../http/client.ts";
import {
  buildDetailFromJsonLd,
  extractArrayLocationStrings,
  mergeLocationHints,
} from "./normalize.ts";
import type { JobBoardAdapter, ListJobsResult, ScrapeContext } from "./types.ts";

function extractLocationSpans(fragment: string): string[] {
  const locs = new Set<string>();
  const locRe = /<span[^>]*class=["'][^"']*\bjob-location\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi;
  for (const m of fragment.matchAll(locRe)) {
    const text = htmlToText(m[1]);
    if (text) locs.add(text);
  }
  return [...locs];
}

/**
 * Pure HTML parser for Radancy / TalentBrew search-jobs listing pages.
 * Exported for fixture unit testing.
 */
const LINK_PATTERN_CACHE = new Map<string, RegExp>();

function getLinkRegex(pattern: string): RegExp {
  const cached = LINK_PATTERN_CACHE.get(pattern);
  if (cached) return cached;
  const compiled = new RegExp(pattern, "i");
  LINK_PATTERN_CACHE.set(pattern, compiled);
  return compiled;
}

export function parseRadancyListHtml(
  html: string,
  origin: string,
  jobLinkPattern = "/job/"
): { jobs: RawJobSummary[]; totalPages: number | null } {
  const jobs: RawJobSummary[] = [];
  const seen = new Set<string>();
  const linkRe = getLinkRegex(jobLinkPattern);

  const cardRegex = /<(?:li|article)\b[^>]*>([\s\S]*?)<\/(?:li|article)>/gi;
  const anchorRegex = /<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

  const parseAnchor = (rawHref: string, inner: string, cardHtml: string) => {
    const href = decodeHtmlEntities(rawHref.trim());
    if (!href || !linkRe.test(href)) return;

    const sourceUrl = new URL(href, origin).toString();
    const numericSegments = [...new URL(sourceUrl).pathname.matchAll(/\/(\d+)(?=\/|$)/g)];
    const baseUrl = sourceUrl.split("?")[0] ?? sourceUrl;
    const externalId = numericSegments.at(-1)?.[1] ?? baseUrl.slice(-90);
    if (seen.has(externalId)) return;

    const hMatch = inner.match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i);
    const title =
      htmlToText(hMatch?.[1] ?? inner)
        .split("\n")[0]
        ?.trim() ?? "";
    if (!title || title.length < 3) return;

    const innerLocs = extractLocationSpans(inner);
    const locationHints = innerLocs.length > 0 ? innerLocs : extractLocationSpans(cardHtml);
    const dateMatch =
      inner.match(
        /<span[^>]*class=["'][^"']*\bjob-date-posted\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
      ) ??
      cardHtml.match(
        /<span[^>]*class=["'][^"']*\bjob-date-posted\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
      );

    const dateText = htmlToText(dateMatch?.[1]);

    seen.add(externalId);
    jobs.push({
      externalId,
      title,
      sourceUrl,
      applyUrl: sourceUrl,
      locationHints,
      postedAt: dateText || undefined,
      raw: { sourceUrl, locationHints, dateText },
    });
  };

  for (const card of html.matchAll(cardRegex)) {
    const cardHtml = card[1] ?? "";
    if (!linkRe.test(cardHtml)) continue;
    for (const m of cardHtml.matchAll(anchorRegex)) {
      if (m[1]) parseAnchor(m[1], m[2] ?? "", cardHtml);
    }
  }

  for (const m of html.matchAll(anchorRegex)) {
    if (m[1]) parseAnchor(m[1], m[2] ?? "", m[2] ?? "");
  }

  const totalPagesMatch = html.match(/data-total-pages=["'](\d+)["']/i);
  const totalPages = totalPagesMatch?.[1] ? Number.parseInt(totalPagesMatch[1], 10) : null;

  return { jobs, totalPages };
}

export const radancyAdapter: JobBoardAdapter = {
  type: "radancy",
  needsExternalDetail: () => true,

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<ListJobsResult> {
    if (company.adapter.type !== "radancy") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const cfg = company.adapter;
    const summaries: RawJobSummary[] = [];
    const seenIds = new Set<string>();
    let totalPages: number | null = null;
    let truncated = false;
    let truncationReason: string | undefined;

    for (let page = 1; page <= cfg.maxPages; page++) {
      if (totalPages !== null && page > totalPages) break;

      let html: string;
      try {
        if (cfg.resultsPath) {
          const params = new URLSearchParams({
            ActiveFacetID: "0",
            CurrentPage: String(page),
            RecordsPerPage: String(cfg.recordsPerPage ?? 100),
            Distance: "50",
            RadiusUnitType: "0",
            Keywords: "",
            Location: cfg.location ?? "",
            ShowRadius: "False",
            IsPagination: page > 1 ? "True" : "False",
            SearchType: "5",
            SearchResultsModuleName: "Search Results",
            SearchFiltersModuleName: "Search Filters",
            SortCriteria: "0",
            SortDirection: "0",
            FacetType: "0",
          });
          const url = `${cfg.origin}${cfg.resultsPath}?${params.toString()}`;
          const payload = await ctx.fetchJson<{ results?: string; hasJobs?: boolean }>(url);
          if (payload.hasJobs === false || !payload.results) break;
          html = payload.results;
        } else {
          const sep = cfg.searchPath.includes("?") ? "&" : "?";
          const url =
            page === 1
              ? `${cfg.origin}${cfg.searchPath}`
              : `${cfg.origin}${cfg.searchPath}${sep}p=${page}`;
          html = await ctx.fetchText(url, {
            headers: { Accept: "text/html,application/xhtml+xml" },
          });
        }
      } catch (err) {
        if (summaries.length > 0) {
          truncated = true;
          truncationReason =
            err instanceof HttpError
              ? `Stopped at page ${page} (HTTP ${err.status})`
              : `Stopped at page ${page}: ${err instanceof Error ? err.message : String(err)}`;
          ctx.log("warn", "radancy partial fetch preserved", {
            fetched: summaries.length,
            reason: truncationReason,
          });
          break;
        }
        throw err;
      }

      const parsed = parseRadancyListHtml(html, cfg.origin, cfg.jobLinkPattern);
      if (parsed.totalPages !== null) totalPages = parsed.totalPages;
      if (parsed.jobs.length === 0) break;

      let newOnPage = 0;
      for (const job of parsed.jobs) {
        if (seenIds.has(job.externalId)) continue;
        seenIds.add(job.externalId);
        summaries.push(job);
        newOnPage++;
      }

      if (newOnPage === 0) break;
      if (page === cfg.maxPages && totalPages !== null && page < totalPages) {
        truncated = true;
        truncationReason = `Reached maxPages (${cfg.maxPages}) of ${totalPages}`;
      }

      await ctx.sleep(cfg.pageDelayMs);
    }

    ctx.log("info", "radancy fetched", {
      count: summaries.length,
      totalPages,
      truncated,
    });
    return { jobs: summaries, truncated, truncationReason };
  },

  async fetchJobDetail(
    ctx: ScrapeContext,
    _company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail> {
    const html = await ctx.fetchText(summary.sourceUrl, {
      headers: { Accept: "text/html,application/xhtml+xml" },
    });

    const p = extractJsonLdJobPostings(html)[0];
    if (p) {
      return buildDetailFromJsonLd(summary, p);
    }

    const atsDesc = extractBalancedElementInnerHtml(
      html,
      /<div\b[^>]*class=["'][^"']*\bats-description\b[^"']*["'][^>]*>/i
    );
    const descriptionText = atsDesc ? undefined : extractMainContentText(html);
    return {
      ...summary,
      descriptionHtml: atsDesc,
      descriptionText,
      rawDetail: {
        source: atsDesc ? "ats_description" : "html_main",
        descriptionHtml: atsDesc,
        descriptionText,
        locationHints: summary.locationHints,
      },
    };
  },

  parseRawPayload(
    summary: RawJobSummary,
    _rawSummary: Record<string, unknown>,
    rawDetail: Record<string, unknown>
  ): RawJobDetail {
    const base: RawJobSummary = {
      ...summary,
      locationHints: mergeLocationHints(
        summary.locationHints,
        extractArrayLocationStrings(rawDetail["locationHints"])
      ),
    };
    const jsonLd = isRecord(rawDetail["jsonLd"]) ? rawDetail["jsonLd"] : undefined;
    if (jsonLd) return buildDetailFromJsonLd(base, jsonLd, { rawDetail });
    return {
      ...base,
      descriptionHtml: asNonEmptyString(rawDetail["descriptionHtml"]),
      descriptionText: asNonEmptyString(rawDetail["descriptionText"]),
    };
  },
};
