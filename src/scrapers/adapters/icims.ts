import type { CompanyConfig } from "../../config/companies/schema.ts";
import {
  decodeHtmlEntities,
  extractBalancedElementInnerHtml,
  extractJsonLdJobPostings,
  extractMainContentText,
  htmlToText,
} from "../../extract/html.ts";
import type { PayPeriod, RawJobDetail, RawJobSummary } from "../../types/domain.ts";
import { HttpError } from "../http.ts";
import type { JobBoardAdapter, ListJobsResult, ScrapeContext } from "../types.ts";

function mapUnitText(unit: string | undefined): PayPeriod {
  if (!unit) return "unspecified";
  const u = unit.toLowerCase();
  if (u.includes("hour")) return "hourly";
  if (u.includes("month")) return "monthly";
  if (u.includes("year") || u.includes("ann")) return "annual";
  return "unspecified";
}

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
      const mergedLocs = new Set<string>(summary.locationHints ?? []);
      for (const l of p.jobLocation ?? []) {
        const joined = [
          l.address?.addressLocality,
          l.address?.addressRegion,
          typeof l.address?.addressCountry === "string"
            ? l.address.addressCountry
            : l.address?.addressCountry?.name,
        ]
          .filter(Boolean)
          .join(", ");
        if (joined) mergedLocs.add(joined);
      }
      const empType = Array.isArray(p.employmentType)
        ? p.employmentType.join(", ")
        : p.employmentType;

      return {
        ...summary,
        title: p.title ?? summary.title,
        locationHints: [...mergedLocs],
        postedAt: p.datePosted ?? summary.postedAt,
        expiresAt: p.validThrough,
        employmentType: empType ?? summary.employmentType,
        workModeHint: p.jobLocationType === "TELECOMMUTE" ? "remote" : summary.workModeHint,
        descriptionHtml: p.description,
        qualificationsHtml: p.qualifications,
        payMin: p.baseSalary?.value?.minValue ?? p.baseSalary?.value?.value,
        payMax: p.baseSalary?.value?.maxValue ?? p.baseSalary?.value?.value,
        payCurrency: p.baseSalary?.currency,
        payPeriod: mapUnitText(p.baseSalary?.value?.unitText),
        rawDetail: { jsonLd: p, locationHints: [...mergedLocs] },
      };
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
};
