import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { createAiEnricher } from "../src/adapters/ai/clef.ts";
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
      promptVersion: 1,
    },
    jobsRead: {
      getEnrichmentRecordById: () => Promise.resolve(makeJobDetail()),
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
  it("flags jobs with exportControl unspecified and skips fully specified rows", () => {
    const complete = makeExtractedJob({
      roleType: "internship",
      workMode: "onsite",
      clearanceLevel: "none",
      exportControl: "itar",
      usCitizenshipRequired: true,
    });
    expect(needsClefEnrichment(complete)).toBe(false);
    expect(needsClefEnrichment({ ...complete, exportControl: "unspecified" })).toBe(true);
  });

  it("checks both clefAttemptedHash and clefVersion", () => {
    const meta = JSON.stringify({ clefAttemptedHash: "hash-abc", clefVersion: 1 });
    expect(isClefAttemptedForVersion(meta, "hash-abc", 1)).toBe(true);
    expect(isClefAttemptedForVersion(meta, "hash-abc", 2)).toBe(false);
    expect(isClefAttemptedForVersion(meta, "hash-xyz", 1)).toBe(false);
  });
});

describe("createAiEnricher", () => {
  it("sends official model + choice criteria schema and parses choice/noul outputs", async () => {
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
          },
          usage: { input_tokens: 500, output_tokens: 0 },
        });
      },
    } as unknown as Ai;

    const enricher = createAiEnricher(fakeAi, {
      model: "@cf/cloudflare/clef-flash",
      minConfidence: 0.7,
    });
    const patch = await enricher.enrich(makeExtractedJob());

    const body = capturedInput as {
      model: string;
      questions: Record<string, { type: string; criteria?: Record<string, string> }>;
    };
    expect(body.model).toBe("clef-flash");
    expect(body.questions["role_type"]?.type).toBe("choice");
    expect(body.questions["role_type"]?.criteria).toHaveProperty("coop");
    expect(body.questions["work_mode"]?.criteria).toHaveProperty("unspecified");
    expect(body.questions["us_citizenship_required"]?.type).toBe("noul");

    expect(patch.roleType).toBe("coop");
    expect(patch.workMode).toBeUndefined();
    expect(patch.clearanceLevel).toBe("secret");
    expect(patch.exportControl).toBe("itar");
    expect(patch.usCitizenshipRequired).toBe(false);
    expect(patch.confidence).toEqual({
      roleType: 0.91,
      clearanceLevel: 0.84,
      exportControl: 0.88,
      usCitizenshipRequired: 0.88,
    });
  });
});

describe("buildEnrichmentDbPatch", () => {
  it("records actual confidence scores, preserves prior meta, and always stamps version markers", () => {
    const job = makeExtractedJob();
    const { dbPatch, updatedFields } = buildEnrichmentDbPatch(
      job,
      JSON.stringify({ detailFetchedAt: "2026-12-01T00:00:00.000Z" }),
      {
        roleType: "fellowship",
        workMode: "hybrid",
        confidence: { roleType: 0.93, workMode: 0.78 },
        rawAnswers: {},
      },
      {
        minConfidence: 0.7,
        promptVersion: 2,
        companySlug: "test-aero",
        updatedAt: "2026-12-27T00:00:00.000Z",
      }
    );

    expect(updatedFields).toEqual(["roleType", "workMode"]);
    expect(dbPatch.roleType).toBe("fellowship");
    expect(dbPatch.extractionMeta["detailFetchedAt"]).toBe("2026-12-01T00:00:00.000Z");
    expect(dbPatch.extractionMeta["clefAttemptedHash"]).toBe("hash-abc");
    expect(dbPatch.extractionMeta["clefVersion"]).toBe(2);
    expect(dbPatch.extractionMeta["roleType"]).toEqual({ source: "clef-flash", confidence: 0.93 });
    expect(dbPatch.extractionMeta["workMode"]).toEqual({ source: "clef-flash", confidence: 0.78 });
  });
});

describe("enrichJobById", () => {
  it("handles disabled, missing binding, hash mismatch, already attempted, and force override", async () => {
    const disabled = await enrichJobById(
      makeEnrichDeps({ config: { enabled: false, minConfidence: 0.7, promptVersion: 1 } }),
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

    const attemptedMeta = JSON.stringify({ clefAttemptedHash: "hash-abc", clefVersion: 1 });
    const enrichSpy = vi.fn<EnrichJobDeps["ai"]["enrich"]>(() =>
      Promise.resolve({ workMode: "onsite", confidence: { workMode: 0.9 }, rawAnswers: {} })
    );
    const skipped = await enrichJobById(
      makeEnrichDeps({
        jobsRead: {
          getEnrichmentRecordById: () =>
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
          getEnrichmentRecordById: () =>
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
    expect(patchArg?.extractionMeta["clefVersion"]).toBe(1);
  });
});

describe("mergePreservedProvenance", () => {
  it("keeps clef values when deterministic output is ambiguous and overrides when concrete", () => {
    const meta = JSON.stringify({
      clefAttemptedHash: "hash-abc",
      clefVersion: 1,
      roleType: { source: "clef-flash", confidence: 0.9 },
      workMode: { source: "clef-flash", confidence: 0.85 },
      clearanceLevel: { source: "clef-flash", confidence: 0.8 },
    });
    const extracted = makeExtractedJob({
      contentHash: "hash-abc",
      roleType: "other",
      workMode: "remote",
      clearanceLevel: "unspecified",
      provenance: { workMode: { source: "regex", confidence: 0.95 } },
    });

    mergePreservedProvenance(extracted, meta, {
      role_type: "coop",
      work_mode: "onsite",
      clearance_level: "secret",
      export_control: "unspecified",
      us_citizenship_required: null,
    });

    expect(extracted.roleType).toBe("coop");
    expect(extracted.workMode).toBe("remote");
    expect(extracted.clearanceLevel).toBe("secret");
    expect(extracted.provenance["roleType"]).toEqual({ source: "clef-flash", confidence: 0.9 });
    expect(extracted.provenance["workMode"]).toEqual({ source: "regex", confidence: 0.95 });
    expect((extracted.provenance as Record<string, unknown>)["clefAttemptedHash"]).toBe("hash-abc");
    expect((extracted.provenance as Record<string, unknown>)["clefVersion"]).toBe(1);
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
