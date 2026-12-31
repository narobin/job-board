import { describe, expect, it, vi } from "vitest";
import type { WorkerEnv } from "../src/entry/deps.ts";
import { feedRoutes } from "../src/routes/feeds.ts";
import {
  buildFeedQueryString,
  buildFeedTitle,
  escapeXml,
  hasActiveSearchFilters,
  resolveItemPublishedIso,
  stripInvalidXmlChars,
  toRfc2822,
  toRfc3339,
  type FeedJobItem,
} from "../src/shared/feeds.ts";
import { parseSearchFiltersFromParams } from "../src/steps/queries/filters.ts";
import { renderAtomFeed, renderRssFeed } from "../src/ui/feeds/render.ts";
import { TEST_APP_CONFIG, TEST_CONFIG_ENV } from "./helpers/config.ts";

const SAMPLE_JOB: FeedJobItem = {
  id: 42,
  company_slug: "ge-aerospace",
  company_name: "GE Aerospace",
  title: 'Propulsion Intern <Summer> & "Co-op"',
  source_url: "https://example.com/jobs/42",
  apply_url: "https://example.com/jobs/42/apply",
  status: "active",
  role_type: "internship",
  work_mode: "onsite",
  pay_min: 30,
  pay_max: 38,
  pay_currency: "USD",
  pay_period: "hourly",
  us_citizenship_required: 1,
  export_control: "itar",
  clearance_level: "secret",
  locations_text: "Evendale, OH • Lynn, MA",
  majors_text: "Aerospace Engineering, Mechanical Engineering",
  terms_text: "summer 2027",
  summary_snippet: "Work on turbine & combustor tests\u0007 in Ohio.",
  posted_at: "2026-12-20T12:00:00.000Z",
  first_seen_at: "2026-12-21T06:00:00.000Z",
  has_ohio: 1,
};

function createMockDb(options?: {
  jobs?: Array<FeedJobItem & { last_seen_at: string; archived_at: string | null }>;
  companyRow?: Record<string, unknown> | null;
}) {
  const jobs = options?.jobs ?? [
    {
      ...SAMPLE_JOB,
      last_seen_at: "2026-12-26T06:00:00.000Z",
      archived_at: null,
    },
  ];
  const recordedSql: Array<{ sql: string; params: unknown[] }> = [];

  const makeStmt = (sql: string, params: unknown[] = []) => ({
    sql,
    params,
    bind(...next: unknown[]) {
      return makeStmt(sql, next);
    },
    first() {
      recordedSql.push({ sql, params });
      if (sql.includes("FROM companies")) return Promise.resolve(options?.companyRow ?? null);
      return Promise.resolve(null);
    },
    all() {
      recordedSql.push({ sql, params });
      if (sql.includes("j.first_seen_at")) {
        return Promise.resolve({ results: jobs });
      }
      return Promise.resolve({ results: [] });
    },
  });

  const db = {
    prepare(sql: string) {
      return makeStmt(sql);
    },
    batch(stmts: Array<{ sql: string; params: unknown[] }>) {
      for (const s of stmts) recordedSql.push({ sql: s.sql, params: s.params });
      // Detect searchJobs count+data batch vs hydrateCompanyMeta batch.
      if (stmts.some((s) => s.sql.includes("AS cnt"))) {
        return Promise.resolve([{ results: [{ cnt: jobs.length }] }, { results: jobs }]);
      }
      return Promise.resolve(stmts.map(() => ({ results: [] })));
    },
    withSession() {
      return db;
    },
  } as unknown as D1Database;

  return { db, recordedSql };
}

function makeEnv(db: D1Database, environment: WorkerEnv["ENVIRONMENT"] = "production"): WorkerEnv {
  return {
    ...TEST_CONFIG_ENV,
    DB: db,
    ENVIRONMENT: environment,
  } as WorkerEnv;
}

