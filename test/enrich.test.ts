import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { createAiEnricher } from "../src/adapters/ai/clef.ts";
import { createJobWriteRepo } from "../src/adapters/d1/jobs-write.ts";
import { previewRoutes } from "../src/routes/preview.ts";
import {
  buildEnrichmentDbPatch,
  isClefAttemptedForVersion,
  needsClefEnrichment,
  reconstructExtractedJob,
} from "../src/steps/enrich/job.ts";
import { mergePreservedProvenance } from "../src/steps/reparse/payload.ts";
import type { ExtractedJob, JobDetailRecord } from "../src/shared/types/domain.ts";
import type { EnrichQueueMessage } from "../src/shared/types/queues.ts";
import { enqueueClefBackfill } from "../src/workflows/backfill-enrich.ts";
import { enrichJobById, type EnrichJobDeps } from "../src/workflows/enrich-job.ts";
import { scrapeCompany, type ScrapeCompanyDeps } from "../src/workflows/scrape-company.ts";
import { TEST_APP_CONFIG } from "./helpers/config.ts";

function makeJobDetail(overrides: Partial<JobDetailRecord> = {}): JobDetailRecord {
  return {
    id: 42,
    company_slug: "test-aero",
    company_name: "Test Aero",
    external_id: "ext-42",
    title: "Propulsion Engineer Intern",
    department: "Propulsion",
    source_url: "https://example.com/jobs/42",
    apply_url: "https://example.com/jobs/42/apply",
    status: "active",
    role_type: "other",
    work_mode: "unspecified",
    pay_min: null,
    pay_max: null,
    pay_currency: null,
    pay_period: "unspecified",
    us_citizenship_required: null,
    export_control: "unspecified",
    clearance_level: "unspecified",
    grad_year_min: null,
    grad_year_max: null,
    class_years_json: "[]",
    skills_json: "[]",
    description_text: "Work on rocket nozzles onsite in Dayton, OH. ITAR applies.",
    qualifications_text: "",
    summary_snippet: "Work on rocket nozzles.",
    locations_text: "Dayton, OH",
    majors_text: "",
    terms_text: "",
    content_hash: "hash-abc",
    posted_at: "2026-12-01T00:00:00.000Z",
    expires_at: null,
    first_seen_at: "2026-12-01T00:00:00.000Z",
    last_seen_at: "2026-12-01T00:00:00.000Z",
    archived_at: null,
    has_ohio: 1,
    r2_key: "raw/test-aero/ext-42.json.gz",
    missed_runs: 0,
    company_last_scraped_at: null,
    extraction_meta_json: JSON.stringify({ detailFetchedAt: "2026-12-01T00:00:00.000Z" }),
    locations: [
      {
        id: 1,
        canonical_key: "us:oh:dayton",
        city: "Dayton",
        state: "OH",
        country: "US",
        metro_area: "Dayton",
        display_name: "Dayton, OH",
        is_remote: 0,
        location_raw: "Dayton, OH",
      },
    ],
    terms: [],
    degrees: [],
    majors: [],
    ...overrides,
  };
}

function makeExtractedJob(overrides: Partial<ExtractedJob> = {}): ExtractedJob {
  return {
    ...reconstructExtractedJob(makeJobDetail()),
    ...overrides,
  };
}

function makeEnrichDeps(overrides: Partial<EnrichJobDeps> = {}): EnrichJobDeps {
  return {
    config: {
      enabled: true,
      minConfidence: 0.7,
      promptVersion: 2,
      studentRoleTypes: TEST_APP_CONFIG.ingest.defaultUiRoleFilter,
    },
    jobsRead: {
      getDetailById: () => Promise.resolve(makeJobDetail()),
    },
    jobsWrite: {
      applyEnrichmentPatch: vi.fn<EnrichJobDeps["jobsWrite"]["applyEnrichmentPatch"]>(() =>
        Promise.resolve()
      ),
    },
    ai: {
      isAvailable: true,
      enrich: () => Promise.resolve({ rawAnswers: {} }),
    },
    clock: {
      nowMs: () => Date.parse("2026-12-27T00:00:00.000Z"),
      nowIso: () => "2026-12-27T00:00:00.000Z",
    },
    ...overrides,
  };
}

