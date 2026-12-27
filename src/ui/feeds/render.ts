import { APP_CONFIG } from "../../config/app.config.ts";
import {
  CLEARANCE_LABELS,
  EXPORT_CONTROL_LABELS,
  lookupLabel,
  ROLE_LABELS,
  WORK_MODE_LABELS,
} from "../../shared/enums.ts";
import {
  escapeHtml,
  escapeXml,
  isSafeHttpUrl,
  resolveFeedUpdatedIso,
  resolveItemPublishedIso,
  stripInvalidXmlChars,
  toRfc2822,
  type FeedDocumentOptions,
  type FeedJobItem,
} from "../../shared/feeds.ts";
import { formatPay } from "../format.ts";

function buildItemCategories(job: FeedJobItem): Array<{ term: string; label: string }> {
  const cats: Array<{ term: string; label: string }> = [
    { term: job.role_type, label: lookupLabel(ROLE_LABELS, job.role_type) },
  ];
  if (job.has_ohio === 1) cats.push({ term: "OH", label: "Ohio" });
  if (job.work_mode !== "unspecified") {
    cats.push({ term: job.work_mode, label: lookupLabel(WORK_MODE_LABELS, job.work_mode) });
  }
  if (job.export_control !== "unspecified" && job.export_control !== "none") {
    cats.push({
      term: job.export_control,
      label: lookupLabel(EXPORT_CONTROL_LABELS, job.export_control),
    });
  }
  if (job.clearance_level !== "unspecified" && job.clearance_level !== "none") {
    cats.push({
      term: job.clearance_level,
      label: lookupLabel(CLEARANCE_LABELS, job.clearance_level),
    });
  }
  return cats;
}

function buildItemTitle(job: FeedJobItem, hideCompany: boolean): string {
  const ohPrefix = job.has_ohio === 1 ? "[OH] " : "";
  const base = hideCompany ? job.title : `${job.title} — ${job.company_name}`;
  return `${ohPrefix}${base}`;
}

function buildItemPlainSummary(job: FeedJobItem): string {
  const meta: string[] = [job.company_name];
  if (job.locations_text) meta.push(job.locations_text);
  meta.push(lookupLabel(ROLE_LABELS, job.role_type));
  if (job.terms_text) meta.push(job.terms_text);
  const pay = formatPay(job.pay_min, job.pay_max, job.pay_currency, job.pay_period);
  if (pay) meta.push(pay);
  if (job.work_mode !== "unspecified") {
    meta.push(lookupLabel(WORK_MODE_LABELS, job.work_mode));
  }
  if (job.export_control !== "unspecified" && job.export_control !== "none") {
    meta.push(lookupLabel(EXPORT_CONTROL_LABELS, job.export_control));
  }
  if (job.clearance_level !== "unspecified" && job.clearance_level !== "none") {
    meta.push(lookupLabel(CLEARANCE_LABELS, job.clearance_level));
  }
  const head = stripInvalidXmlChars(meta.join(" · "));
  const snippet = job.summary_snippet ? stripInvalidXmlChars(job.summary_snippet.trim()) : "";
  return snippet ? `${head} — ${snippet}` : head;
}

function buildItemHtmlContent(job: FeedJobItem, internalUrl: string): string {
  const pay = formatPay(job.pay_min, job.pay_max, job.pay_currency, job.pay_period);
  const metaItems: string[] = [
    `<li><strong>Company:</strong> ${escapeHtml(job.company_name)}</li>`,
    `<li><strong>Locations:</strong> ${escapeHtml(job.locations_text || "Location unlisted")}</li>`,
    `<li><strong>Role:</strong> ${escapeHtml(lookupLabel(ROLE_LABELS, job.role_type))}</li>`,
  ];
  if (job.terms_text) {
    metaItems.push(`<li><strong>Terms:</strong> ${escapeHtml(job.terms_text)}</li>`);
  }
  if (pay) {
    metaItems.push(`<li><strong>Pay:</strong> ${escapeHtml(pay)}</li>`);
  }
  if (job.work_mode !== "unspecified") {
    metaItems.push(
      `<li><strong>Work mode:</strong> ${escapeHtml(lookupLabel(WORK_MODE_LABELS, job.work_mode))}</li>`
    );
  }
  if (job.us_citizenship_required === 1) {
    metaItems.push(`<li><strong>Citizenship:</strong> US citizenship required</li>`);
  } else if (job.us_citizenship_required === 0) {
    metaItems.push(`<li><strong>Citizenship:</strong> Sponsorship available</li>`);
  }
  if (job.export_control !== "unspecified" && job.export_control !== "none") {
    metaItems.push(
      `<li><strong>Export control:</strong> ${escapeHtml(lookupLabel(EXPORT_CONTROL_LABELS, job.export_control))}</li>`
    );
  }
  if (job.clearance_level !== "unspecified" && job.clearance_level !== "none") {
    metaItems.push(
      `<li><strong>Clearance:</strong> ${escapeHtml(lookupLabel(CLEARANCE_LABELS, job.clearance_level))}</li>`
    );
  }
  if (job.majors_text) {
    metaItems.push(`<li><strong>Majors:</strong> ${escapeHtml(job.majors_text)}</li>`);
  }

  const parts: string[] = [`<ul>${metaItems.join("")}</ul>`];
  if (job.summary_snippet.trim()) {
    parts.push(`<p>${escapeHtml(job.summary_snippet.trim())}</p>`);
  }

  const links: string[] = [
    `<a href="${escapeHtml(internalUrl)}">View posting on ${escapeHtml(APP_CONFIG.appName)}</a>`,
  ];
  const externalUrl = job.apply_url ?? job.source_url;
  if (isSafeHttpUrl(externalUrl)) {
    links.push(
      `<a href="${escapeHtml(externalUrl)}" rel="noopener noreferrer">Official employer posting ↗</a>`
    );
  }
  parts.push(`<p>${links.join(" · ")}</p>`);
  return parts.join("\n");
}

