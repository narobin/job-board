import { APP_CONFIG } from "../config/app.config.ts";
import type { CompanyConfig } from "../config/companies/schema.ts";
import { updateCompanyScrapeStatus, upsertCompanyToDb } from "../db/companies.ts";
import {
  applyMissedRunsAndArchive,
  getCompanyJobsMap,
  touchUnchangedJobs,
  upsertExtractedJob,
} from "../db/jobs.ts";
import { createScrapeRun, finishScrapeRun, type ScrapeTrigger } from "../db/runs.ts";
import { needsClefEnrichment } from "../extract/clef.ts";
import { extractJobDeterministically } from "../extract/deterministic.ts";
import { normalizeLocations } from "../extract/locations.ts";
import { createScrapeContext, forEachWithConcurrency } from "../scrapers/http.ts";
import { getAdapter } from "../scrapers/registry.ts";
import type { ListJobsResult } from "../scrapers/types.ts";
import { putRawPayload } from "../storage/r2.ts";
import type { RawJobDetail, RawJobSummary } from "../types/domain.ts";
import type { AppEnv } from "../types/env.ts";
import { parseJsonRecord } from "../utils/json.ts";

export interface ScrapeCompanyResult {
  companySlug: string;
  runId: number;
  status: "complete" | "failed" | "skipped_sanity";
  seenCount: number;
  usCount: number;
  insertedCount: number;
  updatedCount: number;
  unchangedCount: number;
  archivedCount: number;
  pendingDetailsCount: number;
  truncated?: boolean | undefined;
  errorMessage?: string | undefined;
}

const EARLY_CAREER_TITLE_RE =
  /\b(intern|internship|co-?op|fellow|fellowship|student|trainee|university\s+grad|new\s+grad|rotational|pathways)\b/i;

function parseMetaInfo(metaJson: string | undefined): {
  detailPending: boolean;
  rawFp: string | undefined;
} {
  if (!metaJson) return { detailPending: false, rawFp: undefined };
  const parsed = parseJsonRecord(metaJson);
  return {
    detailPending: parsed["detailPending"] === true,
    rawFp: typeof parsed["rawFp"] === "string" ? parsed["rawFp"] : undefined,
  };
}

/**
 * Cheap deterministic FNV-1a fingerprint over raw summary fields so unchanged
 * postings on inline-detail boards skip HTML stripping, regexes, and R2 writes.
 */
