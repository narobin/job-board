import { APP_CONFIG } from "../../config/app.config.ts";
import type { CompanyConfig } from "../../config/companies/schema.ts";
import {
  decodeHtmlEntities,
  extractJsonLdJobPostings,
  extractLinksFromHtml,
  htmlToText,
} from "../../extract/html.ts";
import type { PayPeriod, RawJobDetail, RawJobSummary } from "../../types/domain.ts";
import { HttpError } from "../http.ts";
import type { JobBoardAdapter, ListJobsResult, ScrapeContext } from "../types.ts";

function shortHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function mapUnitText(unit: string | undefined): PayPeriod {
  if (!unit) return "unspecified";
  const u = unit.toLowerCase();
  if (u.includes("hour")) return "hourly";
  if (u.includes("month")) return "monthly";
  if (u.includes("year")) return "annual";
  return "unspecified";
}

function stableIdFromUrl(url: string, disambiguator?: string): string {
  let raw: string;
  try {
    const u = new URL(url);
    raw = `${u.pathname}${u.search}`.replace(/^\/+/, "") || url;
  } catch {
    raw = url;
  }
  const full = disambiguator ? `${raw}#${shortHash(disambiguator)}` : raw;
  if (full.length <= 120) return full;
  return `${full.slice(0, 111)}-${shortHash(full)}`;
}

function extractXmlLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/gi)]
    .map((m) => (m[1] ? decodeHtmlEntities(m[1].trim()) : ""))
    .filter(Boolean);
}