describe("needsClefEnrichment & version marker", () => {
  const studentRoles = TEST_APP_CONFIG.ingest.defaultUiRoleFilter;

  it("flags missing scalar/array fields and scopes classYears to student or unknown roles", () => {
    const complete = makeExtractedJob({
      roleType: "internship",
      workMode: "onsite",
      clearanceLevel: "none",
      exportControl: "itar",
      usCitizenshipRequired: true,
      degreeLevels: ["bachelors"],
      classYears: ["junior"],
      majors: ["aerospace"],
    });
    expect(needsClefEnrichment(complete, studentRoles)).toBe(false);
    expect(needsClefEnrichment({ ...complete, exportControl: "unspecified" }, studentRoles)).toBe(
      true
    );
    expect(needsClefEnrichment({ ...complete, degreeLevels: [] }, studentRoles)).toBe(true);
    expect(needsClefEnrichment({ ...complete, majors: [] }, studentRoles)).toBe(true);
    expect(needsClefEnrichment({ ...complete, classYears: [] }, studentRoles)).toBe(true);

    const fullTimeComplete = { ...complete, roleType: "full_time" as const, classYears: [] };
    expect(needsClefEnrichment(fullTimeComplete, studentRoles)).toBe(false);
    expect(needsClefEnrichment({ ...fullTimeComplete, roleType: "other" }, studentRoles)).toBe(
      true
    );
  });

  it("checks both clefAttemptedHash and clefVersion", () => {
    const meta = JSON.stringify({ clefAttemptedHash: "hash-abc", clefVersion: 1 });
    expect(isClefAttemptedForVersion(meta, "hash-abc", 1)).toBe(true);
    expect(isClefAttemptedForVersion(meta, "hash-abc", 2)).toBe(false);
    expect(isClefAttemptedForVersion(meta, "hash-xyz", 1)).toBe(false);
  });
});

