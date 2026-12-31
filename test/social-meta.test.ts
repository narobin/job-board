import { describe, expect, it } from "vitest";
import type { WorkerEnv } from "../src/entry/deps.ts";
import { pageRoutes } from "../src/routes/pages.tsx";
import type { CompanyDirectoryRow } from "../src/shared/types/company.ts";
import type { JobDetailRecord } from "../src/shared/types/domain.ts";
import { parseSearchFiltersFromParams } from "../src/steps/queries/filters.ts";
import {
  buildCompaniesSocialMeta,
  buildCompanyProfileSocialMeta,
  buildJobSocialMeta,
  buildSearchSocialMeta,
  buildStatusSocialMeta,
  DEFAULT_THEME_COLOR,
} from "../src/ui/social-meta.ts";
import { TEST_APP_CONFIG, TEST_CONFIG_ENV } from "./helpers/config.ts";

const SAMPLE_COMPANY: CompanyDirectoryRow = {
  slug: "ge-aerospace",
  name: "GE Aerospace",
  enabled: 1,
  paused_reason: null,
  website_url: "https://geaerospace.com",
  careers_url: "https://careers.geaerospace.com",
  adapter_type: "workday",
  detail_mode: "full",
  description: "Commercial and defense propulsion engineering headquartered in Evendale, Ohio.",
  last_scraped_at: "2026-12-27T06:00:00.000Z",
  last_status: "complete",
  last_job_count: 120,
  last_error: null,
  active_count: 120,
  intern_count: 14,
  ohio_count: 35,
  pending_details_count: 0,
  office_count: 4,
  sectors: ["Propulsion"],
  locations: ["Evendale, OH", "Dayton, OH"],
};

const SAMPLE_JOB: JobDetailRecord = {
  id: 42,
  company_slug: "ge-aerospace",
  company_name: "GE Aerospace",
  external_id: "R-12345",
  title: "Propulsion Engineering Intern",
  department: "Turbine Systems",
  source_url: "https://example.com/jobs/42",
  apply_url: "https://example.com/jobs/42/apply",
  status: "active",
  role_type: "internship",
  work_mode: "hybrid",
  pay_min: 30,
  pay_max: 38,
  pay_currency: "USD",
  pay_period: "hourly",
  us_citizenship_required: 1,
  export_control: "itar",
  clearance_level: "secret",
  grad_year_min: 2027,
  grad_year_max: 2028,
  class_years_json: "[]",
  description_text: "Work on turbine tests.",
  qualifications_text: "",
  content_hash: "hash-42",
  locations_text: "Seattle, WA • Evendale, OH • Lynn, MA",
  majors_text: "Aerospace Engineering",
  terms_text: "summer 2027",
  skills_json: "[]",
  summary_snippet: "Hands-on jet engine testing and analysis alongside senior engineers.",
  posted_at: "2026-12-20T12:00:00.000Z",
  expires_at: null,
  first_seen_at: "2026-12-21T06:00:00.000Z",
  last_seen_at: "2026-12-26T06:00:00.000Z",
  archived_at: null,
  r2_key: null,
  missed_runs: 0,
  company_last_scraped_at: "2026-12-27T06:00:00.000Z",
  extraction_meta_json: "{}",
  has_ohio: 1,
  locations: [
    {
      id: 1,
      canonical_key: "seattle-wa-us",
      city: "Seattle",
      state: "WA",
      country: "US",
      metro_area: null,
      display_name: "Seattle, WA",
      is_remote: 0,
      location_raw: "Seattle, WA",
    },
    {
      id: 2,
      canonical_key: "evendale-oh-us",
      city: "Evendale",
      state: "OH",
      country: "US",
      metro_area: "Cincinnati",
      display_name: "Evendale, OH",
      is_remote: 0,
      location_raw: "Evendale, OH",
    },
    {
      id: 3,
      canonical_key: "lynn-ma-us",
      city: "Lynn",
      state: "MA",
      country: "US",
      metro_area: null,
      display_name: "Lynn, MA",
      is_remote: 0,
      location_raw: "Lynn, MA",
    },
  ],
  terms: [{ term: "summer", year: 2027 }],
  degrees: ["bachelors"],
  majors: ["aerospace_engineering"],
};

function createMockDb() {
  const makeStmt = (sql: string, params: unknown[] = []) => ({
    sql,
    params,
    bind(...next: unknown[]) {
      return makeStmt(sql, next);
    },
    first() {
      if (sql.includes("FROM jobs j")) return Promise.resolve(SAMPLE_JOB);
      if (sql.includes("FROM companies")) return Promise.resolve(SAMPLE_COMPANY);
      return Promise.resolve(null);
    },
    all() {
      if (sql.includes("FROM job_locations"))
        return Promise.resolve({ results: SAMPLE_JOB.locations });
      if (sql.includes("FROM job_terms")) return Promise.resolve({ results: SAMPLE_JOB.terms });
      if (sql.includes("FROM job_degrees")) {
        return Promise.resolve({ results: [{ degree_level: "bachelors" }] });
      }
      if (sql.includes("FROM job_majors")) {
        return Promise.resolve({ results: [{ major: "aerospace_engineering" }] });
      }
      if (sql.includes("FROM company_sectors")) {
        return Promise.resolve({
          results: [{ company_slug: "ge-aerospace", sector: "Propulsion" }],
        });
      }
      if (sql.includes("FROM companies c")) return Promise.resolve({ results: [SAMPLE_COMPANY] });
      return Promise.resolve({ results: [] });
    },
  });

  const db = {
    prepare(sql: string) {
      return makeStmt(sql);
    },
    batch(stmts: Array<{ sql: string }>) {
      if (stmts.some((s) => s.sql.includes("AS cnt"))) {
        return Promise.resolve([{ results: [{ cnt: 1 }] }, { results: [SAMPLE_JOB] }]);
      }
      return Promise.resolve(stmts.map(() => ({ results: [] })));
    },
    withSession() {
      return db;
    },
  };
  return db as unknown as D1Database;
}

