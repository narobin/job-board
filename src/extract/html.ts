import { asNonEmptyString, asRecord, isRecord, parseJsonUnknown } from "../utils/json.ts";

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  bull: "•",
  hellip: "...",
  copy: "©",
  reg: "®",
  trade: "™",
};

const HTML_ENTITY_RE = /&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g;

export function decodeHtmlEntities(input: string): string {
  return input.replace(HTML_ENTITY_RE, (match, hex?: string, dec?: string, name?: string) => {
    if (hex) {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    }
    if (dec) {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    }
    if (name) {
      return NAMED_ENTITIES[name.toLowerCase()] ?? match;
    }
    return match;
  });
}

/**
 * Converts HTML fragments to clean, readable plain text while preserving
 * line breaks for paragraphs, headings, and list items.
 */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return "";
  // Decode once upfront in case an ATS double-escapes HTML (Greenhouse often does).
  const unescaped = /&lt;\/?(p|div|ul|ol|li|br|h[1-6]|strong|span)/i.test(html)
    ? decodeHtmlEntities(html)
    : html;

  const text = unescaped
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(p|div|section|article|tr|h[1-6]|li)\s*>/gi, "\n")
    .replace(/<\s*li[^>]*>/gi, "\n- ")
    .replace(/<[^>]+>/g, " ");

  return decodeHtmlEntities(text)
    .replace(/\r/g, "")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ +([.,;:!?])/g, "$1")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface JsonLdJobPosting {
  title?: string | undefined;
  description?: string | undefined;
  qualifications?: string | undefined;
  datePosted?: string | undefined;
  validThrough?: string | undefined;
  employmentType?: string | string[] | undefined;
  jobLocationType?: string | undefined;
  url?: string | undefined;
  jobLocation?:
    | Array<{
        address?:
          | {
              addressLocality?: string | undefined;
              addressRegion?: string | undefined;
              addressCountry?: string | { name?: string | undefined } | undefined;
            }
          | undefined;
      }>
    | undefined;
  baseSalary?:
    | {
        currency?: string | undefined;
        value?:
          | {
              minValue?: number | undefined;
              maxValue?: number | undefined;
              value?: number | undefined;
              unitText?: string | undefined;
            }
          | undefined;
      }
    | undefined;
}

function parseJsonLdEmploymentType(value: unknown): string | string[] | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const items = value.filter((item): item is string => typeof item === "string");
    return items.length > 0 ? items : undefined;
  }
  return undefined;
}

function parseJsonLdLocations(value: unknown): JsonLdJobPosting["jobLocation"] {
  if (!value) return undefined;
  const list = Array.isArray(value) ? value : [value];
  const parsed: NonNullable<JsonLdJobPosting["jobLocation"]> = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const addr = item["address"];
    if (!isRecord(addr)) {
      parsed.push({});
      continue;
    }
    const rawCountry = addr["addressCountry"];
    const addressCountry =
      typeof rawCountry === "string"
        ? rawCountry
        : isRecord(rawCountry)
          ? { name: asNonEmptyString(rawCountry["name"]) }
          : undefined;
    parsed.push({
      address: {
        addressLocality: asNonEmptyString(addr["addressLocality"]),
        addressRegion: asNonEmptyString(addr["addressRegion"]),
        addressCountry,
      },
    });
  }
  return parsed.length > 0 ? parsed : undefined;
}

function parseJsonLdSalary(value: unknown): JsonLdJobPosting["baseSalary"] {
  if (!isRecord(value)) return undefined;
  const rawVal = value["value"];
  const salaryValue = isRecord(rawVal)
    ? {
        minValue: typeof rawVal["minValue"] === "number" ? rawVal["minValue"] : undefined,
        maxValue: typeof rawVal["maxValue"] === "number" ? rawVal["maxValue"] : undefined,
        value: typeof rawVal["value"] === "number" ? rawVal["value"] : undefined,
        unitText: asNonEmptyString(rawVal["unitText"]),
      }
    : undefined;
  return {
    currency: asNonEmptyString(value["currency"]),
    value: salaryValue,
  };
}

/**
 * Extracts `schema.org/JobPosting` JSON-LD blocks from an HTML page.
 */
export function extractJsonLdJobPostings(html: string): JsonLdJobPosting[] {
  const results: JsonLdJobPosting[] = [];
  const scriptRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

  for (const match of html.matchAll(scriptRegex)) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    const parsed = parseJsonUnknown(raw);
    if (parsed !== undefined) {
      collectJobPostings(parsed, results);
    }
  }
  return results;
}

function collectJobPostings(node: unknown, out: JsonLdJobPosting[]): void {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJobPostings(item, out);
    return;
  }
  if (!isRecord(node)) return;
  const obj = asRecord(node);
  const typeVal = obj["@type"];
  const isJobPosting =
    typeVal === "JobPosting" || (Array.isArray(typeVal) && typeVal.includes("JobPosting"));

  if (isJobPosting) {
    out.push({
      title: typeof obj["title"] === "string" ? obj["title"] : undefined,
      description: typeof obj["description"] === "string" ? obj["description"] : undefined,
      qualifications: typeof obj["qualifications"] === "string" ? obj["qualifications"] : undefined,
      datePosted: typeof obj["datePosted"] === "string" ? obj["datePosted"] : undefined,
      validThrough: typeof obj["validThrough"] === "string" ? obj["validThrough"] : undefined,
      employmentType: parseJsonLdEmploymentType(obj["employmentType"]),
      jobLocationType:
        typeof obj["jobLocationType"] === "string" ? obj["jobLocationType"] : undefined,
      url: typeof obj["url"] === "string" ? obj["url"] : undefined,
      jobLocation: parseJsonLdLocations(obj["jobLocation"]),
      baseSalary: parseJsonLdSalary(obj["baseSalary"]),
    });
  }

  if (obj["@graph"]) {
    collectJobPostings(obj["@graph"], out);
  }
}

export function extractLinksFromHtml(html: string, baseUrl: string): string[] {
  const urls = new Set<string>();
  const hrefRegex = /href=["']([^"'#]+)["']/gi;
  for (const match of html.matchAll(hrefRegex)) {
    const href = match[1]?.trim();
    if (!href || href.startsWith("javascript:") || href.startsWith("mailto:")) continue;
    try {
      const resolved = new URL(href, baseUrl).toString();
      urls.add(resolved);
    } catch {
      // Ignore invalid URLs
    }
  }
  return [...urls];
}
