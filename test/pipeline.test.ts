import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildDetailFromJsonLd,
  mapPayPeriod,
  mergeLocationHints,
} from "../src/adapters/ats/normalize.ts";
import { createScrapeContext, forEachWithConcurrency } from "../src/adapters/http/client.ts";
import {
  extractBalancedElementInnerHtml,
  extractMainContentText,
} from "../src/shared/extract/html.ts";
import { isPlaceholderLocation, normalizeLocations } from "../src/shared/locations.ts";
import { formatCronUtcSummary } from "../src/ui/format.ts";
import { reparseCompanyFromR2, type ReparseCompanyDeps } from "../src/workflows/reparse-company.ts";
import { TEST_APP_CONFIG } from "./helpers/config.ts";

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
    const ctx = createScrapeContext({}, "bah", { http: TEST_APP_CONFIG.http });
    await expect(ctx.fetchJson("https://bah.wd1.myworkdayjobs.com/test")).rejects.toThrow(
      /Workday is currently unavailable/
    );
  });
});

describe("reparseCompanyFromR2 safety", () => {
  it("skips truncated R2 payloads instead of wiping active D1 jobs", async () => {
    const upsertExtracted = vi.fn<ReparseCompanyDeps["jobsWrite"]["upsertExtracted"]>();
    const finish = vi.fn<ReparseCompanyDeps["runs"]["finish"]>(() => Promise.resolve());

    const deps: ReparseCompanyDeps = {
      config: {
        reparseConcurrency: TEST_APP_CONFIG.ingest.reparseConcurrency,
        defaultUiRoleFilter: TEST_APP_CONFIG.ingest.defaultUiRoleFilter,
      },
      jobsRead: {
        listReparseCandidates: () =>
          Promise.resolve([
            {
              id: 1,
              external_id: "1",
              title: "Big Job",
              department: null,
              source_url: "https://example.com/1",
              apply_url: "https://example.com/1",
              locations_text: "Dayton, OH",
              role_type: "internship",
              work_mode: "unspecified",
              clearance_level: "unspecified",
              export_control: "unspecified",
              us_citizenship_required: null,
              class_years_json: "[]",
              degrees: [],
              majors: [],
              r2_key: "raw/test-co/1.json.gz",
              posted_at: null,
              expires_at: null,
              extraction_meta_json: "{}",
            },
          ]),
      },
      jobsWrite: {
        upsertExtracted,
        recordCompanyLocations: vi.fn<ReparseCompanyDeps["jobsWrite"]["recordCompanyLocations"]>(
          () => Promise.resolve(0)
        ),
        refreshCompanyRollups: vi.fn<ReparseCompanyDeps["jobsWrite"]["refreshCompanyRollups"]>(() =>
          Promise.resolve({ changed: false })
        ),
      },
      runs: {
        create: () => Promise.resolve(1),
        finish,
      },
      rawStore: {
        get: () =>
          Promise.resolve({
            companySlug: "test-co",
            externalId: "1",
            fetchedAt: "2026-12-20T00:00:00Z",
            sourceUrl: "https://example.com/1",
            summary: { truncated: true },
            detail: { truncated: true, originalLength: 3_000_000 },
          }),
      },
      ats: {
        listJobs: () => Promise.resolve({ jobs: [] }),
        needsExternalDetail: () => false,
        hasDetailFetcher: () => false,
        fetchJobDetail: (_company, summary) => Promise.resolve(summary),
        parseRawPayload: (_company, summary) => summary,
      },
      clock: {
        nowMs: () => Date.parse("2026-12-20T00:00:00Z"),
        nowIso: () => "2026-12-20T00:00:00.000Z",
      },
      runWithConcurrency: forEachWithConcurrency,
    };

    const result = await reparseCompanyFromR2(deps, {
      slug: "test-co",
      name: "Test Co",
      enabled: true,
      websiteUrl: "https://example.com",
      careersUrl: "https://example.com/careers",
      locations: ["Dayton, OH"],
      sectors: ["defense"],
      fetchMode: "http",
      adapter: { type: "greenhouse", boardToken: "test", includeContent: true },
    });

    expect(result).toEqual({ reparsed: 0, skipped: 1, failed: 0 });
    expect(upsertExtracted).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledOnce();
  });
});

describe("shared formatting and normalize helpers", () => {
  it("formats standard daily UTC crons and leaves others intact", () => {
    expect(formatCronUtcSummary("0 6 * * *")).toBe("daily 06:00 UTC");
    expect(formatCronUtcSummary("30 14 * * *")).toBe("daily 14:30 UTC");
    expect(formatCronUtcSummary("0 */6 * * *")).toBe("0 */6 * * *");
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