describe("social meta builders", () => {
  it("builds unfiltered and filtered search previews with canonical URLs", () => {
    const rootUrl = new URL("https://aero.example/");
    const unfiltered = buildSearchSocialMeta(
      rootUrl,
      TEST_APP_CONFIG,
      { allRoles: true },
      1240,
      180
    );
    expect(unfiltered.title).toBe("AeroSearch OH");
    expect(unfiltered.canonicalUrl).toBe("https://aero.example/");
    expect(unfiltered.imageUrl).toBe("https://aero.example/og-default.png");
    expect(unfiltered.description).toContain("1,240 active US postings");
    expect(unfiltered.description).toContain("180 in Ohio");

    const filteredUrl = new URL("https://aero.example/?state=OH&q=propulsion&view=preview&page=3");
    const filters = parseSearchFiltersFromParams(filteredUrl, TEST_APP_CONFIG.db);
    const filtered = buildSearchSocialMeta(filteredUrl, TEST_APP_CONFIG, filters, 1, 1);
    expect(filtered.canonicalUrl).toBe("https://aero.example/?q=propulsion&state=OH");
    expect(filtered.title).not.toContain("AeroSearch OH —");
    expect(filtered.title).toContain("Ohio");
    expect(filtered.description).toContain("1 matching posting");
  });

  it("prioritizes Ohio location, pay, term, and archived prefix for job detail previews", () => {
    const url = new URL("https://aero.example/jobs/42");
    const meta = buildJobSocialMeta(url, TEST_APP_CONFIG, SAMPLE_JOB);
    expect(meta.title).toBe("Propulsion Engineering Intern — GE Aerospace");
    expect(meta.canonicalUrl).toBe("https://aero.example/jobs/42");
    expect(meta.description).toBe(
      "Internship · Evendale, OH (+2 more) · $30–$38/hr · Summer 2027 · Hybrid"
    );

    const archived = buildJobSocialMeta(url, TEST_APP_CONFIG, {
      ...SAMPLE_JOB,
      status: "archived",
      pay_min: null,
      pay_max: null,
      work_mode: "onsite",
      terms: [],
      locations: [],
      summary_snippet: "A".repeat(260),
    });
    expect(archived.title).toBe("[Archived] Propulsion Engineering Intern — GE Aerospace");
    expect(archived.description.length).toBeLessThanOrEqual(180);
    expect(archived.description.endsWith("…")).toBe(true);
  });

  it("builds companies directory, profile, and status meta cleanly", () => {
    const dir = buildCompaniesSocialMeta(
      new URL("https://aero.example/companies?sector=Propulsion&q=ge"),
      TEST_APP_CONFIG,
      1,
      "ge",
      "Propulsion"
    );
    expect(dir.canonicalUrl).toBe("https://aero.example/companies?q=ge&sector=Propulsion");
    expect(dir.title).toBe("Propulsion Companies");
    expect(dir.description).toContain("1 curated Ohio aerospace & adjacent employer");

    const profile = buildCompanyProfileSocialMeta(
      new URL("https://aero.example/companies/ge-aerospace?tab=ohio"),
      TEST_APP_CONFIG,
      SAMPLE_COMPANY,
      "ohio"
    );
    expect(profile.title).toBe("GE Aerospace — Ohio");
    expect(profile.canonicalUrl).toBe("https://aero.example/companies/ge-aerospace?tab=ohio");
    expect(profile.description).toContain("14 internships · 35 in Ohio · 120 US roles.");

    const status = buildStatusSocialMeta(new URL("https://aero.example/status"), TEST_APP_CONFIG, {
      total: 117,
      failed: 0,
      skipped: 1,
      pendingDetails: 1,
    });
    expect(status.title).toBe("Scrape Status");
    expect(status.description).toBe(
      "117 configured employers · 0 failed · 1 skipped · 1 pending detail."
    );
  });
});

describe("SSR HTML head meta tags", () => {
  it("renders Open Graph, Twitter Card, canonical, theme-color, and apple-touch-icon tags", async () => {
    const env = {
      ...TEST_CONFIG_ENV,
      DB: createMockDb(),
      ENVIRONMENT: "production",
    } as WorkerEnv;

    const routes = [
      { path: "https://aero.example/", expectedTitle: "AeroSearch OH" },
      {
        path: "https://aero.example/jobs/42",
        expectedTitle: "Propulsion Engineering Intern — GE Aerospace",
      },
      { path: "https://aero.example/companies", expectedTitle: "Companies" },
      {
        path: "https://aero.example/companies/ge-aerospace?tab=intern",
        expectedTitle: "GE Aerospace — Internships",
      },
      { path: "https://aero.example/status", expectedTitle: "Scrape Status" },
    ];

    for (const route of routes) {
      const res = await pageRoutes.request(route.path, {}, env);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain(`<meta name="theme-color" content="${DEFAULT_THEME_COLOR}"/>`);
      expect(html).toContain(
        '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"/>'
      );
      expect(html).toContain(`<meta property="og:title" content="${route.expectedTitle}"/>`);
      expect(html).toContain(
        '<meta property="og:image" content="https://aero.example/og-default.png"/>'
      );
      expect(html).toContain('<meta property="og:image:width" content="1200"/>');
      expect(html).toContain('<meta property="og:image:height" content="630"/>');
      expect(html).toContain('<meta name="twitter:card" content="summary_large_image"/>');
      expect(html).toContain('<link rel="canonical" href="');
    }
  });
});