describe("createAiEnricher", () => {
  const studentRoles = TEST_APP_CONFIG.ingest.defaultUiRoleFilter;

  it("sends official model + choice/noul criteria (incl. qualificationsText) and parses outputs", async () => {
    let capturedInput: unknown;
    const fakeAi = {
      run: (_model: string, input: unknown) => {
        capturedInput = input;
        return Promise.resolve({
          model: "clef-flash",
          answers: {
            role_type: {
              type: "choice",
              choice: "coop",
              probabilities: { coop: 0.91, internship: 0.09 },
              confidence: 0.85,
            },
            work_mode: {
              type: "choice",
              choice: "unspecified",
              probabilities: { unspecified: 0.95, onsite: 0.05 },
              confidence: 0.9,
            },
            clearance_level: {
              type: "choice",
              choice: "secret",
              probabilities: { secret: 0.84, unspecified: 0.16 },
              confidence: 0.72,
            },
            export_control: {
              type: "choice",
              choice: "itar",
              probabilities: { itar: 0.88, unspecified: 0.12 },
              confidence: 0.8,
            },
            us_citizenship_required: { type: "noul", noul: 0.12 },
            degree_associate: { type: "noul", noul: 0.1 },
            degree_bachelors: { type: "noul", noul: 0.94 },
            degree_masters: { type: "noul", noul: 0.76 },
            degree_phd: { type: "noul", noul: 0.3 },
            class_year_junior: { type: "noul", noul: 0.82 },
            class_year_senior: { type: "noul", noul: 0.65 },
            major_aerospace: { type: "noul", noul: 0.9 },
            major_mechanical: { type: "noul", noul: 0.73 },
            major_civil: { type: "noul", noul: 0.05 },
          },
          usage: { input_tokens: 500, output_tokens: 0 },
        });
      },
    } as unknown as Ai;

    const enricher = createAiEnricher(
      fakeAi,
      {
        model: "@cf/cloudflare/clef-flash",
        minConfidence: 0.7,
      },
      studentRoles
    );
    const patch = await enricher.enrich(
      makeExtractedJob({
        qualificationsText: "Must hold or be pursuing a B.S. or M.S. in Aerospace Engineering.",
      })
    );

    const body = capturedInput as {
      model: string;
      state: string;
      questions: Record<string, { type: string; criteria?: Record<string, string> }>;
    };
    expect(body.model).toBe("clef-flash");
    expect(body.state).toContain("Role Type: other");
    expect(body.state).toContain("Qualifications:");
    expect(body.state).toContain("B.S. or M.S. in Aerospace Engineering");
    expect(body.questions["role_type"]?.type).toBe("choice");
    expect(body.questions["role_type"]?.criteria).toHaveProperty("coop");
    expect(body.questions["work_mode"]?.criteria).toHaveProperty("unspecified");
    expect(body.questions["us_citizenship_required"]?.type).toBe("noul");
    expect(body.questions["degree_bachelors"]?.type).toBe("noul");
    expect(body.questions["class_year_junior"]?.type).toBe("noul");
    expect(body.questions["major_aerospace"]?.type).toBe("noul");
    expect(body.questions["major_other"]).toBeUndefined();

    expect(patch.roleType).toBe("coop");
    expect(patch.workMode).toBeUndefined();
    expect(patch.clearanceLevel).toBe("secret");
    expect(patch.exportControl).toBe("itar");
    expect(patch.usCitizenshipRequired).toBe(false);
    expect(patch.degreeLevels).toEqual(["bachelors", "masters"]);
    expect(patch.classYears).toEqual(["junior"]);
    expect(patch.majors).toEqual(["aerospace", "mechanical"]);
    expect(patch.confidence).toEqual({
      roleType: 0.91,
      clearanceLevel: 0.84,
      exportControl: 0.88,
      usCitizenshipRequired: 0.88,
      degreeLevels: 0.76,
      classYears: 0.82,
      majors: 0.73,
    });
  });

  it("skips class_year questions on non-student roles", async () => {
    let capturedInput: unknown;
    const fakeAi = {
      run: (_model: string, input: unknown) => {
        capturedInput = input;
        return Promise.resolve({ model: "clef-flash", answers: {} });
      },
    } as unknown as Ai;

    const enricher = createAiEnricher(
      fakeAi,
      { model: "@cf/cloudflare/clef-flash", minConfidence: 0.7 },
      studentRoles
    );
    await enricher.enrich(makeExtractedJob({ roleType: "full_time" }));
    const body = capturedInput as { questions: Record<string, unknown> };
    expect(body.questions["class_year_junior"]).toBeUndefined();
    expect(body.questions["degree_bachelors"]).toBeDefined();
    expect(body.questions["major_aerospace"]).toBeDefined();
  });
});

describe("buildEnrichmentDbPatch", () => {
  it("records actual confidence scores, preserves prior meta, and always stamps version markers", () => {
    const job = makeExtractedJob({ majors: ["mechanical"] });
    const { dbPatch, updatedFields } = buildEnrichmentDbPatch(
      job,
      JSON.stringify({ detailFetchedAt: "2026-12-01T00:00:00.000Z" }),
      {
        roleType: "fellowship",
        workMode: "hybrid",
        degreeLevels: ["bachelors", "masters"],
        classYears: ["junior", "senior"],
        majors: ["aerospace"],
        confidence: {
          roleType: 0.93,
          workMode: 0.78,
          degreeLevels: 0.81,
          classYears: 0.75,
          majors: 0.9,
        },
        rawAnswers: {},
      },
      {
        minConfidence: 0.7,
        promptVersion: 2,
        companySlug: "test-aero",
        updatedAt: "2026-12-27T00:00:00.000Z",
      }
    );

    expect(updatedFields).toEqual(["roleType", "workMode", "degreeLevels", "classYears"]);
    expect(dbPatch.roleType).toBe("fellowship");
    expect(dbPatch.degreeLevels).toEqual(["bachelors", "masters"]);
    expect(dbPatch.classYears).toEqual(["junior", "senior"]);
    expect(dbPatch.majors).toBeUndefined();
    expect(dbPatch.extractionMeta["detailFetchedAt"]).toBe("2026-12-01T00:00:00.000Z");
    expect(dbPatch.extractionMeta["clefAttemptedHash"]).toBe("hash-abc");
    expect(dbPatch.extractionMeta["clefVersion"]).toBe(2);
    expect(dbPatch.extractionMeta["roleType"]).toEqual({ source: "clef-flash", confidence: 0.93 });
    expect(dbPatch.extractionMeta["workMode"]).toEqual({ source: "clef-flash", confidence: 0.78 });
    expect(dbPatch.extractionMeta["degreeLevels"]).toEqual({
      source: "clef-flash",
      confidence: 0.81,
    });
    expect(dbPatch.extractionMeta["classYears"]).toEqual({
      source: "clef-flash",
      confidence: 0.75,
    });
    expect(dbPatch.extractionMeta["majors"]).toBeUndefined();
  });
});