export const jsonLdHtmlAdapter: JobBoardAdapter = {
  type: "json_ld_html",
  needsExternalDetail: () => true,

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<ListJobsResult> {
    if (company.adapter.type !== "json_ld_html") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const { listingUrls, linkPattern, maxDetailPages } = company.adapter;
    const regex = linkPattern ? new RegExp(linkPattern, "i") : null;
    const discovered = new Map<string, RawJobSummary>();
    let truncated = false;
    let truncationReason: string | undefined;

    const addSummary = (key: string, summary: RawJobSummary): boolean => {
      if (discovered.has(key)) return true;
      if (discovered.size >= maxDetailPages) {
        return false;
      }
      discovered.set(key, summary);
      return true;
    };

    const queue = [...listingUrls];
    const visited = new Set<string>();
    let childSitemapsFetched = 0;

    for (const listingUrl of queue) {
      if (visited.has(listingUrl)) continue;
      visited.add(listingUrl);

      let body: string;
      try {
        body = await ctx.fetchText(listingUrl);
      } catch (err) {
        if (discovered.size > 0) {
          truncated = true;
          truncationReason =
            err instanceof HttpError
              ? `Stopped at ${listingUrl} (HTTP ${err.status})`
              : `Stopped at ${listingUrl}: ${err instanceof Error ? err.message : String(err)}`;
          ctx.log("warn", "json_ld_html partial fetch preserved", {
            fetched: discovered.size,
            reason: truncationReason,
          });
          break;
        }
        throw err;
      }

      const trimmed = body.trimStart();
      if (listingUrl.endsWith(".xml") || trimmed.startsWith("<?xml")) {
        const isSitemapIndex = /<sitemapindex\b/i.test(trimmed);
        const locs = extractXmlLocs(body);
        if (isSitemapIndex) {
          for (const loc of locs) {
            if (childSitemapsFetched >= 10) {
              truncated = true;
              truncationReason = "Reached child sitemap limit (10)";
              break;
            }
            if (!visited.has(loc)) {
              queue.push(loc);
              childSitemapsFetched++;
            }
          }
          continue;
        }
        for (const loc of locs) {
          if (regex && !regex.test(loc)) continue;
          if (
            !addSummary(loc, {
              externalId: stableIdFromUrl(loc),
              title: stableIdFromUrl(loc),
              sourceUrl: loc,
              applyUrl: loc,
              raw: { listingUrl, discoveredFrom: "sitemap" },
            })
          ) {
            truncated = true;
            truncationReason = `Reached maxDetailPages (${maxDetailPages})`;
            break;
          }
        }
        if (truncated) break;
        continue;
      }

      const embeddedPostings = extractJsonLdJobPostings(body);
      for (const p of embeddedPostings) {
        const url = p.url ?? listingUrl;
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
        const disambiguator = p.url
          ? undefined
          : `${p.title ?? ""}|${p.datePosted ?? ""}|${locHints.join(";")}`;
        const externalId = stableIdFromUrl(url, disambiguator);

        if (
          !addSummary(externalId, {
            externalId,
            title: p.title ?? externalId,
            sourceUrl: url,
            applyUrl: url,
            locationHints: locHints,
            postedAt: p.datePosted,
            expiresAt: p.validThrough,
            employmentType: Array.isArray(p.employmentType)
              ? p.employmentType.join(", ")
              : p.employmentType,
            workModeHint: p.jobLocationType === "TELECOMMUTE" ? "remote" : undefined,
            raw: { jsonLd: p, embedded: true },
          })
        ) {
          truncated = true;
          truncationReason = `Reached maxDetailPages (${maxDetailPages})`;
          break;
        }
      }
      if (truncated) break;
      if (embeddedPostings.length > 0) continue;

      const links = extractLinksFromHtml(body, listingUrl);
      for (const link of links) {
        if (regex && !regex.test(link)) continue;
        const id = stableIdFromUrl(link);
        if (
          !addSummary(id, {
            externalId: id,
            title: id,
            sourceUrl: link,
            applyUrl: link,
            raw: { listingUrl, discoveredFrom: "html_link" },
          })
        ) {
          truncated = true;
          truncationReason = `Reached maxDetailPages (${maxDetailPages})`;
          break;
        }
      }
      if (truncated) break;

      await ctx.sleep(APP_CONFIG.http.pageDelayMs);
    }

    ctx.log("info", "json_ld_html discovered", { count: discovered.size, truncated });
    return { jobs: [...discovered.values()], truncated, truncationReason };
  },

  async fetchJobDetail(
    ctx: ScrapeContext,
    _company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail> {
    const rawObj = summary.raw as {
      jsonLd?: ReturnType<typeof extractJsonLdJobPostings>[number];
      embedded?: boolean;
    };
    if (rawObj.embedded && rawObj.jsonLd) {
      const p = rawObj.jsonLd;
      return {
        ...summary,
        descriptionHtml: p.description,
        qualificationsHtml: p.qualifications,
        payMin: p.baseSalary?.value?.minValue ?? p.baseSalary?.value?.value,
        payMax: p.baseSalary?.value?.maxValue ?? p.baseSalary?.value?.value,
        payCurrency: p.baseSalary?.currency,
        payPeriod: mapUnitText(p.baseSalary?.value?.unitText),
      };
    }

    const html = await ctx.fetchText(summary.sourceUrl);
    const postings = extractJsonLdJobPostings(html);
    const p = postings[0];
    if (!p) {
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      const title = htmlToText(h1Match?.[1] ?? titleMatch?.[1] ?? summary.title);
      const descriptionText = htmlToText(html).slice(0, 20_000);
      return {
        ...summary,
        title: title || summary.title,
        descriptionText,
        rawDetail: { fallback: "html_text", descriptionText },
      };
    }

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
      expiresAt: p.validThrough ?? summary.expiresAt,
      employmentType: Array.isArray(p.employmentType)
        ? p.employmentType.join(", ")
        : (p.employmentType ?? summary.employmentType),
      workModeHint: p.jobLocationType === "TELECOMMUTE" ? "remote" : summary.workModeHint,
      descriptionHtml: p.description,
      qualificationsHtml: p.qualifications,
      payMin: p.baseSalary?.value?.minValue ?? p.baseSalary?.value?.value,
      payMax: p.baseSalary?.value?.maxValue ?? p.baseSalary?.value?.value,
      payCurrency: p.baseSalary?.currency,
      payPeriod: mapUnitText(p.baseSalary?.value?.unitText),
      rawDetail: p,
    };
  },
};
