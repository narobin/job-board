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

/**
 * Pure HTML parser for SAP SuccessFactors RMK / Jobs2Web search result pages.
 * Exported for fixture unit testing.
 */
export function parseSuccessFactorsListHtml(
  html: string,
  origin: string
): { jobs: RawJobSummary[]; nextStartRows: number[] } {
  const jobs: RawJobSummary[] = [];
  const seen = new Set<string>();

  const rowRegex = /<tr[^>]*class=["'][^"']*\bdata-row\b[^"']*["'][^>]*>([\s\S]*?)<\/tr>/gi;
  for (const rowMatch of html.matchAll(rowRegex)) {
    const rowHtml = rowMatch[1] ?? "";
    const linkMatch =
      rowHtml.match(
        /<a[^>]*class=["'][^"']*jobTitle-link[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i
      ) ?? rowHtml.match(/<a[^>]*href=["']([^"']*\/job\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch?.[1] || !linkMatch[2]) continue;

    const href = decodeHtmlEntities(linkMatch[1].trim());
    const sourceUrl = new URL(href, origin).toString();
    const idMatch = sourceUrl.match(/\/(\d+)\/?(?:\?|$)/);
    const externalId = idMatch?.[1] ?? sourceUrl.slice(-80);
    if (seen.has(externalId)) continue;
    seen.add(externalId);

    const title = htmlToText(linkMatch[2]);
    if (!title) continue;

    const locMatch = rowHtml.match(
      /<span[^>]*class=["'][^"']*jobLocation[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
    );
    const dateMatch = rowHtml.match(
      /<span[^>]*class=["'][^"']*jobDate[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
    );

    const locText = htmlToText(locMatch?.[1]);
    const dateText = htmlToText(dateMatch?.[1]);

    jobs.push({
      externalId,
      title,
      sourceUrl,
      applyUrl: sourceUrl,
      locationHints: locText ? [locText] : [],
      postedAt: dateText || undefined,
      raw: { sourceUrl, locText, dateText },
    });
  }

  const nextStartRows = [...html.matchAll(/startrow=(\d+)/gi)]
    .map((m) => (m[1] ? Number.parseInt(m[1], 10) : Number.NaN))
    .filter((n) => Number.isFinite(n));
  return { jobs, nextStartRows };
}

export const successFactorsAdapter: JobBoardAdapter = {
  type: "successfactors",
  needsExternalDetail: () => true,

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<ListJobsResult> {
    if (company.adapter.type !== "successfactors") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const cfg = company.adapter;
    const summaries: RawJobSummary[] = [];
    const seenIds = new Set<string>();
    let truncated = false;
    let truncationReason: string | undefined;
    let maxKnownStartRow = 0;

    for (let page = 0; page < cfg.maxPages; page++) {
      const startRow = page * cfg.pageSize;
      if (page > 0 && maxKnownStartRow > 0 && startRow > maxKnownStartRow) break;

      const params = new URLSearchParams({
        q: cfg.query,
        sortColumn: "referencedate",
        sortDirection: "desc",
        startrow: String(startRow),
      });
      const url = `${cfg.origin}${cfg.searchPath}?${params.toString()}`;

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
              ? `Stopped at startrow=${startRow} (HTTP ${err.status})`
              : `Stopped at startrow=${startRow}: ${err instanceof Error ? err.message : String(err)}`;
          ctx.log("warn", "successfactors partial fetch preserved", {
            fetched: summaries.length,
            reason: truncationReason,
          });
          break;
        }
        throw err;
      }

      const parsed = parseSuccessFactorsListHtml(html, cfg.origin);
      if (parsed.nextStartRows.length > 0) {
        maxKnownStartRow = Math.max(maxKnownStartRow, ...parsed.nextStartRows);
      }
      if (parsed.jobs.length === 0) break;

      let newOnPage = 0;
      for (const job of parsed.jobs) {
        if (seenIds.has(job.externalId)) continue;
        seenIds.add(job.externalId);
        summaries.push(job);
        newOnPage++;
      }

      if (newOnPage === 0) break;
      if (parsed.jobs.length < cfg.pageSize && startRow >= maxKnownStartRow) break;
      if (page === cfg.maxPages - 1 && maxKnownStartRow > startRow) {
        truncated = true;
        truncationReason = `Reached maxPages (${cfg.maxPages}); startrow reached ${startRow} of ${maxKnownStartRow}+`;
      }

      await ctx.sleep(cfg.pageDelayMs);
    }

    ctx.log("info", "successfactors fetched", {
      count: summaries.length,
      maxKnownStartRow,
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

    const jsonLd = extractJsonLdJobPostings(html)[0];
    if (jsonLd?.description) {
      const mergedLocs = new Set<string>(summary.locationHints ?? []);
      for (const l of jsonLd.jobLocation ?? []) {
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
      const empType = Array.isArray(jsonLd.employmentType)
        ? jsonLd.employmentType.join(", ")
        : jsonLd.employmentType;
      return {
        ...summary,
        title: jsonLd.title ?? summary.title,
        locationHints: [...mergedLocs],
        postedAt: jsonLd.datePosted ?? summary.postedAt,
        expiresAt: jsonLd.validThrough,
        employmentType: empType ?? summary.employmentType,
        workModeHint: jsonLd.jobLocationType === "TELECOMMUTE" ? "remote" : summary.workModeHint,
        descriptionHtml: jsonLd.description,
        qualificationsHtml: jsonLd.qualifications,
        payMin: jsonLd.baseSalary?.value?.minValue ?? jsonLd.baseSalary?.value?.value,
        payMax: jsonLd.baseSalary?.value?.maxValue ?? jsonLd.baseSalary?.value?.value,
        payCurrency: jsonLd.baseSalary?.currency,
        payPeriod: mapUnitText(jsonLd.baseSalary?.value?.unitText),
        rawDetail: { jsonLd, locationHints: [...mergedLocs] },
      };
    }

    // RMK standard description container: itemprop="description" or class="jobdescription"
    const descHtml = extractBalancedElementInnerHtml(
      html,
      /<(?:span|div)\b[^>]*(?:itemprop=["']description["']|class=["'][^"']*\bjobdescription\b[^"']*["'])[^>]*>/i
    );
    const descriptionText = descHtml ? undefined : extractMainContentText(html);
    return {
      ...summary,
      descriptionHtml: descHtml,
      descriptionText,
      rawDetail: {
        source: descHtml ? "rmk_description" : "html_main",
        descriptionHtml: descHtml,
        descriptionText,
        locationHints: summary.locationHints,
      },
    };
  },
};
