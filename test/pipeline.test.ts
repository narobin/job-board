import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryRow } from "../src/db/companies.ts";
import { extractBalancedElementInnerHtml, extractMainContentText } from "../src/extract/html.ts";
import { isPlaceholderLocation, normalizeLocations } from "../src/extract/locations.ts";
import { reparseCompanyFromR2 } from "../src/jobs/reparse-company.ts";
import { attachDetailMode } from "../src/routes/shared.ts";
import { createScrapeContext } from "../src/scrapers/http.ts";
import {
  buildDetailFromJsonLd,
  mapPayPeriod,
  mergeLocationHints,
} from "../src/scrapers/normalize.ts";
import type { AppEnv } from "../src/types/env.ts";
import { formatCronUtcSummary } from "../src/utils/format.ts";

async function gzipPayload(obj: unknown): Promise<ArrayBuffer> {
  const stream = new Blob([JSON.stringify(obj)])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

describe("HTML helpers", () => {
  it("extracts balanced nested elements without truncating early", () => {
    const html = `<div class="outer"><div><span>A</span></div><p>B</p></div><div>Outside</div>`;
    expect(extractBalancedElementInnerHtml(html, /<div\b[^>]*class="outer"[^>]*>/i)).toBe(
      `<div><span>A</span></div><p>B</p>`
    );
  });

  it("extracts main content and strips nav/footer boilerplate", () => {
    const html = `<html><body><nav>Menu</nav><main><p>Real role details.</p></main><footer>Copyright</footer></body></html>`;
    const text = extractMainContentText(html);
    expect(text).toContain("Real role details.");
    expect(text).not.toContain("Menu");
    expect(text).not.toContain("Copyright");
  });
});

describe("multi-location placeholder handling", () => {
  it("identifies Workday-style placeholder location strings", () => {
    expect(isPlaceholderLocation("2 Locations")).toBe(true);
    expect(isPlaceholderLocation("Multiple Locations")).toBe(true);
    expect(isPlaceholderLocation("Dayton, OH")).toBe(false);
  });

  it("drops placeholder strings once concrete locations are present, keeping all real sites", () => {
    const merged = normalizeLocations(["2 Locations", "Dayton, OH", "Huntsville, AL"]);
    expect(merged.map((l) => l.displayName)).toEqual(["Dayton, OH", "Huntsville, AL"]);

    const onlyPlaceholder = normalizeLocations(["2 Locations"]);
    expect(onlyPlaceholder).toHaveLength(1);
    expect(onlyPlaceholder[0]?.country).toBe("UNKNOWN");
  });
});

describe("HTTP client guards", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("turns 200 OK HTML maintenance pages into a clear error instead of SyntaxError", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        `<!DOCTYPE html><html><head><title>Workday is currently unavailable.</title></head><body>Maintenance</body></html>`,
        { status: 200, headers: { "Content-Type": "text/html" } }
      )
    );
    const ctx = createScrapeContext({ ENVIRONMENT: "development" } as AppEnv, "bah");
    await expect(ctx.fetchJson("https://bah.wd1.myworkdayjobs.com/test")).rejects.toThrow(
      /Workday is currently unavailable/
    );
  });
});

