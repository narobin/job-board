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

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&([a-zA-Z]+);/g, (match, name: string) => {
      return NAMED_ENTITIES[name.toLowerCase()] ?? match;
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
  title?: string;
  description?: string;
  qualifications?: string;
  datePosted?: string;
  validThrough?: string;
  employmentType?: string | string[];
  jobLocationType?: string;
  url?: string;
  jobLocation?: Array<{
    address?: {
      addressLocality?: string;
      addressRegion?: string;
      addressCountry?: string | { name?: string };
    };
  }>;
  baseSalary?: {
    currency?: string;
    value?: {
      minValue?: number;
      maxValue?: number;
      value?: number;
      unitText?: string;
    };
  };
}

/**
 * Extracts `schema.org/JobPosting` JSON-LD blocks from an HTML page.
 */
export function extractJsonLdJobPostings(html: string): JsonLdJobPosting[] {
  const results: JsonLdJobPosting[] = [];
  const scriptRegex =
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

  for (const match of html.matchAll(scriptRegex)) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      collectJobPostings(parsed, results);
    } catch {
      // Ignore malformed JSON-LD blocks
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
  if (typeof node !== "object") return;
  const obj = node as Record<string, unknown>;
  const typeVal = obj["@type"];
  const isJobPosting =
    typeVal === "JobPosting" ||
    (Array.isArray(typeVal) && typeVal.includes("JobPosting"));

  if (isJobPosting) {
    const rawLoc = obj["jobLocation"];
    const jobLocation = rawLoc
      ? (Array.isArray(rawLoc) ? rawLoc : [rawLoc]) as JsonLdJobPosting["jobLocation"]
      : undefined;
    out.push({
      title: typeof obj["title"] === "string" ? obj["title"] : undefined,
      description: typeof obj["description"] === "string" ? obj["description"] : undefined,
      qualifications:
        typeof obj["qualifications"] === "string" ? obj["qualifications"] : undefined,
      datePosted: typeof obj["datePosted"] === "string" ? obj["datePosted"] : undefined,
      validThrough:
        typeof obj["validThrough"] === "string" ? obj["validThrough"] : undefined,
      employmentType: obj["employmentType"] as string | string[] | undefined,
      jobLocationType:
        typeof obj["jobLocationType"] === "string" ? obj["jobLocationType"] : undefined,
      url: typeof obj["url"] === "string" ? obj["url"] : undefined,
      jobLocation,
      baseSalary: obj["baseSalary"] as JsonLdJobPosting["baseSalary"],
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