function wrapCdata(value: string): string {
  return `<![CDATA[${stripInvalidXmlChars(value).replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;
}

export function renderAtomFeed(options: FeedDocumentOptions): string {
  const updated = resolveFeedUpdatedIso(options.items);
  const hideCompany = Boolean(options.hideCompany);
  const iconUrl = `${options.origin}/favicon.svg`;

  const entries = options.items.map((job) => {
    const internalUrl = `${options.origin}/jobs/${job.id}`;
    const published = resolveItemPublishedIso(job);
    const title = buildItemTitle(job, hideCompany);
    const summary = buildItemPlainSummary(job);
    const htmlContent = buildItemHtmlContent(job, internalUrl);
    const categories = buildItemCategories(job)
      .map((cat) => `    <category term="${escapeXml(cat.term)}" label="${escapeXml(cat.label)}"/>`)
      .join("\n");

    return [
      "  <entry>",
      `    <id>${escapeXml(internalUrl)}</id>`,
      `    <title>${escapeXml(title)}</title>`,
      `    <link rel="alternate" type="text/html" href="${escapeXml(internalUrl)}"/>`,
      `    <published>${published}</published>`,
      `    <updated>${published}</updated>`,
      `    <author><name>${escapeXml(job.company_name)}</name></author>`,
      categories,
      `    <summary type="text">${escapeXml(summary)}</summary>`,
      `    <content type="html">${escapeXml(htmlContent)}</content>`,
      "  </entry>",
    ].join("\n");
  });

  const body = entries.length > 0 ? `\n${entries.join("\n")}\n` : "\n";

  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${escapeXml(options.selfUrl)}</id>
  <title>${escapeXml(options.title)}</title>
  <subtitle>${escapeXml(options.subtitle)}</subtitle>
  <updated>${updated}</updated>
  <generator>${escapeXml(APP_CONFIG.appName)}</generator>
  <icon>${escapeXml(iconUrl)}</icon>
  <link rel="self" type="application/atom+xml" href="${escapeXml(options.selfUrl)}"/>
  <link rel="alternate" type="text/html" href="${escapeXml(options.alternateHtmlUrl)}"/>${body}</feed>
`;
}

export function renderRssFeed(options: FeedDocumentOptions): string {
  const lastBuild = toRfc2822(resolveFeedUpdatedIso(options.items));
  const hideCompany = Boolean(options.hideCompany);

  const items = options.items.map((job) => {
    const internalUrl = `${options.origin}/jobs/${job.id}`;
    const pubDate = toRfc2822(resolveItemPublishedIso(job));
    const title = buildItemTitle(job, hideCompany);
    const description = buildItemPlainSummary(job);
    const htmlContent = buildItemHtmlContent(job, internalUrl);
    const categories = buildItemCategories(job)
      .map((cat) => `      <category>${escapeXml(cat.label)}</category>`)
      .join("\n");

    const lines = [
      "    <item>",
      `      <title>${escapeXml(title)}</title>`,
      `      <link>${escapeXml(internalUrl)}</link>`,
      `      <guid isPermaLink="true">${escapeXml(internalUrl)}</guid>`,
    ];
    if (pubDate) lines.push(`      <pubDate>${pubDate}</pubDate>`);
    lines.push(`      <dc:creator>${escapeXml(job.company_name)}</dc:creator>`);
    if (categories) lines.push(categories);
    lines.push(`      <description>${escapeXml(description)}</description>`);
    lines.push(`      <content:encoded>${wrapCdata(htmlContent)}</content:encoded>`);
    lines.push("    </item>");
    return lines.join("\n");
  });

  const body = items.length > 0 ? `\n${items.join("\n")}\n` : "\n";

  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>${escapeXml(options.title)}</title>
    <link>${escapeXml(options.alternateHtmlUrl)}</link>
    <description>${escapeXml(options.subtitle)}</description>
    <language>en-us</language>
    <ttl>60</ttl>${lastBuild ? `\n    <lastBuildDate>${lastBuild}</lastBuildDate>` : ""}
    <atom:link rel="self" type="application/rss+xml" href="${escapeXml(options.selfUrl)}"/>${body}  </channel>
</rss>
`;
}