describe("reparseCompanyFromR2 safety", () => {
  it("skips truncated R2 payloads instead of wiping active D1 jobs", async () => {
    const gz = await gzipPayload({
      companySlug: "test-co",
      externalId: "1",
      fetchedAt: "2026-12-20T00:00:00Z",
      sourceUrl: "https://example.com/1",
      summary: { truncated: true },
      detail: { truncated: true, originalLength: 3_000_000 },
    });

    const run = vi.fn<() => Promise<{ meta: { last_row_id: number; changes: number } }>>(() =>
      Promise.resolve({ meta: { last_row_id: 1, changes: 1 } })
    );
    const prepare = vi.fn<(sql: string) => unknown>((sql: string) => ({
      bind: () => ({
        run,
        all: () =>
          sql.includes("FROM jobs")
            ? Promise.resolve({
                results: [
                  {
                    id: 1,
                    external_id: "1",
                    title: "Big Job",
                    department: null,
                    source_url: "https://example.com/1",
                    apply_url: "https://example.com/1",
                    locations_text: "Dayton, OH",
                    r2_key: "raw/test-co/1.json.gz",
                    posted_at: null,
                    expires_at: null,
                    extraction_meta_json: "{}",
                  },
                ],
              })
            : Promise.resolve({ results: [] }),
        first: () => Promise.resolve(null),
      }),
    }));

    const env = {
      ENVIRONMENT: "development",
      DB: {
        prepare,
        batch: vi.fn<() => Promise<unknown[]>>(() => Promise.resolve([])),
      } as unknown as D1Database,
      RAW_BUCKET: {
        get: () =>
          Promise.resolve({
            body: new Blob([gz]).stream(),
          }),
      } as unknown as R2Bucket,
    } as AppEnv;

    const result = await reparseCompanyFromR2(env, {
      slug: "test-co",
      name: "Test Co",
      enabled: true,
      websiteUrl: "https://example.com",
      careersUrl: "https://example.com/careers",
      ohioLocations: ["Dayton, OH"],
      sectors: ["defense"],
      fetchMode: "http",
      adapter: { type: "greenhouse", boardToken: "test", includeContent: true },
    });

    expect(result).toEqual({ reparsed: 0, skipped: 1, failed: 0 });
  });
});

function baseRow(slug: string): CompanyDirectoryRow {
  return {
    slug,
    name: slug,
    enabled: 1,
    website_url: "https://example.com",
    careers_url: "https://example.com/careers",
    ohio_locations_json: "[]",
    sectors_json: "[]",
    adapter_type: "oracle_hcm",
    description: null,
    last_scraped_at: null,
    last_status: null,
    last_job_count: null,
    last_error: null,
    active_count: 0,
    intern_count: 0,
    ohio_count: 0,
    pending_details_count: 0,
  };
}

describe("shared formatting, detail-mode, and normalize helpers", () => {
  it("formats standard daily UTC crons and leaves others intact", () => {
    expect(formatCronUtcSummary("0 6 * * *")).toBe("daily 06:00 UTC");
    expect(formatCronUtcSummary("30 14 * * *")).toBe("daily 14:30 UTC");
    expect(formatCronUtcSummary("0 */6 * * *")).toBe("0 */6 * * *");
  });

  it("derives detail_mode from adapter capabilities", () => {
    const rows = attachDetailMode([
      baseRow("centrus-energy"),
      baseRow("ge-aerospace"),
      baseRow("anduril"),
    ]);
    expect(rows.map((r) => [r.slug, r.detail_mode])).toEqual([
      ["centrus-energy", "teaser"],
      ["ge-aerospace", "full"],
      ["anduril", "full"],
    ]);
  });

  it("normalizes pay periods, merged locations, and JSON-LD postings", () => {
    expect(mapPayPeriod("per-hour-wage")).toBe("hourly");
    expect(mapPayPeriod("MONTH")).toBe("monthly");
    expect(mapPayPeriod("Annual")).toBe("annual");
    expect(mapPayPeriod(undefined)).toBe("unspecified");

    expect(mergeLocationHints(["Dayton, OH", ""], ["Dayton, OH", "Evendale, OH"])).toEqual([
      "Dayton, OH",
      "Evendale, OH",
    ]);

    const detail = buildDetailFromJsonLd(
      {
        externalId: "j1",
        title: "Fallback Title",
        sourceUrl: "https://example.com/j1",
        locationHints: ["Dayton, OH"],
        raw: {},
      },
      {
        title: "Propulsion Intern",
        description: "<p>Build turbines</p>",
        employmentType: ["INTERN", "FULL_TIME"],
        jobLocationType: "TELECOMMUTE",
        jobLocation: [
          {
            address: {
              addressLocality: "Evendale",
              addressRegion: "OH",
              addressCountry: { name: "US" },
            },
          },
        ],
        baseSalary: {
          currency: "USD",
          value: { minValue: 30, maxValue: 40, unitText: "HOUR" },
        },
      }
    );
    expect(detail.title).toBe("Propulsion Intern");
    expect(detail.employmentType).toBe("INTERN, FULL_TIME");
    expect(detail.workModeHint).toBe("remote");
    expect(detail.locationHints).toEqual(["Dayton, OH", "Evendale, OH, US"]);
    expect(detail.payMin).toBe(30);
    expect(detail.payMax).toBe(40);
    expect(detail.payPeriod).toBe("hourly");
  });
});
