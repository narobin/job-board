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

function extractIcimsLocations(rowHtml: string): string[] {
  const locs = new Set<string>();
  const locBlockMatch = rowHtml.match(
    /<(?:div|span|dd|td)\b[^>]*class=["'][^"']*(?:iCIMS_JobHeaderData|col-xs-6|header\s+left)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|span|dd|td)>/gi
  );
  for (const block of locBlockMatch ?? []) {
    if (!/location/i.test(block)) continue;
    const cleaned = htmlToText(block)
      .replace(/^Job\s+Locations?\s*:?\s*/i, "")
      .trim();
    if (cleaned && cleaned.length <= 120) locs.add(cleaned);
  }
  const simpleMatch = rowHtml.match(
    /<span[^>]*class=["'][^"']*sr-only[^"']*["'][^>]*>\s*Job\s+Locations?\s*<\/span>\s*([^<]+)/i
  );
  if (simpleMatch?.[1]) {
    const cleaned = htmlToText(simpleMatch[1]).trim();
    if (cleaned) locs.add(cleaned);
  }
  return [...locs];
}

/**
 * Pure HTML parser for iCIMS `in_iframe=1` search pages.
 * Exported for fixture unit testing.
 */
export function parseIcimsListHtml(
  html: string,
  origin: string,
  currentPage = 0
): { jobs: RawJobSummary[]; hasNextPage: boolean } {
  const jobs: RawJobSummary[] = [];
  const seen = new Set<string>();

  const anchorRegex =
    /<a[^>]*class=["'][^"']*iCIMS_Anchor[^"']*["'][^>]*href=["']([^"']*\/jobs\/\d+\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const rowOpenRegex = /<(?:div|tr|li)\b[^>]*class=["'][^"']*\brow\b[^"']*["'][^>]*>/gi;

  const addFromAnchor = (rawHref: string, inner: string, rowHtml: string) => {
    const sourceUrl =
      new URL(decodeHtmlEntities(rawHref.trim()), origin).toString().split("?")[0] ?? "";
    if (!sourceUrl) return;
    const idMatch = sourceUrl.match(/\/jobs\/(\d+)\//);
    const externalId = idMatch?.[1] ?? sourceUrl.slice(-80);
    if (seen.has(externalId)) return;

    const title = htmlToText(inner)
      .replace(/^Job\s+Title\s*/i, "")
      .trim();
    if (!title) return;

    const locationHints = extractIcimsLocations(rowHtml);
    seen.add(externalId);
    jobs.push({
      externalId,
      title,
      sourceUrl,
      applyUrl: sourceUrl,
      locationHints,
      raw: { sourceUrl, locationHints },
    });
  };

  for (let m = rowOpenRegex.exec(html); m !== null; m = rowOpenRegex.exec(html)) {
    const rowHtml = extractBalancedElementInnerHtml(
      html.slice(m.index),
      /<(?:div|tr|li)\b[^>]*class=["'][^"']*\brow\b[^"']*["'][^>]*>/i
    );
    if (!rowHtml) continue;
    for (const a of rowHtml.matchAll(anchorRegex)) {
      if (a[1]) addFromAnchor(a[1], a[2] ?? "", rowHtml);
    }
  }

  for (const m of html.matchAll(anchorRegex)) {
    if (m[1]) addFromAnchor(m[1], m[2] ?? "", "");
  }

  const pagingHtml =
    extractBalancedElementInnerHtml(
      html,
      /<div\b[^>]*class=["'][^"']*\biCIMS_PagingBatch\b[^"']*["'][^>]*>/i
    ) ?? "";
  const nextPageRe = new RegExp(`[?&]pr=${currentPage + 1}(?:[&"']|$)`, "i");
  const hasNextPage = nextPageRe.test(pagingHtml);
  return { jobs, hasNextPage };
}

export const icimsAdapter: JobBoardAdapter = {
  type: "icims",
  needsExternalDetail: () => true,

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<ListJobsResult> {
    if (company.adapter.type !== "icims") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const cfg = company.adapter;
    const summaries: RawJobSummary[] = [];
    const seenIds = new Set<string>();
    let truncated = false;
    let truncationReason: string | undefined;

    for (let page = 0; page < cfg.maxPages; page++) {
      const url = `${cfg.origin}${cfg.searchPath}?ss=1&pr=${page}&in_iframe=1`;
      let html: string;
      try {
        html = await ctx.fetchText(url, {
          headers: { Accept: "text/html,application/xhtml+xml" },
        });
      } catch (err) {
        if (summaries.length > 0) {
          truncated = true;
          truncationReason =
            err instanceof HttpError
              ? `Stopped at pr=${page} (HTTP ${err.status})`
              : `Stopped at pr=${page}: ${err instanceof Error ? err.message : String(err)}`;
          ctx.log("warn", "icims partial fetch preserved", {
            fetched: summaries.length,
            reason: truncationReason,
          });
          break;
        }
        throw err;
      }

      const parsed = parseIcimsListHtml(html, cfg.origin, page);
      if (parsed.jobs.length === 0) break;

      let newOnPage = 0;
      for (const job of parsed.jobs) {
        if (seenIds.has(job.externalId)) continue;
        seenIds.add(job.externalId);
        summaries.push(job);
        newOnPage++;
      }

      if (newOnPage === 0) break;
      if (page === cfg.maxPages - 1 && parsed.hasNextPage) {
        truncated = true;
        truncationReason = `Reached maxPages (${cfg.maxPages})`;
      }
      if (!parsed.hasNextPage) break;
      await ctx.sleep(cfg.pageDelayMs);
    }

    ctx.log("info", "icims fetched", { count: summaries.length, truncated });
    return { jobs: summaries, truncated, truncationReason };
  },

  async fetchJobDetail(
    ctx: ScrapeContext,
    _company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail> {
    const detailUrl = summary.sourceUrl.includes("in_iframe=1")
      ? summary.sourceUrl
      : `${summary.sourceUrl}?in_iframe=1`;
    const html = await ctx.fetchText(detailUrl, {
      headers: { Accept: "text/html,application/xhtml+xml" },
    });

    const p = extractJsonLdJobPostings(html)[0];
    if (p) {
      return buildDetailFromJsonLd(summary, p);
    }

    const contentHtml = extractBalancedElementInnerHtml(
      html,
      /<div\b[^>]*class=["'][^"']*\biCIMS_JobContent\b[^"']*["'][^>]*>/i
    );
    const descriptionText = contentHtml ? undefined : extractMainContentText(html);
    return {
      ...summary,
      descriptionHtml: contentHtml,
      descriptionText,
      rawDetail: {
        source: contentHtml ? "icims_content" : "html_main",
        descriptionHtml: contentHtml,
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
