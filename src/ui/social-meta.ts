import type { SiteMeta } from "../shared/config.ts";
import { lookupLabel, ROLE_LABELS, TERM_LABELS, WORK_MODE_LABELS } from "../shared/enums.ts";
import { buildFeedQueryString, buildFeedTitle } from "../shared/feeds.ts";
import type { CompanyDirectoryRow } from "../shared/types/company.ts";
import type { JobDetailRecord, SearchFilters } from "../shared/types/domain.ts";
import { formatPay } from "./format.ts";

export const DEFAULT_THEME_COLOR = "#c2410c";
const DEFAULT_OG_IMAGE_PATH = "/og-default.png";
const OG_IMAGE_WIDTH = 1200;
const OG_IMAGE_HEIGHT = 630;
const MAX_DESCRIPTION_CHARS = 180;

export interface SocialMeta {
  readonly title: string;
  readonly description: string;
  readonly canonicalUrl: string;
  readonly imageUrl: string;
  readonly imageAlt: string;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly type: "website";
}

function truncateMetaText(input: string, maxChars = MAX_DESCRIPTION_CHARS): string {
  const collapsed = input.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxChars) return collapsed;
  const slice = collapsed.slice(0, maxChars - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > maxChars * 0.65 ? lastSpace : maxChars - 1;
  return `${slice.slice(0, cut).trimEnd()}…`;
}

function buildSocialMeta(
  url: URL,
  site: SiteMeta,
  fields: { title: string; description: string; canonicalUrl: string }
): SocialMeta {
  return {
    title: fields.title,
    description: truncateMetaText(fields.description),
    canonicalUrl: fields.canonicalUrl,
    imageUrl: `${url.origin}${DEFAULT_OG_IMAGE_PATH}`,
    imageAlt: `${site.appName} — ${site.appTagline}`,
    imageWidth: OG_IMAGE_WIDTH,
    imageHeight: OG_IMAGE_HEIGHT,
    type: "website",
  };
}

export function buildSearchSocialMeta(
  url: URL,
  site: SiteMeta,
  filters: SearchFilters,
  total: number,
  ohCount: number
): SocialMeta {
  const canonicalParams = new URLSearchParams(buildFeedQueryString(url));
  canonicalParams.sort();
  const qs = canonicalParams.toString();
  const canonicalUrl = `${url.origin}${qs ? `/?${qs}` : "/"}`;

  if (!qs) {
    const countNote =
      total > 0
        ? ` ${total.toLocaleString("en-US")} active US postings${ohCount > 0 ? ` · ${ohCount.toLocaleString("en-US")} in Ohio` : ""}.`
        : "";
    return buildSocialMeta(url, site, {
      title: site.appName,
      description: `${site.appTagline}${countNote}`,
      canonicalUrl,
    });
  }

  const fullTitle = buildFeedTitle(filters, site.appName);
  const prefix = `${site.appName} — `;
  const title = fullTitle.startsWith(prefix) ? fullTitle.slice(prefix.length) : fullTitle;
  const noun = total === 1 ? "posting" : "postings";
  return buildSocialMeta(url, site, {
    title,
    description: `${total.toLocaleString("en-US")} matching ${noun} · ${site.appTagline}`,
    canonicalUrl,
  });
}

export function buildJobSocialMeta(url: URL, site: SiteMeta, job: JobDetailRecord): SocialMeta {
  const prefix = job.status === "archived" ? "[Archived] " : "";
  const title = `${prefix}${job.title} — ${job.company_name}`;
  const parts: string[] = [lookupLabel(ROLE_LABELS, job.role_type)];

  const ohLoc = job.locations.find((loc) => loc.state === "OH");
  const leadLoc = ohLoc ?? job.locations[0];
  if (leadLoc) {
    const extra = job.locations.length - 1;
    parts.push(extra > 0 ? `${leadLoc.display_name} (+${extra} more)` : leadLoc.display_name);
  }

  const payStr = formatPay(job.pay_min, job.pay_max, job.pay_currency, job.pay_period);
  if (payStr) parts.push(payStr);

  if (job.terms.length > 0) {
    const termsLabel = job.terms
      .slice(0, 2)
      .map((t) =>
        t.year > 0
          ? `${lookupLabel(TERM_LABELS, t.term)} ${t.year}`
          : lookupLabel(TERM_LABELS, t.term)
      )
      .join(" / ");
    parts.push(termsLabel);
  }

  if (job.work_mode === "remote" || job.work_mode === "hybrid") {
    parts.push(lookupLabel(WORK_MODE_LABELS, job.work_mode));
  }

  if (parts.length <= 2 && job.summary_snippet.trim()) {
    parts.push(job.summary_snippet.trim());
  }

  return buildSocialMeta(url, site, {
    title,
    description: parts.join(" · "),
    canonicalUrl: `${url.origin}/jobs/${job.id}`,
  });
}

export function buildCompaniesSocialMeta(
  url: URL,
  site: SiteMeta,
  count: number,
  q?: string,
  sector?: string
): SocialMeta {
  const params = new URLSearchParams();
  if (q?.trim()) params.set("q", q.trim());
  if (sector?.trim()) params.set("sector", sector.trim());
  params.sort();
  const qs = params.toString();
  const canonicalUrl = `${url.origin}/companies${qs ? `?${qs}` : ""}`;

  const title = sector?.trim()
    ? `${sector.trim()} Companies`
    : q?.trim()
      ? `Companies matching “${q.trim()}”`
      : "Companies";
  const noun = count === 1 ? "employer" : "employers";
  return buildSocialMeta(url, site, {
    title,
    description: `${count} curated Ohio aerospace & adjacent ${noun} with direct links to official postings.`,
    canonicalUrl,
  });
}

export function buildCompanyProfileSocialMeta(
  url: URL,
  site: SiteMeta,
  company: CompanyDirectoryRow,
  tab: "intern" | "ohio" | "all"
): SocialMeta {
  const tabSuffix = tab === "intern" ? " — Internships" : tab === "ohio" ? " — Ohio" : "";
  const canonicalUrl = `${url.origin}/companies/${company.slug}${tab === "all" ? "" : `?tab=${tab}`}`;
  const counts = `${company.intern_count} internships · ${company.ohio_count} in Ohio · ${company.active_count} US roles.`;
  const description = company.description ? `${counts} ${company.description}` : counts;
  return buildSocialMeta(url, site, {
    title: `${company.name}${tabSuffix}`,
    description,
    canonicalUrl,
  });
}

export function buildStatusSocialMeta(
  url: URL,
  site: SiteMeta,
  summary: { total: number; failed: number; skipped: number; pendingDetails: number }
): SocialMeta {
  const pendingLabel = summary.pendingDetails === 1 ? "detail" : "details";
  return buildSocialMeta(url, site, {
    title: "Scrape Status",
    description: `${summary.total} configured employers · ${summary.failed} failed · ${summary.skipped} skipped · ${summary.pendingDetails} pending ${pendingLabel}.`,
    canonicalUrl: `${url.origin}/status`,
  });
}
