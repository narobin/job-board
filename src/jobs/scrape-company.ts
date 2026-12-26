import { APP_CONFIG } from "../config/app.config.ts";
import type { CompanyConfig } from "../config/companies/schema.ts";
import { updateCompanyScrapeStatus, upsertCompanyToDb } from "../db/companies.ts";
import {
  applyMissedRunsAndArchive,
  getCompanyJobsMap,
  touchUnchangedJob,
  upsertExtractedJob,
} from "../db/jobs.ts";
import { createScrapeRun, finishScrapeRun, type ScrapeTrigger } from "../db/runs.ts";
import { needsClefEnrichment } from "../extract/clef.ts";
import { extractJobDeterministically } from "../extract/deterministic.ts";
import { normalizeLocations } from "../extract/locations.ts";
import { createScrapeContext, mapWithConcurrency } from "../scrapers/http.ts";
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

function isDetailPendingMeta(metaJson: string | undefined): boolean {
  if (!metaJson) return false;
  return parseJsonRecord(metaJson)["detailPending"] === true;
}

function scoreSummaryPriority(
  summary: RawJobSummary,
  existingMap: Map<string, { status: string; extraction_meta_json: string }>
): number {
  let score = 0;
  const existing = existingMap.get(summary.externalId);
  const needsHydration =
    !existing || existing.status !== "active" || isDetailPendingMeta(existing.extraction_meta_json);

  // Unseen / unhydrated jobs always beat already-hydrated jobs for detail budget
  if (needsHydration) score += 100;

  // Prioritize Ohio locations first
  const locs = summary.locationHints?.length ? normalizeLocations(summary.locationHints) : [];
  if (locs.some((l) => l.state === "OH")) score += 50;

  // Prioritize internship / co-op / fellowship / new-grad titles
  if (EARLY_CAREER_TITLE_RE.test(summary.title)) score += 25;

  return score;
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

    // Filter early by US location hints when present to avoid unnecessary detail fetches.
    const candidateSummaries = allSummaries.filter((s) => {
      if (!s.locationHints || s.locationHints.length === 0) return true;
      const locs = normalizeLocations(s.locationHints);
      if (locs.length === 0) return true;
      return locs.some((l) => l.isUs);
    });

    const existingMap = await getCompanyJobsMap(env.DB, company.slug);

    // Prioritize Ohio + early-career + unhydrated postings before consuming detail budget.
    const prioritizedSummaries = candidateSummaries.toSorted(
      (a, b) => scoreSummaryPriority(b, existingMap) - scoreSummaryPriority(a, existingMap)
    );

    const seenExternalIds = new Set<string>();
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

    const processSummary = async (summary: RawJobSummary) => {
      const existing = existingMap.get(summary.externalId);
      const existingPending = isDetailPendingMeta(existing?.extraction_meta_json);

      // Fast path: if this active row already has full details hydrated,
      // avoid burning external detail requests on every repeat run.
      if (existing && existing.status === "active" && needsExternalDetail && !existingPending) {
        seenExternalIds.add(summary.externalId);
        await touchUnchangedJob(env.DB, existing.id, now);
        unchangedCount++;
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
      if (detailPending) {
        pendingDetailsCount++;
        (extracted.provenance as Record<string, unknown>)["detailPending"] = true;
      }

      if (
        existing &&
        existing.status === "active" &&
        existing.content_hash === extracted.contentHash &&
        existingPending === detailPending
      ) {
        await touchUnchangedJob(env.DB, existing.id, now);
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
        now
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

    await mapWithConcurrency(
      prioritizedSummaries,
      APP_CONFIG.http.maxConcurrencyPerCompany,
      processSummary
    );

    // Sanity check before incrementing missed_runs / archiving
    const previousActiveCount = [...existingMap.values()].filter(
      (r) => r.status === "active"
    ).length;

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
      threshold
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
      archivedCount,
      pendingDetailsCount,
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