describe("enrichJobById", () => {
  it("handles disabled, missing binding, hash mismatch, already attempted, and force override", async () => {
    const disabled = await enrichJobById(
      makeEnrichDeps({
        config: {
          enabled: false,
          minConfidence: 0.7,
          promptVersion: 2,
          studentRoleTypes: TEST_APP_CONFIG.ingest.defaultUiRoleFilter,
        },
      }),
      42
    );
    expect(disabled.reason).toBe("ai_disabled");

    const missingBinding = await enrichJobById(
      makeEnrichDeps({
        ai: { isAvailable: false, enrich: () => Promise.resolve({ rawAnswers: {} }) },
      }),
      42
    );
    expect(missingBinding.reason).toBe("ai_binding_missing");

    const mismatch = await enrichJobById(makeEnrichDeps(), 42, "stale-hash");
    expect(mismatch.reason).toBe("content_hash_mismatch");

    const attemptedMeta = JSON.stringify({ clefAttemptedHash: "hash-abc", clefVersion: 2 });
    const enrichSpy = vi.fn<EnrichJobDeps["ai"]["enrich"]>(() =>
      Promise.resolve({ workMode: "onsite", confidence: { workMode: 0.9 }, rawAnswers: {} })
    );
    const skipped = await enrichJobById(
      makeEnrichDeps({
        jobsRead: {
          getDetailById: () =>
            Promise.resolve(makeJobDetail({ extraction_meta_json: attemptedMeta })),
        },
        ai: { isAvailable: true, enrich: enrichSpy },
      }),
      42
    );
    expect(skipped.reason).toBe("already_attempted");
    expect(enrichSpy).not.toHaveBeenCalled();

    const applySpy = vi.fn<EnrichJobDeps["jobsWrite"]["applyEnrichmentPatch"]>(() =>
      Promise.resolve()
    );
    const forced = await enrichJobById(
      makeEnrichDeps({
        jobsRead: {
          getDetailById: () =>
            Promise.resolve(makeJobDetail({ extraction_meta_json: attemptedMeta })),
        },
        jobsWrite: { applyEnrichmentPatch: applySpy },
        ai: { isAvailable: true, enrich: enrichSpy },
      }),
      42,
      undefined,
      { force: true }
    );
    expect(forced.updated).toBe(true);
    expect(forced.updatedFields).toEqual(["workMode"]);
    expect(applySpy).toHaveBeenCalledOnce();
  });

  it("persists clefAttemptedHash and clefVersion even when no fields pass threshold", async () => {
    const applySpy = vi.fn<EnrichJobDeps["jobsWrite"]["applyEnrichmentPatch"]>(() =>
      Promise.resolve()
    );
    const res = await enrichJobById(
      makeEnrichDeps({
        jobsWrite: { applyEnrichmentPatch: applySpy },
        ai: { isAvailable: true, enrich: () => Promise.resolve({ rawAnswers: { work_mode: {} } }) },
      }),
      42
    );

    expect(res.updated).toBe(false);
    expect(res.reason).toBe("no_high_confidence_updates");
    expect(applySpy).toHaveBeenCalledOnce();
    const patchArg = applySpy.mock.calls[0]?.[1];
    expect(patchArg?.extractionMeta["clefAttemptedHash"]).toBe("hash-abc");
    expect(patchArg?.extractionMeta["clefVersion"]).toBe(2);
  });
});