describe("feed utilities", () => {
  it("strips illegal XML 1.0 control characters while preserving tabs/newlines", () => {
    expect(stripInvalidXmlChars("a\u0000b\u0007c\u000Bd\te\nf")).toBe("abcd\te\nf");
    expect(escapeXml(`<&>"'\u0008`)).toBe("&lt;&amp;&gt;&quot;&apos;");
  });

  it("formats RFC 3339 and RFC 2822 timestamps and rejects invalid values", () => {
    expect(toRfc3339("2026-12-20T12:00:00Z")).toBe("2026-12-20T12:00:00.000Z");
    expect(toRfc2822("2026-12-20T12:00:00Z")).toBe("Sun, 20 Dec 2026 12:00:00 GMT");
    expect(toRfc3339("not-a-date")).toBeNull();
    expect(toRfc2822(null)).toBeNull();
  });

  it("prefers posted_at over first_seen_at for stable entry timestamps", () => {
    expect(resolveItemPublishedIso(SAMPLE_JOB)).toBe("2026-12-20T12:00:00.000Z");
    expect(
      resolveItemPublishedIso({
        posted_at: null,
        first_seen_at: "2026-12-21T06:00:00.000Z",
      })
    ).toBe("2026-12-21T06:00:00.000Z");
  });

  it("strips pagination, view density, limit, and blank params from feed query strings", () => {
    const url = new URL(
      "https://aero.test/?q=propulsion&state=OH&page=3&view=preview&limit=20&term="
    );
    expect(buildFeedQueryString(url)).toBe("q=propulsion&state=OH");
    expect(hasActiveSearchFilters(url)).toBe(true);
    expect(hasActiveSearchFilters(new URL("https://aero.test/?page=2&view=compact"))).toBe(false);
  });

  it("builds descriptive titles for filtered search and company feeds", () => {
    const filters = parseSearchFiltersFromParams(
      new URL("https://aero.test/?state=OH&q=turbine&has_pay=1"),
      TEST_APP_CONFIG.db
    );
    expect(buildFeedTitle(filters, TEST_APP_CONFIG.appName)).toBe(
      "AeroSearch OH — Ohio · All roles · With pay · “turbine”"
    );
    expect(
      buildFeedTitle({}, TEST_APP_CONFIG.appName, { companyName: "GE Aerospace", tab: "intern" })
    ).toBe("AeroSearch OH — GE Aerospace (Internships)");
    expect(
      buildFeedTitle({}, TEST_APP_CONFIG.appName, { companyName: "GE Aerospace", tab: "ohio" })
    ).toBe("AeroSearch OH — GE Aerospace (Ohio)");
    expect(
      buildFeedTitle({}, TEST_APP_CONFIG.appName, { companyName: "GE Aerospace", tab: "all" })
    ).toBe("AeroSearch OH — GE Aerospace");
  });
});

describe("Atom 1.0 and RSS 2.0 rendering", () => {
  it("renders valid Atom 1.0 with internal /jobs/:id links, escaping, and stable timestamps", () => {
    const xml = renderAtomFeed({
      origin: "https://aero.example",
      selfUrl: "https://aero.example/jobs.atom?state=OH",
      alternateHtmlUrl: "https://aero.example/?state=OH",
      appName: TEST_APP_CONFIG.appName,
      title: "AeroSearch OH — Ohio · Internships",
      subtitle: "Ohio aerospace internships",
      items: [SAMPLE_JOB],
    });

    expect(xml).toContain('xmlns="http://www.w3.org/2005/Atom"');
    expect(xml).toContain(
      '<link rel="self" type="application/atom+xml" href="https://aero.example/jobs.atom?state=OH"/>'
    );
    expect(xml).toContain("<id>https://aero.example/jobs/42</id>");
    expect(xml).toContain(
      '<link rel="alternate" type="text/html" href="https://aero.example/jobs/42"/>'
    );
    expect(xml).toContain(
      "<title>[OH] Propulsion Intern &lt;Summer&gt; &amp; &quot;Co-op&quot; — GE Aerospace</title>"
    );
    expect(xml).toContain("<published>2026-12-20T12:00:00.000Z</published>");
    expect(xml).toContain("<updated>2026-12-20T12:00:00.000Z</updated>");
    expect(xml).toContain("<author><name>GE Aerospace</name></author>");
    expect(xml).toContain('<category term="OH" label="Ohio"/>');
    expect(xml).toContain("https://example.com/jobs/42/apply");
    expect(xml).toContain("$30–$38/hr");
    expect(xml).not.toContain("\u0007");
  });

  it("omits company suffix when hideCompany is true and handles empty feeds cleanly", () => {
    const companyXml = renderAtomFeed({
      origin: "https://aero.example",
      selfUrl: "https://aero.example/companies/ge-aerospace/feed.xml",
      alternateHtmlUrl: "https://aero.example/companies/ge-aerospace",
      appName: TEST_APP_CONFIG.appName,
      title: "AeroSearch OH — GE Aerospace",
      subtitle: "Direct postings",
      items: [SAMPLE_JOB],
      hideCompany: true,
    });
    expect(companyXml).toContain(
      "<title>[OH] Propulsion Intern &lt;Summer&gt; &amp; &quot;Co-op&quot;</title>"
    );

    const emptyAtom = renderAtomFeed({
      origin: "https://aero.example",
      selfUrl: "https://aero.example/jobs.atom",
      alternateHtmlUrl: "https://aero.example/",
      appName: TEST_APP_CONFIG.appName,
      title: "Empty",
      subtitle: "None",
      items: [],
    });
    expect(emptyAtom).toContain("<updated>1970-01-01T00:00:00.000Z</updated>");
    expect(emptyAtom).not.toContain("<entry>");
  });

  it("renders RSS 2.0 with content:encoded, dc:creator, atom:link, and guid", () => {
    const xml = renderRssFeed({
      origin: "https://aero.example",
      selfUrl: "https://aero.example/jobs.rss?state=OH",
      alternateHtmlUrl: "https://aero.example/?state=OH",
      appName: TEST_APP_CONFIG.appName,
      title: "AeroSearch OH — Ohio · Internships",
      subtitle: "Ohio aerospace internships",
      items: [SAMPLE_JOB],
    });

    expect(xml).toContain('<rss version="2.0"');
    expect(xml).toContain(
      '<atom:link rel="self" type="application/rss+xml" href="https://aero.example/jobs.rss?state=OH"/>'
    );
    expect(xml).toContain('<guid isPermaLink="true">https://aero.example/jobs/42</guid>');
    expect(xml).toContain("<link>https://aero.example/jobs/42</link>");
    expect(xml).toContain("<pubDate>Sun, 20 Dec 2026 12:00:00 GMT</pubDate>");
    expect(xml).toContain("<dc:creator>GE Aerospace</dc:creator>");
    expect(xml).toContain("<content:encoded><![CDATA[");
    expect(xml).toContain("https://example.com/jobs/42/apply");
    expect(xml).not.toContain("\u0007");
  });
});

