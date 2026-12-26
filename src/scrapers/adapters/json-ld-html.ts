import { APP_CONFIG } from "../../config/app.config.ts";
import type { CompanyConfig } from "../../config/companies/schema.ts";
import { extractJsonLdJobPostings, extractLinksFromHtml, htmlToText } from "../../extract/html.ts";
import type { PayPeriod, RawJobDetail, RawJobSummary } from "../../types/domain.ts";
import type { JobBoardAdapter, ScrapeContext } from "../types.ts";

function mapUnitText(unit: string | undefined): PayPeriod {
  if (!unit) return "unspecified";
  const u = unit.toLowerCase();
  if (u.includes("hour")) return "hourly";
  if (u.includes("month")) return "monthly";
  if (u.includes("year")) return "annual";
  return "unspecified";
}

function stableIdFromUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`.replace(/^\/+/, "").slice(0, 120) || url;
  } catch {
    return url.slice(0, 120);
  }
}

export const jsonLdHtmlAdapter: JobBoardAdapter = {
  type: "json_ld_html",

  async listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<RawJobSummary[]> {
    if (company.adapter.type !== "json_ld_html") {
      throw new Error(`Invalid adapter config for ${company.slug}`);
    }
    const { listingUrls, linkPattern, maxDetailPages } = company.adapter;
    const regex = linkPattern ? new RegExp(linkPattern, "i") : null;
    const discovered = new Map<string, RawJobSummary>();

    for (const listingUrl of listingUrls) {
      const body = await ctx.fetchText(listingUrl);

      // Case 1: XML sitemap
      if (listingUrl.endsWith(".xml") || body.trimStart().startsWith("<?xml")) {
        const locs = [...body.matchAll(/<loc>([^<]+)<\/loc>/gi)]
          .map((m) => m[1]?.trim())
          .filter((loc): loc is string => Boolean(loc));
        for (const loc of locs) {
          if (regex && !regex.test(loc)) continue;
          if (!discovered.has(loc) && discovered.size < maxDetailPages) {
            discovered.set(loc, {
              externalId: stableIdFromUrl(loc),
              title: stableIdFromUrl(loc),
              sourceUrl: loc,
              applyUrl: loc,
              raw: { listingUrl, discoveredFrom: "sitemap" },
            });
          }
        }
        continue;
      }

      // Case 2: Listing HTML already embeds JSON-LD JobPosting entries
      const embeddedPostings = extractJsonLdJobPostings(body);
      for (const p of embeddedPostings) {
        const url = p.url ?? listingUrl;
        const externalId = stableIdFromUrl(url);
        if (!discovered.has(externalId) && discovered.size < maxDetailPages) {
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

          discovered.set(externalId, {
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
          });
        }
      }
      if (embeddedPostings.length > 0) continue;

      // Case 3: Discover job detail links from HTML
      const links = extractLinksFromHtml(body, listingUrl);
      for (const link of links) {
        if (regex && !regex.test(link)) continue;
        const id = stableIdFromUrl(link);
        if (!discovered.has(id) && discovered.size < maxDetailPages) {
          discovered.set(id, {
            externalId: id,
            title: id,
            sourceUrl: link,
            applyUrl: link,
            raw: { listingUrl, discoveredFrom: "html_link" },
          });
        }
      }

      await ctx.sleep(APP_CONFIG.http.pageDelayMs);
    }

    ctx.log("info", "json_ld_html discovered", { count: discovered.size });
    return [...discovered.values()];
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
      // Fallback: extract page <title> + main text so HTML-only pages still index
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      const title = htmlToText(h1Match?.[1] ?? titleMatch?.[1] ?? summary.title);
      return {
        ...summary,
        title: title || summary.title,
        descriptionText: htmlToText(html).slice(0, 20_000),
        rawDetail: { fallback: "html_text" },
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
