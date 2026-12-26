import type { CompanyConfig } from "../../config/companies/schema.ts";
import { decodeHtmlEntities, extractJsonLdJobPostings, htmlToText } from "../../extract/html.ts";
import type { PayPeriod, RawJobDetail, RawJobSummary } from "../../types/domain.ts";
import { HttpError } from "../http.ts";
import type { JobBoardAdapter, ListJobsResult, ScrapeContext } from "../types.ts";

function mapUnitText(unit: string | undefined): PayPeriod {
  if (!unit) return "unspecified";
  const u = unit.toLowerCase();
  if (u.includes("hour")) return "hourly";
  if (u.includes("month")) return "monthly";
  if (u.includes("year")) return "annual";
  return "unspecified";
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

  // TalentBrew anchors wrap <h2>title</h2> and optional <span class="job-location">...</span>
  const anchorRegex = /<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(anchorRegex)) {
    const rawHref = m[1]?.trim();
    const inner = m[2] ?? "";
    if (!rawHref) continue;
    const href = decodeHtmlEntities(rawHref);
    if (!linkRe.test(href)) continue;

    const sourceUrl = new URL(href, origin).toString();
    const numericSegments = [...new URL(sourceUrl).pathname.matchAll(/\/(\d+)(?=\/|$)/g)];
    const baseUrl = sourceUrl.split("?")[0] ?? sourceUrl;
    const externalId = numericSegments.at(-1)?.[1] ?? baseUrl.slice(-90);
    if (seen.has(externalId)) continue;

    const hMatch = inner.match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i);
    const title =
      htmlToText(hMatch?.[1] ?? inner)
        .split("\n")[0]
        ?.trim() ?? "";
    if (!title || title.length < 3) continue;

    const locMatch = inner.match(
      /<span[^>]*class=["'][^"']*job-location[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
    );
    const dateMatch = inner.match(
      /<span[^>]*class=["'][^"']*job-date-posted[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
    );

    const locText = htmlToText(locMatch?.[1]);
    const dateText = htmlToText(dateMatch?.[1]);

    seen.add(externalId);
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

  const totalPagesMatch = html.match(/data-total-pages=["'](\d+)["']/i);
  const totalPages = totalPagesMatch?.[1] ? Number.parseInt(totalPagesMatch[1], 10) : null;

  return { jobs, totalPages };
}

export const radancyAdapter: JobBoardAdapter = {
  type: "radancy",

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

      const sep = cfg.searchPath.includes("?") ? "&" : "?";
      const url =
        page === 1
          ? `${cfg.origin}${cfg.searchPath}`
          : `${cfg.origin}${cfg.searchPath}${sep}p=${page}`;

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
        employmentType: Array.isArray(p.employmentType)
          ? p.employmentType.join(", ")
          : p.employmentType,
        workModeHint: p.jobLocationType === "TELECOMMUTE" ? "remote" : undefined,
        descriptionHtml: p.description,
        qualificationsHtml: p.qualifications,
        payMin: p.baseSalary?.value?.minValue ?? p.baseSalary?.value?.value,
        payMax: p.baseSalary?.value?.maxValue ?? p.baseSalary?.value?.value,
        payCurrency: p.baseSalary?.currency,
        payPeriod: mapUnitText(p.baseSalary?.value?.unitText),
        rawDetail: { jsonLd: p },
      };
    }

    const atsDesc = html.match(
      /<div[^>]*class=["'][^"']*ats-description[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
    );
    return {
      ...summary,
      descriptionHtml: atsDesc?.[1] ?? undefined,
      descriptionText: atsDesc?.[1] ? undefined : htmlToText(html).slice(0, 15_000),
      rawDetail: { source: atsDesc ? "ats_description" : "html_text" },
    };
  },
};