function computeRawFingerprint(summary: RawJobSummary): string {
  const input = JSON.stringify({
    t: summary.title,
    d: summary.department,
    l: summary.locationHints,
    e: summary.employmentType,
    w: summary.workModeHint,
    r: summary.raw,
  });
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}-${input.length.toString(36)}`;
}

function normalizeListResult(raw: RawJobSummary[] | ListJobsResult): ListJobsResult {
  if (Array.isArray(raw)) return { jobs: raw, truncated: false };
  return raw;
}

export async function scrapeCompany(
  env: AppEnv,
  company: CompanyConfig,
  trigger: ScrapeTrigger,
  options?: { maxDetails?: number | undefined }
): Promise<ScrapeCompanyResult> {
  const startedAtMs = Date.now();
  await upsertCompanyToDb(env.DB, company);
  const runId = await createScrapeRun(env.DB, company.slug, trigger);
  const ctx = createScrapeContext(env, company.slug);
  const adapter = getAdapter(company.adapter.type);
  const now = new Date().toISOString();

  let seenCount = 0;
  let usCount = 0;
  let insertedCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  let rawSkippedCount = 0;
  let archivedCount = 0;
  let pendingDetailsCount = 0;
  let listTruncated = false;
  let truncationReason: string | undefined;

  try {
    if (company.fetchMode === "browser") {
      throw new Error(`Browser rendering mode is deferred for v1 MVP (company: ${company.slug})`);
    }

    const listResult = normalizeListResult(await adapter.listJobs(ctx, company));
    const allSummaries = listResult.jobs.slice(0, APP_CONFIG.ingest.maxJobsPerCompany);
    listTruncated = Boolean(listResult.truncated);
    truncationReason = listResult.truncationReason;
    seenCount = allSummaries.length;

    const existingMap = await getCompanyJobsMap(env.DB, company.slug);

    // Filter by US location hints and compute priority once per candidate (Schwartzian transform).
    const candidates: Array<{
      summary: RawJobSummary;
      score: number;
      existing: ReturnType<typeof existingMap.get>;
      existingMeta: { detailPending: boolean; rawFp: string | undefined };
    }> = [];

    for (const summary of allSummaries) {
      let isOhio = false;
      if (summary.locationHints && summary.locationHints.length > 0) {
        const locs = normalizeLocations(summary.locationHints);
        if (locs.length > 0 && !locs.some((l) => l.isUs)) {
          continue;
        }
        isOhio = locs.some((l) => l.state === "OH");
      }

      const existing = existingMap.get(summary.externalId);
      const existingMeta = parseMetaInfo(existing?.extraction_meta_json);
      let score = 0;
      if (!existing || existing.status !== "active" || existingMeta.detailPending) score += 100;
      if (isOhio) score += 50;
      if (EARLY_CAREER_TITLE_RE.test(summary.title)) score += 25;

      candidates.push({ summary, score, existing, existingMeta });
    }

    candidates.sort((a, b) => b.score - a.score);

    const seenExternalIds = new Set<string>();
    const unchangedIds: number[] = [];
    const locationIdCache = new Map<string, number>();
    const maxDetails =
      options?.maxDetails ??
      company.maxDetailFetches ??
      APP_CONFIG.ingest.maxDetailFetchesPerCompany;
    let detailFetchBudget = maxDetails;
    let aiEnrichBudget: number = APP_CONFIG.ai.maxJobsPerRun;

    const hasFetchJobDetail = typeof adapter.fetchJobDetail === "function";
    const needsExternalDetail =
      hasFetchJobDetail &&
      (company.adapter.type === "workday" ||
        company.adapter.type === "json_ld_html" ||
        company.adapter.type === "successfactors" ||
        company.adapter.type === "radancy" ||
        company.adapter.type === "icims" ||
        (company.adapter.type === "greenhouse" && !company.adapter.includeContent) ||
        (company.adapter.type === "oracle_hcm" && company.adapter.fetchDetails) ||
        (company.adapter.type === "phenom" && company.adapter.fetchDetails) ||
        (company.adapter.type === "eightfold" && company.adapter.fetchDetails));

    const processCandidate = async (candidate: (typeof candidates)[number]) => {
      const { summary, existing, existingMeta } = candidate;
      const existingPending = existingMeta.detailPending;

      // Fast path: if this active row already has full details hydrated,
      // avoid burning external detail requests on every repeat run.
      if (existing && existing.status === "active" && needsExternalDetail && !existingPending) {
        seenExternalIds.add(summary.externalId);
        unchangedIds.push(existing.id);
        unchangedCount++;
        return;
      }

      // Fast path for inline-detail boards: skip HTML stripping, regexes, and R2 writes
      // when the raw summary payload matches the previous complete scrape.
      const rawFp = !needsExternalDetail ? computeRawFingerprint(summary) : undefined;
      if (
        existing &&
        existing.status === "active" &&
        !needsExternalDetail &&
        !existingPending &&
        rawFp !== undefined &&
        existingMeta.rawFp === rawFp
      ) {
        usCount++;
        seenExternalIds.add(summary.externalId);
        unchangedIds.push(existing.id);
        unchangedCount++;
        rawSkippedCount++;
        return;
      }

      let detail: RawJobDetail = summary;
      let detailPending = false;

      if (adapter.fetchJobDetail) {
        if (needsExternalDetail) {
          if (detailFetchBudget > 0) {
            detailFetchBudget--;
            try {
              detail = await adapter.fetchJobDetail(ctx, company, summary);
            } catch (err) {
              detailPending = true;
              ctx.log("warn", "detail fetch failed, storing summary as pending", {
                externalId: summary.externalId,
                error: err instanceof Error ? err.message : String(err),
              });
              detail = summary;
            }
          } else {
            // Never silently drop unseen postings when detail budget is exhausted;
            // store summary now and hydrate full description on a subsequent run.
            detailPending = true;
          }
        } else {
          try {
            detail = await adapter.fetchJobDetail(ctx, company, summary);
          } catch (err) {
            ctx.log("warn", "detail fetch failed, using summary", {
              externalId: summary.externalId,
              error: err instanceof Error ? err.message : String(err),
            });
            detail = summary;
          }
        }
      }

      const extracted = await extractJobDeterministically(detail);

      // Only ingest US postings (if locations parsed as non-US, skip).
      if (extracted.locations.length > 0 && !extracted.isUs) {
        return;
      }

      usCount++;
      seenExternalIds.add(extracted.externalId);
      const provenanceMeta: Record<string, unknown> = extracted.provenance;
      if (detailPending) {
        pendingDetailsCount++;
        provenanceMeta["detailPending"] = true;
      }
      if (rawFp !== undefined) {
        provenanceMeta["rawFp"] = rawFp;
      }

      if (
        existing &&
        existing.status === "active" &&
        existing.content_hash === extracted.contentHash &&
        existingPending === detailPending
      ) {
        unchangedIds.push(existing.id);
        unchangedCount++;
        return;
      }

      // Write/overwrite raw payload in R2 (deterministic key, gzipped).
      let r2Key: string | null = null;
      try {
        r2Key = await putRawPayload(env.RAW_BUCKET, {
          companySlug: company.slug,
          externalId: extracted.externalId,
          fetchedAt: now,
          sourceUrl: extracted.sourceUrl,
          summary: summary.raw,
          detail: detail.rawDetail,
        });
      } catch (err) {
        ctx.log("warn", "r2 put failed", {
          externalId: extracted.externalId,
          error: err instanceof Error ? err.message : String(err),
        });
      }

      const { jobId, isNew } = await upsertExtractedJob(
        env.DB,
        company.slug,
        company.name,
        extracted,
        r2Key,
        now,
        {
          existingId: existing?.id,
          locationIdCache,
        }
      );

      if (isNew) insertedCount++;
      else updatedCount++;

      // Optionally enqueue for Workers AI Clef enrichment when enabled and hydrated.
      if (
        !detailPending &&
        APP_CONFIG.ai.enabled &&
        env.ENRICH_QUEUE &&
        aiEnrichBudget > 0 &&
        needsClefEnrichment(extracted)
      ) {
        aiEnrichBudget--;
        await env.ENRICH_QUEUE.send({
          kind: "enrich_job",
          jobId,
          companySlug: company.slug,
          contentHash: extracted.contentHash,
          enqueuedAt: now,
        });
      }
    };

    await forEachWithConcurrency(
      candidates,
      APP_CONFIG.http.maxConcurrencyPerCompany,
      processCandidate
    );

    const touchBatches = await touchUnchangedJobs(env.DB, unchangedIds, now);

    // Sanity check before incrementing missed_runs / archiving
    const existingRows = [...existingMap.values()];
    const previousActiveCount = existingRows.filter((r) => r.status === "active").length;

    const minExpected = previousActiveCount * (1 - APP_CONFIG.sanityDropThreshold);
    const trippedSanity =
      listTruncated ||
      (previousActiveCount >= APP_CONFIG.sanityMinPreviousCount &&
        seenExternalIds.size < minExpected);

    if (trippedSanity) {
      const reason =
        truncationReason ??
        `Sanity guard: saw ${seenExternalIds.size} US jobs vs ${previousActiveCount} previously active`;
      ctx.log("warn", "skipping archive step (truncated or sanity guard)", {
        previousActiveCount,
        seenCount: seenExternalIds.size,
        listTruncated,
        reason,
        durationMs: Date.now() - startedAtMs,
      });
      await finishScrapeRun(env.DB, runId, {
        status: "skipped_sanity",
        seenCount,
        usCount,
        insertedCount,
        updatedCount,
        unchangedCount,
        archivedCount: 0,
        errorMessage: reason,
      });
      await updateCompanyScrapeStatus(
        env.DB,
        company.slug,
        "skipped_sanity",
        seenExternalIds.size,
        reason
      );
      return {
        companySlug: company.slug,
        runId,
        status: "skipped_sanity",
        seenCount,
        usCount,
        insertedCount,
        updatedCount,
        unchangedCount,
        archivedCount: 0,
        pendingDetailsCount,
        truncated: listTruncated,
        errorMessage: reason,
      };
    }

    const threshold = company.missedRunsToArchive ?? APP_CONFIG.defaultMissedRunsToArchive;
    archivedCount = await applyMissedRunsAndArchive(
      env.DB,
      env.RAW_BUCKET,
      company.slug,
      seenExternalIds,
      threshold,
      existingRows
    );

    await finishScrapeRun(env.DB, runId, {
      status: "complete",
      seenCount,
      usCount,
      insertedCount,
      updatedCount,
      unchangedCount,
      archivedCount,
    });
    await updateCompanyScrapeStatus(env.DB, company.slug, "complete", usCount, null);

    ctx.log("info", "scrape complete", {
      seenCount,
      usCount,
      insertedCount,
      updatedCount,
      unchangedCount,
      rawSkippedCount,
      archivedCount,
      pendingDetailsCount,
      touchBatches,
      locationCacheSize: locationIdCache.size,
      durationMs: Date.now() - startedAtMs,
    });

    return {
      companySlug: company.slug,
      runId,
      status: "complete",
      seenCount,
      usCount,
      insertedCount,
      updatedCount,
      unchangedCount,
      archivedCount,
      pendingDetailsCount,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    ctx.log("error", "scrape failed", { errorMessage });
    await finishScrapeRun(env.DB, runId, {
      status: "failed",
      seenCount,
      usCount,
      insertedCount,
      updatedCount,
      unchangedCount,
      archivedCount,
      errorMessage,
    });
    await updateCompanyScrapeStatus(env.DB, company.slug, "failed", null, errorMessage);
    return {
      companySlug: company.slug,
      runId,
      status: "failed",
      seenCount,
      usCount,
      insertedCount,
      updatedCount,
      unchangedCount,
      archivedCount,
      pendingDetailsCount,
      errorMessage,
    };
  }
}