describe("mergePreservedProvenance", () => {
  it("keeps clef values when deterministic output is ambiguous/empty and overrides when concrete", () => {
    const meta = JSON.stringify({
      clefAttemptedHash: "hash-abc",
      clefVersion: 2,
      roleType: { source: "clef-flash", confidence: 0.9 },
      workMode: { source: "clef-flash", confidence: 0.85 },
      clearanceLevel: { source: "clef-flash", confidence: 0.8 },
      degreeLevels: { source: "clef-flash", confidence: 0.88 },
      classYears: { source: "clef-flash", confidence: 0.79 },
      majors: { source: "clef-flash", confidence: 0.82 },
    });
    const extracted = makeExtractedJob({
      contentHash: "hash-abc",
      roleType: "other",
      workMode: "remote",
      clearanceLevel: "unspecified",
      degreeLevels: [],
      classYears: ["senior"],
      majors: [],
      provenance: {
        workMode: { source: "regex", confidence: 0.95 },
        classYears: { source: "regex", confidence: 0.85 },
      },
    });

    mergePreservedProvenance(extracted, meta, {
      role_type: "coop",
      work_mode: "onsite",
      clearance_level: "secret",
      export_control: "unspecified",
      us_citizenship_required: null,
      class_years_json: JSON.stringify(["junior"]),
      degrees: ["bachelors"],
      majors: ["aerospace", "other"],
    });

    expect(extracted.roleType).toBe("coop");
    expect(extracted.workMode).toBe("remote");
    expect(extracted.clearanceLevel).toBe("secret");
    expect(extracted.degreeLevels).toEqual(["bachelors"]);
    expect(extracted.classYears).toEqual(["senior"]);
    expect(extracted.majors).toEqual(["aerospace"]);
    expect(extracted.provenance["roleType"]).toEqual({ source: "clef-flash", confidence: 0.9 });
    expect(extracted.provenance["workMode"]).toEqual({ source: "regex", confidence: 0.95 });
    expect(extracted.provenance["degreeLevels"]).toEqual({
      source: "clef-flash",
      confidence: 0.88,
    });
    expect(extracted.provenance["classYears"]).toEqual({ source: "regex", confidence: 0.85 });
    expect(extracted.provenance["majors"]).toEqual({ source: "clef-flash", confidence: 0.82 });
    expect((extracted.provenance as Record<string, unknown>)["clefAttemptedHash"]).toBe("hash-abc");
    expect((extracted.provenance as Record<string, unknown>)["clefVersion"]).toBe(2);
  });
});

describe("enqueueClefBackfill", () => {
  it("enqueues candidates via sendEnrichBatch and respects zero cap/disabled flag", async () => {
    const sendEnrichBatch = vi.fn<(messages: EnrichQueueMessage[]) => Promise<void>>(() =>
      Promise.resolve()
    );
    const disabled = await enqueueClefBackfill({
      config: { enabled: false, backfillPerTick: 250, promptVersion: 1 },
      jobsRead: { listBackfillCandidates: () => Promise.resolve([]) },
      queues: { hasEnrichQueue: true, sendEnrichBatch },
      clock: { nowMs: () => 0, nowIso: () => "2026-12-27T00:00:00.000Z" },
    });
    expect(disabled.reason).toBe("ai_disabled");
    expect(sendEnrichBatch).not.toHaveBeenCalled();

    const active = await enqueueClefBackfill({
      config: { enabled: true, backfillPerTick: 2, promptVersion: 1 },
      jobsRead: {
        listBackfillCandidates: () =>
          Promise.resolve([
            { id: 1, company_slug: "a", content_hash: "h1" },
            { id: 2, company_slug: "b", content_hash: "h2" },
          ]),
      },
      queues: { hasEnrichQueue: true, sendEnrichBatch },
      clock: { nowMs: () => 0, nowIso: () => "2026-12-27T00:00:00.000Z" },
    });
    expect(active.enqueued).toBe(2);
    expect(sendEnrichBatch).toHaveBeenCalledOnce();
    expect(sendEnrichBatch.mock.calls[0]?.[0]).toHaveLength(2);
  });
});

