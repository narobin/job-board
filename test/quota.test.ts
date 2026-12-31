import { describe, expect, it, vi } from "vitest";
import { getDataVersion } from "../src/adapters/d1/cache-meta.ts";
import { createJobReadRepo } from "../src/adapters/d1/jobs-read.ts";
import { createJobWriteRepo } from "../src/adapters/d1/jobs-write.ts";
import { refreshCompanyRollups } from "../src/adapters/d1/rollups.ts";
import { getSharedThrottle, resolveThrottleKey } from "../src/adapters/ats/client.ts";
import { createHostThrottle, createScrapeContext, HttpError } from "../src/adapters/http/client.ts";
import {
  isD1QuotaError,
  isRateLimitError,
  isSubrequestLimitError,
  secondsUntilNextUtcMidnight,
} from "../src/shared/errors.ts";
import type { CompanyConfig } from "../src/shared/types/company.ts";
import type { QueueProducers } from "../src/shared/types/deps.ts";
import type { ExistingJobState } from "../src/shared/types/domain.ts";
import { createScrapeCounters } from "../src/steps/scrape/candidates.ts";
import { createHydrationState, processCandidate } from "../src/steps/scrape/hydrate.ts";
import { recordFailedRun } from "../src/steps/scrape/outcome.ts";
import { triggerAllScrapes } from "../src/workflows/trigger-scrapes.ts";
import { TEST_APP_CONFIG } from "./helpers/config.ts";

function makeTestCompany(
  slug: string,
  type: "workday" | "eightfold" | "greenhouse"
): CompanyConfig {
  return {
    slug,
    name: slug,
    enabled: true,
    websiteUrl: "https://example.com",
    careersUrl: "https://example.com/careers",
    locations: [],
    sectors: ["defense"],
    fetchMode: "http",
    adapter:
      type === "workday"
        ? {
            type: "workday",
            host: "x.wd1.myworkdayjobs.com",
            tenant: "x",
            site: "s",
            pageSize: 20,
            fetchDetails: true,
            maxPages: 5,
          }
        : type === "eightfold"
          ? {
              type: "eightfold",
              origin: "https://x.eightfold.ai",
              domain: "x.com",
              location: "US",
              pageSize: 10,
              maxPages: 5,
              pageDelayMs: 1200,
              fetchDetails: true,
            }
          : { type: "greenhouse", boardToken: "x", includeContent: true },
  };
}

