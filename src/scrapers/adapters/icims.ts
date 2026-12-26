import type { CompanyConfig } from "../../config/companies/schema.ts";
import { decodeHtmlEntities, extractJsonLdJobPostings, htmlToText } from "../../extract/html.ts";
import type { RawJobDetail, RawJobSummary } from "../../types/domain.ts";
import { HttpError } from "../http.ts";
import type { JobBoardAdapter, ListJobsResult, ScrapeContext } from "../types.ts";

/**
 * Pure HTML parser for iCIMS `in_iframe=1` search pages.
 * Exported for fixture unit testing.
 */
export function parseIcimsListHtml(
  html: string,
  origin: string
): { jobs: RawJobSummary[]; hasNextPage: boolean } {
  const jobs: RawJobSummary[] = [];
  const seen = new Set<string>();

  const anchorRegex =
    /<a[^>]*class=["'][^"']*iCIMS_Anchor[^"']*["'][^>]*href=["']([^"']*\/jobs\/\d+\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;

  for (const m of html.matchAll(anchorRegex)) {
    const rawHref = m[1]?.trim();
    const inner = m[2] ?? "";
    if (!rawHref) continue;

    const sourceUrl = new URL(decodeHtmlEntities(rawHref), origin).toString().split("?")[0] ?? "";
    if (!sourceUrl) continue;
    const idMatch = sourceUrl.match(/\/jobs\/(\d+)\//);
    const externalId = idMatch?.[1] ?? sourceUrl.slice(-80);
    if (seen.has(externalId)) continue;

    const title = htmlToText(inner)
      .replace(/^Job\s+Title\s*/i, "")
      .trim();
    if (!title) continue;

    seen.add(externalId);
    jobs.push({
      externalId,
      title,
      sourceUrl,
      applyUrl: sourceUrl,
      locationHints: [],
      raw: { sourceUrl },
    });
  }

  const hasNextPage = /class=["'][^"']*iCIMS_PagingBatch[^"']*["'][\s\S]{0,600}pr=\d+/i.test(html);
  return { jobs, hasNextPage };
}

export const icimsAdapter: JobBoardAdapter = {
  type: "icims",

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

      const parsed = parseIcimsListHtml(html, cfg.origin);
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
      const locHints = (p.jobLocation ?? [])
        .map((l) =>
          [
            l.address?.addressLocality,
            l.address?.addressRegion,
            typeof l.address?.addressCountry === "string"
              ? l.address.addressCountry
              : l.address?.addressCountry?.name,
          ]
            .filter(Boolean)
            .join(", ")
        )
        .filter(Boolean);

      return {
        ...summary,
        title: p.title ?? summary.title,
        locationHints: locHints.length > 0 ? locHints : summary.locationHints,
        postedAt: p.datePosted ?? summary.postedAt,
        expiresAt: p.validThrough,
        descriptionHtml: p.description,
        qualificationsHtml: p.qualifications,
        rawDetail: { jsonLd: p },
      };
    }

    const contentMatch = html.match(
      /<div[^>]*class=["'][^"']*iCIMS_JobContent[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/i
    );
    return {
      ...summary,
      descriptionHtml: contentMatch?.[1] ?? undefined,
      descriptionText: contentMatch?.[1] ? undefined : htmlToText(html).slice(0, 15_000),
      rawDetail: { source: contentMatch ? "icims_content" : "html_text" },
    };
  },
};