function makeScrapeDeps(
  sendEnrichBatch: (m: EnrichQueueMessage[]) => Promise<void>
): ScrapeCompanyDeps {
  return {
    config: {
      ...TEST_APP_CONFIG,
      ai: { enabled: true, maxJobsPerRun: 10 },
    },
    companies: { updateScrapeStatus: () => Promise.resolve() },
    jobsRead: { getCompanyJobsMap: () => Promise.resolve(new Map()) },
    jobsWrite: {
      warmLocations: () => Promise.resolve(),
      upsertBatch: (inputs) =>
        Promise.resolve(inputs.map((_, idx) => ({ jobId: idx + 1, isNew: true, locationIds: [] }))),
      touchUnchanged: () => Promise.resolve(0),
      touchDetailMetadata: () => Promise.resolve(),
      markDetailFetchFailure: () => Promise.resolve(),
      recordCompanyLocations: () => Promise.resolve(0),
      refreshCompanyRollups: () => Promise.resolve({ changed: true }),
      applyMissedRuns: () => Promise.resolve({ archivedCount: 0, r2KeysToDelete: [] }),
    },
    runs: { create: () => Promise.resolve(1), finish: () => Promise.resolve() },
    rawStore: {
      put: () => Promise.resolve("raw/k.json.gz"),
      deleteMany: () => Promise.resolve(),
    },
    queues: { hasEnrichQueue: true, sendEnrichBatch },
    ats: {
      listJobs: () =>
        Promise.resolve({
          jobs: [
            {
              externalId: "j1",
              title: "Aerospace Engineer",
              sourceUrl: "https://example.com/1",
              locationHints: ["Dayton, OH"],
              raw: {},
            },
            {
              externalId: "j2",
              title: "Systems Engineer",
              sourceUrl: "https://example.com/2",
              locationHints: ["Dayton, OH"],
              raw: {},
            },
          ],
        }),
      needsExternalDetail: () => false,
      hasDetailFetcher: () => false,
      fetchJobDetail: (_c, s) => Promise.resolve(s),
      parseRawPayload: (_c, s) => s,
    },
    clock: {
      nowMs: () => Date.parse("2026-12-27T00:00:00.000Z"),
      nowIso: () => "2026-12-27T00:00:00.000Z",
    },
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    runWithConcurrency: async (items, _c, fn) => {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item !== undefined) await fn(item, i);
      }
    },
  };
}

describe("scrapeCompany AI dispatch", () => {
  const company = {
    slug: "test-aero",
    name: "Test Aero",
    enabled: true,
    websiteUrl: "https://example.com",
    careersUrl: "https://example.com/careers",
    locations: ["Dayton, OH"],
    sectors: ["defense" as const],
    fetchMode: "http" as const,
    adapter: { type: "greenhouse" as const, boardToken: "test", includeContent: true },
  };

  it("batches enrich_job messages in a single sendEnrichBatch call", async () => {
    const sendEnrichBatch = vi.fn<(m: EnrichQueueMessage[]) => Promise<void>>(() =>
      Promise.resolve()
    );
    await scrapeCompany(makeScrapeDeps(sendEnrichBatch), company, "cron");
    expect(sendEnrichBatch).toHaveBeenCalledOnce();
    expect(sendEnrichBatch.mock.calls[0]?.[0]).toHaveLength(2);
  });

  it("calls enrichInline directly instead of enqueueing when provided", async () => {
    const sendEnrichBatch = vi.fn<(m: EnrichQueueMessage[]) => Promise<void>>(() =>
      Promise.resolve()
    );
    const enrichInline = vi.fn<(jobId: number, hash: string) => Promise<void>>(() =>
      Promise.resolve()
    );
    await scrapeCompany(makeScrapeDeps(sendEnrichBatch), company, "dev", { enrichInline });
    expect(sendEnrichBatch).not.toHaveBeenCalled();
    expect(enrichInline).toHaveBeenCalledTimes(2);
  });
});