describe("feed HTTP routes", () => {
  it("serves /jobs.rss with RSS 2.0 Content-Type, Cache-Control, and filter passthrough", async () => {
    const { db, recordedSql } = createMockDb();
    const res = await feedRoutes.request(
      "https://aero.example/jobs.rss?state=OH&q=turbine&view=preview&page=4",
      {},
      makeEnv(db)
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/rss+xml; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toContain("public, max-age=60");
    const body = await res.text();
    expect(body).toContain('href="https://aero.example/jobs.rss?state=OH&amp;q=turbine"');
    expect(body).toContain("<link>https://aero.example/?state=OH&amp;q=turbine</link>");
    const dataQuery = recordedSql.find((q) => q.sql.includes("j.first_seen_at"));
    expect(dataQuery).toBeDefined();
    expect(dataQuery?.sql).toContain("j.has_ohio = 1");
    expect(dataQuery?.params).toContain("turbine*");
  });

  it("serves /jobs.atom with Atom 1.0 Content-Type and clamps ?limit=", async () => {
    const { db, recordedSql } = createMockDb();
    const res = await feedRoutes.request(
      "https://aero.example/jobs.atom?limit=999",
      {},
      makeEnv(db)
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/atom+xml; charset=utf-8");
    const dataQuery = recordedSql.find((q) => q.sql.includes("j.first_seen_at"));
    expect(dataQuery?.params.at(-2)).toBe(100);
    expect(dataQuery?.params.at(-1)).toBe(0);
  });

  it("serves /companies/:slug/feed.xml as Atom and 404s for unknown companies", async () => {
    vi.restoreAllMocks();
    const missing = createMockDb({ companyRow: null });
    const res404 = await feedRoutes.request(
      "https://aero.example/companies/does-not-exist/feed.xml",
      {},
      makeEnv(missing.db)
    );
    expect(res404.status).toBe(404);

    const found = createMockDb({
      companyRow: {
        slug: "ge-aerospace",
        name: "GE Aerospace",
        enabled: 1,
        paused_reason: null,
        website_url: "https://geaerospace.com",
        careers_url: "https://careers.geaerospace.com",
        adapter_type: "workday",
        detail_mode: "full",
        description: "Jet engines",
        last_scraped_at: null,
        last_status: null,
        last_job_count: null,
        last_error: null,
        active_count: 1,
        intern_count: 1,
        ohio_count: 1,
        pending_details_count: 0,
        office_count: 1,
      },
    });
    const res = await feedRoutes.request(
      "https://aero.example/companies/ge-aerospace/feed.xml?tab=intern",
      {},
      makeEnv(found.db)
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/atom+xml; charset=utf-8");
    const body = await res.text();
    expect(body).toContain("<title>AeroSearch OH — GE Aerospace (Internships)</title>");
    expect(body).toContain('href="https://aero.example/companies/ge-aerospace?tab=intern"');
  });
});