describe("D1 quota error handling", () => {
  it("classifies official Cloudflare D1 free-tier read and write limit errors", () => {
    expect(
      isD1QuotaError(
        new Error(
          "Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue."
        )
      )
    ).toBe("read");
    expect(
      isD1QuotaError(
        new Error(
          "Your account has exceeded D1's free tier daily row write limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue."
        )
      )
    ).toBe("write");
    expect(isD1QuotaError(new Error("no such table: jobs"))).toBeNull();
    expect(isD1QuotaError(new Error("HTTP 429 Too Many Requests"))).toBeNull();
  });

  it("computes seconds until next 00:00 UTC with a minimum floor", () => {
    const noonUtc = Date.parse("2026-12-27T12:00:00.000Z");
    expect(secondsUntilNextUtcMidnight(noonUtc)).toBe(43_200);

    const nearMidnightUtc = Date.parse("2026-12-27T23:59:50.000Z");
    expect(secondsUntilNextUtcMidnight(nearMidnightUtc)).toBe(60);
  });

  it("falls back to the last-known cached data_version when D1 errors after TTL expiry", async () => {
    let shouldFail = false;
    const db = {
      prepare() {
        return {
          first() {
            if (shouldFail) {
              return Promise.reject(
                new Error("Your account has exceeded D1's free tier daily row read limit.")
              );
            }
            return Promise.resolve({ data_version: 7 });
          },
        };
      },
    } as unknown as D1Database;

    const first = await getDataVersion(db, 60_000, 1_000_000);
    expect(first).toBe(7);

    shouldFail = true;
    const staleFallback = await getDataVersion(db, 60_000, 1_070_000);
    expect(staleFallback).toBe(7);
  });

  it("preserves the original scrape error even if recording failure state in D1 also fails", async () => {
    const warn = vi.fn<(msg: string, meta?: Record<string, unknown>) => void>();
    const error = vi.fn<(msg: string, meta?: Record<string, unknown>) => void>();
    const result = await recordFailedRun(
      {
        companies: {
          updateScrapeStatus: () =>
            Promise.reject(
              new Error("Your account has exceeded D1's free tier daily row write limit.")
            ),
        },
        runs: {
          finish: () =>
            Promise.reject(
              new Error("Your account has exceeded D1's free tier daily row write limit.")
            ),
        },
        clock: {
          nowMs: () => 0,
          nowIso: () => "2026-12-27T05:00:00.000Z",
        },
        log: {
          info: () => undefined,
          warn,
          error,
        },
      },
      {
        slug: "test-co",
        name: "Test Co",
        enabled: true,
        websiteUrl: "https://example.com",
        careersUrl: "https://example.com/careers",
        locations: [],
        sectors: ["defense"],
        fetchMode: "http",
        adapter: { type: "greenhouse", boardToken: "test", includeContent: true },
      },
      1,
      createScrapeCounters(),
      { truncated: false, truncationReason: undefined },
      new Error("Your account has exceeded D1's free tier daily row write limit."),
      250
    );

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toContain("daily row write limit");
    expect(warn).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledOnce();
  });

  it("classifies Cloudflare subrequest and API request limit errors", () => {
    expect(
      isSubrequestLimitError(
        new Error(
          "Too many subrequests by single Worker invocation. To configure this limit, refer to..."
        )
      )
    ).toBe(true);
    expect(
      isSubrequestLimitError(new Error("Too many API requests by single Worker invocation."))
    ).toBe(true);
    expect(isSubrequestLimitError(new Error("HTTP 429 Too Many Requests"))).toBe(false);
  });

  it("keeps refreshCompanyRollups below D1's compound SELECT limit and merges all batch facet queries", async () => {
    const capturedSql: string[] = [];
    const db = {
      prepare(sql: string) {
        return {
          sql,
          bind() {
            return this;
          },
        };
      },
      batch(stmts: Array<{ sql: string }>) {
        if (capturedSql.length === 0) {
          for (const s of stmts) {
            capturedSql.push(s.sql);
          }
          return Promise.resolve([
            { results: [], meta: { rows_read: 0, rows_written: 0 } },
            {
              results: [
                {
                  active_count: 1,
                  intern_count: 1,
                  ohio_count: 1,
                  pending_details_count: 0,
                  office_count: 1,
                },
              ],
              meta: { rows_read: 1, rows_written: 0 },
            },
            { results: [], meta: { rows_read: 0, rows_written: 0 } },
            {
              results: [{ dimension: "state", key: "OH", all_count: 1, student_count: 1 }],
              meta: { rows_read: 1, rows_written: 0 },
            },
            ...Array.from({ length: 5 }, () => ({
              results: [],
              meta: { rows_read: 0, rows_written: 0 },
            })),
          ]);
        }
        return Promise.resolve(
          stmts.map(() => ({ results: [], meta: { rows_read: 0, rows_written: 1 } }))
        );
      },
    } as unknown as D1Database;

    const res = await refreshCompanyRollups(db, "test-co", "2026-12-27T18:00:00.000Z", {
      inClauseChunkSize: 90,
      defaultUiRoleFilter: ["internship", "coop", "fellowship"],
    });
    expect(res.changed).toBe(true);
    expect(capturedSql.length).toBe(9);
    const ohioMetroSql = capturedSql[4] ?? "";
    expect(ohioMetroSql).toContain("j.has_ohio = 1");
    expect(ohioMetroSql).toContain("CROSS JOIN job_locations");
    expect(ohioMetroSql).toContain("CROSS JOIN locations");
    for (const sql of capturedSql) {
      expect((sql.match(/\bUNION\b/gi) ?? []).length).toBeLessThanOrEqual(4);
    }
  });

  it("skips R2 puts for detailPending rows, short-circuits unchanged pending rows, and trips subrequest circuit breaker", async () => {
    const company: CompanyConfig = {
      slug: "eaton",
      name: "Eaton",
      enabled: true,
      websiteUrl: "https://example.com",
      careersUrl: "https://example.com/careers",
      locations: ["Beachwood, OH"],
      sectors: ["systems"],
      fetchMode: "http",
      adapter: {
        type: "eightfold",
        origin: "https://eaton.eightfold.ai",
        domain: "eaton.com",
        location: "United States",
        pageSize: 10,
        maxPages: 10,
        pageDelayMs: 0,
        fetchDetails: true,
      },
    };

    const rawPut = vi.fn<() => Promise<string | null>>(() =>
      Promise.resolve("raw/eaton/1.json.gz")
    );
    const fetchJobDetail = vi.fn<() => Promise<never>>(() =>
      Promise.reject(new Error("Too many subrequests by single Worker invocation."))
    );
    const markDetailFetchFailure = vi.fn<() => Promise<void>>(() => Promise.resolve());
    const warn = vi.fn<(msg: string, meta?: Record<string, unknown>) => void>();
    const state = createHydrationState(
      { refreshBudget: 0, primaryBudget: 5, aiEnrichBudget: 0 },
      true,
      true,
      "2026-12-27T18:00:00.000Z",
      TEST_APP_CONFIG
    );
    const counters = createScrapeCounters();
    const deps = {
      jobsWrite: {
        touchDetailMetadata: vi.fn<() => Promise<void>>(() => Promise.resolve()),
        markDetailFetchFailure,
      },
      rawStore: { put: rawPut },
      queues: {
        hasEnrichQueue: false,
        sendEnrichBatch: vi.fn<() => Promise<void>>(() => Promise.resolve()),
      },
      ats: {
        listJobs: () => Promise.resolve({ jobs: [] }),
        needsExternalDetail: () => true,
        hasDetailFetcher: () => true,
        fetchJobDetail,
        parseRawPayload: (_c: CompanyConfig, s: never) => s,
      },
      log: { info: () => undefined, warn, error: () => undefined },
    };

    const existingPending: ExistingJobState = {
      id: 10,
      external_id: "p1",
      content_hash: "abc",
      status: "active",
      r2_key: null,
      missed_runs: 0,
      extraction_meta_json: '{"detailPending":true}',
    };

    // First candidate hits subrequest cap and trips the breaker without calling markDetailFetchFailure
    await processCandidate(
      deps,
      company,
      {
        summary: {
          externalId: "p1",
          title: "Intern",
          sourceUrl: "https://example.com/p1",
          locationHints: ["Beachwood, OH"],
          raw: {},
        },
        score: 100,
        need: "pending",
        existing: existingPending,
        existingMeta: {
          detailPending: true,
          detailGone: false,
          detailAttempts: 0,
          detailFetchedAt: null,
          sourceUpdatedAt: null,
          rawFp: undefined,
        },
      },
      state,
      counters
    );
    expect(state.subrequestLimitHit).toBe(true);
    expect(fetchJobDetail).toHaveBeenCalledOnce();
    expect(markDetailFetchFailure).not.toHaveBeenCalled();

    // Second active pending candidate must short-circuit without calling fetchJobDetail or R2
    await processCandidate(
      deps,
      company,
      {
        summary: {
          externalId: "p2",
          title: "Intern 2",
          sourceUrl: "https://example.com/p2",
          locationHints: ["Beachwood, OH"],
          raw: {},
        },
        score: 100,
        need: "pending",
        existing: { ...existingPending, id: 11, external_id: "p2" },
        existingMeta: {
          detailPending: true,
          detailGone: false,
          detailAttempts: 0,
          detailFetchedAt: null,
          sourceUpdatedAt: null,
          rawFp: undefined,
        },
      },
      state,
      counters
    );
    expect(fetchJobDetail).toHaveBeenCalledOnce();

    // Unseen candidate queues a batch insert with r2Key = null (skips R2 put)
    await processCandidate(
      deps,
      company,
      {
        summary: {
          externalId: "u1",
          title: "New Intern",
          sourceUrl: "https://example.com/u1",
          locationHints: ["Beachwood, OH"],
          raw: {},
        },
        score: 100,
        need: "unseen",
        existing: undefined,
        existingMeta: {
          detailPending: false,
          detailGone: false,
          detailAttempts: 0,
          detailFetchedAt: null,
          sourceUpdatedAt: null,
          rawFp: undefined,
        },
      },
      state,
      counters
    );
    expect(rawPut).not.toHaveBeenCalled();
    expect(state.pendingUpserts).toHaveLength(1);
    expect(state.pendingUpserts[0]?.input.r2Key).toBeNull();
    expect(state.pendingUpserts[0]?.detailPending).toBe(true);
  });

  it("staggers workday and eightfold queue dispatches with increasing delaySeconds", async () => {
    const sendScrapeBatch = vi.fn<QueueProducers["sendScrapeBatch"]>(() => Promise.resolve());

    await triggerAllScrapes(
      {
        config: TEST_APP_CONFIG,
        companies: {
          listEnabledConfigs: () =>
            Promise.resolve([
              makeTestCompany("wd1", "workday"),
              makeTestCompany("wd2", "workday"),
              makeTestCompany("ef1", "eightfold"),
              makeTestCompany("ef2", "eightfold"),
              makeTestCompany("gh1", "greenhouse"),
            ]),
          updateScrapeStatus: () => Promise.resolve(),
        },
        jobsRead: { getCompanyJobsMap: () => Promise.resolve(new Map()) },
        jobsWrite: {
          warmLocations: () => Promise.resolve(),
          upsertBatch: () => Promise.resolve([]),
          touchUnchanged: () => Promise.resolve(0),
          touchDetailMetadata: () => Promise.resolve(),
          markDetailFetchFailure: () => Promise.resolve(),
          recordCompanyLocations: () => Promise.resolve(0),
          refreshCompanyRollups: () => Promise.resolve({ changed: false }),
          applyMissedRuns: () => Promise.resolve({ archivedCount: 0, r2KeysToDelete: [] }),
        },
        runs: {
          reapStale: () => Promise.resolve(0),
          create: () => Promise.resolve(1),
          finish: () => Promise.resolve(),
        },
        rawStore: { put: () => Promise.resolve(null), deleteMany: () => Promise.resolve() },
        queues: {
          hasScrapeQueue: true,
          hasEnrichQueue: false,
          sendScrapeBatch,
          sendEnrichBatch: () => Promise.resolve(),
        },
        ats: {
          listJobs: () => Promise.resolve({ jobs: [] }),
          needsExternalDetail: () => false,
          hasDetailFetcher: () => false,
          fetchJobDetail: (_c, s) => Promise.resolve(s),
          parseRawPayload: (_c, s) => s,
        },
        clock: { nowMs: () => 0, nowIso: () => "2026-12-27T18:00:00.000Z" },
        log: { info: () => undefined, warn: () => undefined, error: () => undefined },
        runWithConcurrency: () => Promise.resolve(),
      },
      "cron",
      { inline: false }
    );

    expect(sendScrapeBatch).toHaveBeenCalledOnce();
    const sent = (
      sendScrapeBatch.mock.calls[0] as unknown as [
        Array<{ body: { companySlug: string }; delaySeconds?: number }>,
      ]
    )[0];
    expect(sent.map((m) => [m.body.companySlug, m.delaySeconds])).toEqual([
      ["wd1", 0],
      ["wd2", 20],
      ["ef1", 0],
      ["ef2", 30],
      ["gh1", 0],
    ]);
  });

  it("classifies HTTP 429 rate-limit errors accurately", () => {
    expect(isRateLimitError(new HttpError(429, "Too Many Requests", "https://x", ""))).toBe(true);
    expect(isRateLimitError(new HttpError(500, "Server Error", "https://x", ""))).toBe(false);
    expect(isRateLimitError("HTTP 429 Too Many Requests for https://x")).toBe(true);
    expect(isRateLimitError(new Error("network timeout"))).toBe(false);
  });

  it("trips the 429 circuit breaker after 5 consecutive failures without incrementing detailAttempts", async () => {
    const company = makeTestCompany("wd-co", "workday");
    const fetchJobDetail = vi.fn<() => Promise<never>>(() =>
      Promise.reject(new HttpError(429, "Too Many Requests", "https://example.com/job", ""))
    );
    const markDetailFetchFailure = vi.fn<() => Promise<void>>(() => Promise.resolve());
    const warn = vi.fn<(msg: string, meta?: Record<string, unknown>) => void>();
    const state = createHydrationState(
      { refreshBudget: 0, primaryBudget: 10, aiEnrichBudget: 0 },
      true,
      true,
      "2026-12-27T18:00:00.000Z",
      TEST_APP_CONFIG
    );
    const counters = createScrapeCounters();
    const deps = {
      jobsWrite: {
        touchDetailMetadata: vi.fn<() => Promise<void>>(() => Promise.resolve()),
        markDetailFetchFailure,
      },
      rawStore: { put: vi.fn<() => Promise<string | null>>(() => Promise.resolve(null)) },
      queues: {
        hasEnrichQueue: false,
        sendEnrichBatch: vi.fn<() => Promise<void>>(() => Promise.resolve()),
      },
      ats: {
        listJobs: () => Promise.resolve({ jobs: [] }),
        needsExternalDetail: () => true,
        hasDetailFetcher: () => true,
        fetchJobDetail,
        parseRawPayload: (_c: CompanyConfig, s: never) => s,
      },
      log: { info: () => undefined, warn, error: () => undefined },
    };

    for (let i = 1; i <= 7; i++) {
      const existing: ExistingJobState = {
        id: i,
        external_id: `j${i}`,
        content_hash: "h",
        status: "active",
        r2_key: null,
        missed_runs: 0,
        extraction_meta_json: '{"detailPending":true}',
      };
      await processCandidate(
        deps,
        company,
        {
          summary: {
            externalId: `j${i}`,
            title: `Job ${i}`,
            sourceUrl: `https://example.com/j${i}`,
            locationHints: ["Dayton, OH"],
            raw: {},
          },
          score: 100,
          need: "pending",
          existing,
          existingMeta: {
            detailPending: true,
            detailGone: false,
            detailAttempts: 0,
            detailFetchedAt: null,
            sourceUpdatedAt: null,
            rawFp: undefined,
          },
        },
        state,
        counters
      );
    }

    expect(state.rateLimitHit).toBe(true);
    expect(fetchJobDetail).toHaveBeenCalledTimes(5);
    expect(markDetailFetchFailure).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("shares 429 cooldown and AIMD spacing across requests sharing a HostThrottle", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("", { status: 429, headers: { "Retry-After": "2" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    try {
      const throttle = createHostThrottle();
      const ctx = createScrapeContext({}, "wd-co", {
        http: { ...TEST_APP_CONFIG.http, retryAttempts: 1 },
        throttle,
        clock: { nowMs: () => Date.now(), nowIso: () => new Date(Date.now()).toISOString() },
      });

      const pending = ctx.fetchJson<{ ok: boolean }>("https://example.com/jobs");
      await vi.runAllTimersAsync();
      const result = await pending;

      expect(result).toEqual({ ok: true });
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(throttle.consecutive429s).toBe(0);
      expect(throttle.minSpacingMs).toBe(250);
    } finally {
      fetchSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("shares a single module-level throttle across Workday companies while isolating other adapters", () => {
    const wdA = resolveThrottleKey({
      slug: "snc",
      adapter: {
        type: "workday",
        host: "snc.wd1.myworkdayjobs.com",
        tenant: "snc",
        site: "SNC",
        pageSize: 20,
        maxPages: 5,
        fetchDetails: true,
      },
    });
    const wdB = resolveThrottleKey({
      slug: "vantor",
      adapter: {
        type: "workday",
        host: "maxar.wd1.myworkdayjobs.com",
        tenant: "maxar",
        site: "Vantor",
        pageSize: 20,
        maxPages: 5,
        fetchDetails: true,
      },
    });
    const gh = resolveThrottleKey({
      slug: "spacex",
      adapter: { type: "greenhouse", boardToken: "spacex", includeContent: true },
    });

    expect(wdA).toBe("workday");
    expect(wdB).toBe("workday");
    expect(getSharedThrottle(wdA)).toBe(getSharedThrottle(wdB));
    expect(gh).toBe("spacex");
    expect(getSharedThrottle(gh)).not.toBe(getSharedThrottle(wdA));
  });
});

describe("D1 query and batching optimizations", () => {
  it("uses company_facet_counts for single-filter totals and IN-subquery counts with EXISTS data scans on multi-filter searches", async () => {
    const batchSqls: string[][] = [];
    const db = {
      prepare(sql: string) {
        return {
          sql,
          bind() {
            return this;
          },
          all() {
            return Promise.resolve({ results: [], meta: { rows_read: 0, rows_written: 0 } });
          },
          first() {
            return Promise.resolve({ cnt: 0 });
          },
        };
      },
      batch(stmts: Array<{ sql: string }>) {
        batchSqls.push(stmts.map((s) => s.sql));
        return Promise.resolve([
          { results: [{ cnt: 42 }], meta: { rows_read: 1, rows_written: 0 } },
          { results: [], meta: { rows_read: 0, rows_written: 0 } },
        ]);
      },
    } as unknown as D1Database;

    const repo = createJobReadRepo(db, {
      defaultPageSize: 25,
      maxPageSize: 100,
      defaultUiRoleFilter: ["internship", "coop", "fellowship"],
    });

    const singleMajor = await repo.search({ allRoles: true, major: "aerospace", page: 1 });
    expect(singleMajor.total).toBe(42);
    expect(batchSqls[0]?.[0]).toContain("company_facet_counts");

    const singleTerm = await repo.search({ allRoles: true, term: "summer", page: 1 });
    expect(singleTerm.total).toBe(42);
    expect(batchSqls[1]?.[0]).toContain("company_facet_counts");

    const singleMetro = await repo.search({
      allRoles: true,
      state: "OH",
      metro: "Dayton",
      page: 1,
    });
    expect(singleMetro.total).toBe(42);
    expect(batchSqls[2]?.[0]).toContain("company_facet_counts");

    await repo.search({
      allRoles: true,
      major: "aerospace",
      hasPay: true,
      page: 2,
    });
    const multiCountSql = batchSqls[3]?.[0] ?? "";
    const multiDataSql = batchSqls[3]?.[1] ?? "";
    expect(multiCountSql).toContain("j.id IN (SELECT jm.job_id FROM job_majors jm");
    expect(multiDataSql).toContain("EXISTS (SELECT 1 FROM job_majors jm");
  });

  it("caches rollup facets per data_version and invalidates when version changes", async () => {
    let dataVersion = 10;
    let facetBatchCalls = 0;
    const db = {
      prepare(sql: string) {
        return {
          sql,
          bind() {
            return this;
          },
          first() {
            if (sql.includes("cache_meta")) {
              return Promise.resolve({ data_version: dataVersion });
            }
            return Promise.resolve(null);
          },
        };
      },
      batch(stmts: Array<{ sql: string }>) {
        facetBatchCalls++;
        return Promise.resolve(
          stmts.map(() => ({ results: [], meta: { rows_read: 0, rows_written: 0 } }))
        );
      },
    } as unknown as D1Database;

    const repo = createJobReadRepo(db, {
      defaultPageSize: 25,
      maxPageSize: 100,
      defaultUiRoleFilter: ["internship", "coop", "fellowship"],
      facetCacheTtlMs: 10,
    });

    await repo.getFacets({ allRoles: true }, { mode: "ui", includeOhioMetros: false });
    await repo.getFacets({ allRoles: true }, { mode: "ui", includeOhioMetros: false });
    expect(facetBatchCalls).toBe(1);

    await new Promise((resolve) => setTimeout(resolve, 20));
    dataVersion = 11;
    await repo.getFacets({ allRoles: true }, { mode: "ui", includeOhioMetros: false });
    expect(facetBatchCalls).toBe(2);
  });

  it("skips per-job rollup refresh and cache_meta bump when deferRollup is true", async () => {
    const executedSql: string[] = [];
    const db = {
      prepare(sql: string) {
        return {
          sql,
          bind() {
            return this;
          },
          run() {
            executedSql.push(sql);
            return Promise.resolve({ meta: { rows_read: 1, rows_written: 1 } });
          },
        };
      },
      batch() {
        executedSql.push("BATCH");
        return Promise.resolve([]);
      },
    } as unknown as D1Database;

    const writeRepo = createJobWriteRepo(db, {
      inClauseChunkSize: 90,
      defaultUiRoleFilter: ["internship", "coop", "fellowship"],
    });

    await writeRepo.applyEnrichmentPatch(42, {
      roleType: "internship",
      companySlug: "test-co",
      updatedAt: "2026-12-31T00:00:00.000Z",
      extractionMeta: { clefVersion: 1 },
      deferRollup: true,
    });

    expect(executedSql).toHaveLength(1);
    expect(executedSql[0]).toContain("UPDATE jobs SET");
    expect(executedSql.some((s) => s.includes("cache_meta") || s === "BATCH")).toBe(false);
  });
});