describe("previewRoutes guards", () => {
  const app = new Hono<{
    Bindings: { ENVIRONMENT: string; PREVIEW_ADMIN_TOKEN?: string | undefined };
  }>();
  app.route(
    "/__preview",
    previewRoutes as unknown as Hono<{
      Bindings: { ENVIRONMENT: string; PREVIEW_ADMIN_TOKEN?: string | undefined };
    }>
  );

  it("returns 404 outside preview and 401/503 without valid token in preview", async () => {
    const prodRes = await app.request(
      "/__preview/enrich/1",
      { method: "POST" },
      {
        ENVIRONMENT: "production",
      }
    );
    expect(prodRes.status).toBe(404);

    const devRes = await app.request(
      "/__preview/enrich/1",
      { method: "POST" },
      {
        ENVIRONMENT: "development",
      }
    );
    expect(devRes.status).toBe(404);

    const unconfiguredRes = await app.request(
      "/__preview/enrich/1",
      { method: "POST" },
      {
        ENVIRONMENT: "preview",
      }
    );
    expect(unconfiguredRes.status).toBe(503);

    const unauthRes = await app.request(
      "/__preview/enrich/1",
      { method: "POST", headers: { "x-preview-token": "wrong" } },
      { ENVIRONMENT: "preview", PREVIEW_ADMIN_TOKEN: "secret-123" }
    );
    expect(unauthRes.status).toBe(401);

    const badIdRes = await app.request(
      "/__preview/enrich/not-a-number",
      { method: "POST", headers: { "x-preview-token": "secret-123" } },
      { ENVIRONMENT: "preview", PREVIEW_ADMIN_TOKEN: "secret-123" }
    );
    expect(badIdRes.status).toBe(400);
  });
});

describe("applyEnrichmentPatch persistence", () => {
  it("writes class_years_json, majors_text, join tables, and triggers rollups on degree/major updates", async () => {
    const executedSql: string[] = [];
    const executedBindings: unknown[][] = [];
    const fakeDb = {
      prepare: (sql: string) => ({
        bind: (...args: unknown[]) => ({ sql, args }),
      }),
      batch: (stmts: Array<{ sql: string; args: unknown[] }>) => {
        for (const s of stmts) {
          executedSql.push(s.sql);
          executedBindings.push(s.args);
        }
        return Promise.resolve(stmts.map(() => ({ results: [], meta: {} })));
      },
    } as unknown as D1Database;

    const repo = createJobWriteRepo(fakeDb, {
      inClauseChunkSize: 90,
      defaultUiRoleFilter: TEST_APP_CONFIG.ingest.defaultUiRoleFilter,
    });
    await repo.applyEnrichmentPatch(42, {
      degreeLevels: ["bachelors", "masters"],
      classYears: ["junior", "senior"],
      majors: ["aerospace", "mechanical"],
      extractionMeta: { clefVersion: 2 },
      companySlug: "test-aero",
      updatedAt: "2026-12-31T00:00:00.000Z",
    });

    expect(executedSql[0]).toContain("class_years_json = ?");
    expect(executedSql[0]).toContain("majors_text = ?");
    expect(executedBindings[0]).toContain('["junior","senior"]');
    expect(executedBindings[0]).toContain("Aerospace, Mechanical");
    expect(executedSql.some((s) => s.includes("INSERT OR IGNORE INTO job_degree_levels"))).toBe(
      true
    );
    expect(executedSql.some((s) => s.includes("INSERT OR IGNORE INTO job_majors"))).toBe(true);
    expect(executedSql.some((s) => s.includes("FROM company_stats"))).toBe(true);
  });
});
