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
import { extractJobDeterministically, normalizePostedDate } from "../extract/deterministic.ts";
import { normalizeLocations } from "../extract/locations.ts";
import { createScrapeContext, HttpError, mapWithConcurrency } from "../scrapers/http.ts";
import { getAdapter } from "../scrapers/registry.ts";
import type { ListJobsResult } from "../scrapers/types.ts";
import { putRawPayload } from "../storage/r2.ts";
import type { RawJobDetail, RawJobSummary } from "../types/domain.ts";
import type { AppEnv } from "../types/env.ts";
import { isRecord, parseJsonRecord } from "../utils/json.ts";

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
  filteredNonUsCount: number;
  unknownLocationCount: number;
  detailErrorsCount: number;
  teaserFallbackCount: number;
  refreshedCount: number;
  durationMs: number;
  truncated?: boolean | undefined;
  errorMessage?: string | undefined;
}

const EARLY_CAREER_TITLE_RE =
  /\b(intern|internship|co-?op|fellow|fellowship|student|trainee|university\s+grad|new\s+grad|rotational|pathways)\b/i;

interface ParsedDetailMeta {
  detailPending: boolean;
  detailGone: boolean;
  detailAttempts: number;
  detailFetchedAt: string | null;
  sourceUpdatedAt: string | null;
}

function parseDetailMeta(metaJson: string | undefined): ParsedDetailMeta {
  if (!metaJson) {
    return {
      detailPending: false,
      detailGone: false,
      detailAttempts: 0,
      detailFetchedAt: null,
      sourceUpdatedAt: null,
    };
  }
  const rec = parseJsonRecord(metaJson);
  return {
    detailPending: rec["detailPending"] === true,
    detailGone: rec["detailGone"] === true,
    detailAttempts: typeof rec["detailAttempts"] === "number" ? rec["detailAttempts"] : 0,
    detailFetchedAt: typeof rec["detailFetchedAt"] === "string" ? rec["detailFetchedAt"] : null,
    sourceUpdatedAt: typeof rec["sourceUpdatedAt"] === "string" ? rec["sourceUpdatedAt"] : null,
  };
}

function hasSourceTimestampChanged(
  summaryUpdatedAt: string | undefined,
  prevSourceUpdatedAt: string | null
): boolean {
  if (!summaryUpdatedAt || !prevSourceUpdatedAt) return false;
  const nextIso = normalizePostedDate(summaryUpdatedAt);
  if (!nextIso) return false;
  const nextMs = Date.parse(nextIso);
  const prevMs = Date.parse(prevSourceUpdatedAt);
  return Number.isFinite(nextMs) && Number.isFinite(prevMs) && nextMs > prevMs;
}

function isDetailStale(detailFetchedAt: string | null, nowMs: number, ttlDays: number): boolean {
  if (!detailFetchedAt) return true;
  const fetchedMs = Date.parse(detailFetchedAt);
  if (Number.isNaN(fetchedMs)) return true;
  return nowMs - fetchedMs >= ttlDays * 86_400_000;
}

function classifyHydrationNeed(
  summary: RawJobSummary,
  existing: { status: string; extraction_meta_json: string } | undefined,
  needsExternalDetail: boolean,
  nowMs: number
): "unseen" | "pending" | "changed" | "stale" | "skip" {
  if (!existing || existing.status !== "active") return "unseen";
  if (!needsExternalDetail) return "skip";
  const meta = parseDetailMeta(existing.extraction_meta_json);
  if (meta.detailGone) return "skip";
  if (hasSourceTimestampChanged(summary.updatedAt, meta.sourceUpdatedAt)) return "changed";
  if (meta.detailPending) {
    if (meta.detailAttempts >= APP_CONFIG.ingest.maxDetailRetryAttempts) return "skip";
    return "pending";
  }
  if (isDetailStale(meta.detailFetchedAt, nowMs, APP_CONFIG.ingest.detailRefreshDays)) {
    return "stale";
  }
  return "skip";
}

function scoreSummaryPriority(
  summary: RawJobSummary,
  existingMap: Map<string, { status: string; extraction_meta_json: string }>,
  needsExternalDetail: boolean,
  nowMs: number
): number {
  let score = 0;
  const existing = existingMap.get(summary.externalId);
  const need = classifyHydrationNeed(summary, existing, needsExternalDetail, nowMs);

  if (need === "unseen" || need === "pending") score += 100;
  else if (need === "changed") score += 80;
  else if (need === "stale") score += 20;

  const locs = summary.locationHints?.length ? normalizeLocations(summary.locationHints) : [];
  if (locs.some((l) => l.state === "OH")) score += 50;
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
  const startedMs = Date.now();
  await upsertCompanyToDb(env.DB, company);
  const runId = await createScrapeRun(env.DB, company.slug, trigger);
  const ctx = createScrapeContext(env, company.slug, { timeoutMs: company.timeoutMs });
  const adapter = getAdapter(company.adapter.type);
  const now = new Date(startedMs).toISOString();

  let seenCount = 0;
  let usCount = 0;
  let insertedCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  let archivedCount = 0;
  let pendingDetailsCount = 0;
  let filteredNonUsCount = 0;
  let unknownLocationCount = 0;
  let detailErrorsCount = 0;
  let teaserFallbackCount = 0;
  let refreshedCount = 0;
  let listTruncated = false;
  let truncationReason: string | undefined;

  try {
    if (company.fetchMode === "browser") {
      throw new Error(`Browser rendering mode is deferred for v1 MVP (company: ${company.slug})`);
    }

    const listResult = normalizeListResult(await adapter.listJobs(ctx, company));
    listTruncated = Boolean(listResult.truncated);
    truncationReason = listResult.truncationReason;

    let allSummaries = listResult.jobs;
    if (allSummaries.length > APP_CONFIG.ingest.maxJobsPerCompany) {
      listTruncated = true;
      const capReason = `Reached maxJobsPerCompany (${APP_CONFIG.ingest.maxJobsPerCompany}); received ${allSummaries.length}`;
      truncationReason = truncationReason ? `${truncationReason}; ${capReason}` : capReason;
      allSummaries = allSummaries.slice(0, APP_CONFIG.ingest.maxJobsPerCompany);
    }
    seenCount = allSummaries.length;

    // Only drop summaries pre-detail when every parsed location is explicitly non-US.
    // Unknown placeholders such as Workday's "2 Locations" must proceed to detail fetch.
    const candidateSummaries = allSummaries.filter((s) => {
      if (!s.locationHints || s.locationHints.length === 0) return true;
      const locs = normalizeLocations(s.locationHints);
      if (locs.length === 0) return true;
      const hasUs = locs.some((l) => l.isUs);
      const hasUnknown = locs.some((l) => l.country === "UNKNOWN");
      if (hasUs) return true;
      if (hasUnknown) {
        unknownLocationCount++;
        return true;
      }
      filteredNonUsCount++;
      return false;
    });

    const existingMap = await getCompanyJobsMap(env.DB, company.slug);
    const needsExternalDetail = Boolean(
      adapter.fetchJobDetail && adapter.needsExternalDetail?.(company)
    );

    const prioritizedSummaries = candidateSummaries.toSorted(
      (a, b) =>
        scoreSummaryPriority(b, existingMap, needsExternalDetail, startedMs) -
        scoreSummaryPriority(a, existingMap, needsExternalDetail, startedMs)
    );

    const seenExternalIds = new Set<string>();
    const maxDetails =
      options?.maxDetails ??
      company.maxDetailFetches ??
      APP_CONFIG.ingest.maxDetailFetchesPerCompany;

    // Split detail budget between primary hydration (unseen/pending/changed) and rolling TTL refreshes,
    // letting either pool consume unused capacity from the other.
    let staleCandidates = 0;
    let primaryCandidates = 0;
    if (needsExternalDetail) {
      for (const s of prioritizedSummaries) {
        const need = classifyHydrationNeed(s, existingMap.get(s.externalId), true, startedMs);
        if (need === "stale") staleCandidates++;
        else if (need === "unseen" || need === "pending" || need === "changed") primaryCandidates++;
      }
    }
    const desiredRefreshQuota =
      staleCandidates > 0
        ? Math.min(
            staleCandidates,
            Math.max(1, Math.floor(maxDetails * APP_CONFIG.ingest.detailRefreshQuotaFraction))
          )
        : 0;
    let refreshBudget = Math.max(desiredRefreshQuota, maxDetails - primaryCandidates);
    let primaryBudget = maxDetails - refreshBudget;
    let aiEnrichBudget: number = APP_CONFIG.ai.maxJobsPerRun;

    const processSummary = async (summary: RawJobSummary) => {
      const existing = existingMap.get(summary.externalId);
      const existingMeta = parseDetailMeta(existing?.extraction_meta_json);
      const need = classifyHydrationNeed(summary, existing, needsExternalDetail, startedMs);

      if (existing && existing.status === "active" && needsExternalDetail && need === "skip") {
        seenExternalIds.add(summary.externalId);
        await touchUnchangedJob(env.DB, existing.id, now);
        unchangedCount++;
        return;
      }

      let detail: RawJobDetail = summary;
      let detailPending = false;
      let detailGone = existingMeta.detailGone;
      let detailAttempts = existingMeta.detailAttempts;
      let detailFetchedAt = existingMeta.detailFetchedAt;
      let usedDetailFetch = false;

      if (adapter.fetchJobDetail) {
        if (needsExternalDetail) {
          let canFetch = false;
          if (need === "stale") {
            if (refreshBudget > 0) {
              refreshBudget--;
              canFetch = true;
            } else if (primaryBudget > 0) {
              primaryBudget--;
              canFetch = true;
            }
          } else {
            if (primaryBudget > 0) {
              primaryBudget--;
              canFetch = true;
            } else if (refreshBudget > 0) {
              refreshBudget--;
              canFetch = true;
            }
          }

          if (canFetch) {
            usedDetailFetch = true;
            try {
              detail = await adapter.fetchJobDetail(ctx, company, summary);
              detailAttempts = 0;
              detailGone = false;
              detailFetchedAt = now;
              if (need === "stale" || need === "changed") refreshedCount++;
            } catch (err) {
              detailErrorsCount++;
              const isGone = err instanceof HttpError && (err.status === 404 || err.status === 410);
              if (isGone) {
                detailGone = true;
                detailAttempts = APP_CONFIG.ingest.maxDetailRetryAttempts;
                ctx.log("warn", "detail endpoint returned gone status, stopping retries", {
                  externalId: summary.externalId,
                  status: err.status,
                });
              } else {
                detailAttempts++;
                ctx.log("warn", "detail fetch failed, keeping summary as pending", {
                  externalId: summary.externalId,
                  attempts: detailAttempts,
                  error: err instanceof Error ? err.message : String(err),
                });
              }
              // Never overwrite an already-hydrated active row with an empty summary fallback.
              if (existing && existing.status === "active" && !existingMeta.detailPending) {
                const updatedMeta = {
                  ...parseJsonRecord(existing.extraction_meta_json),
                  detailAttempts,
                  ...(isGone ? { detailGone: true } : {}),
                };
                await env.DB.prepare(
                  `UPDATE jobs SET last_seen_at = ?, missed_runs = 0, extraction_meta_json = ? WHERE id = ?`
                )
                  .bind(now, JSON.stringify(updatedMeta), existing.id)
                  .run();
                seenExternalIds.add(summary.externalId);
                unchangedCount++;
                return;
              }
              detailPending = true;
              detail = summary;
            }
          } else if (need === "unseen" || need === "pending") {
            detailPending = true;
          } else {
            seenExternalIds.add(summary.externalId);
            if (existing) await touchUnchangedJob(env.DB, existing.id, now);
            unchangedCount++;
            return;
          }
        } else {
          try {
            detail = await adapter.fetchJobDetail(ctx, company, summary);
            detailFetchedAt = now;
          } catch (err) {
            detailErrorsCount++;
            ctx.log("warn", "detail fetch failed, using summary", {
              externalId: summary.externalId,
              error: err instanceof Error ? err.message : String(err),
            });
            detail = summary;
          }
        }
      }

      if (isRecord(detail.rawDetail) && detail.rawDetail["fallback"] === "teaser_no_jsonld") {
        teaserFallbackCount++;
      }

      const extracted = await extractJobDeterministically(detail);

      // Only ingest US postings (if locations parsed as non-US, skip).
      if (extracted.locations.length > 0 && !extracted.isUs) {
        return;
      }

      usCount++;
      seenExternalIds.add(extracted.externalId);
      const metaOut = extracted.provenance as Record<string, unknown>;
      if (detailPending) {
        pendingDetailsCount++;
        metaOut["detailPending"] = true;
      }
      if (detailGone) metaOut["detailGone"] = true;
      if (detailAttempts > 0) metaOut["detailAttempts"] = detailAttempts;
      if (detailFetchedAt) metaOut["detailFetchedAt"] = detailFetchedAt;
      const sourceUpdatedIso = normalizePostedDate(summary.updatedAt ?? detail.updatedAt);
      if (sourceUpdatedIso) metaOut["sourceUpdatedAt"] = sourceUpdatedIso;

      if (
        existing &&
        existing.status === "active" &&
        existing.content_hash === extracted.contentHash &&
        existingMeta.detailPending === detailPending &&
        !usedDetailFetch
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
      else if (existing && existing.content_hash === extracted.contentHash) unchangedCount++;
      else updatedCount++;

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

    const previousActiveCount = [...existingMap.values()].filter(
      (r) => r.status === "active"
    ).length;

    const minExpected = previousActiveCount * (1 - APP_CONFIG.sanityDropThreshold);
    const trippedSanity =
      listTruncated ||
      (previousActiveCount >= APP_CONFIG.sanityMinPreviousCount &&
        seenExternalIds.size < minExpected);

    const durationMs = Date.now() - startedMs;

    if (trippedSanity) {
      const reason =
        truncationReason ??
        `Sanity guard: saw ${seenExternalIds.size} US jobs vs ${previousActiveCount} previously active`;
      ctx.log("warn", "skipping archive step (truncated or sanity guard)", {
        previousActiveCount,
        seenCount: seenExternalIds.size,
        listTruncated,
        reason,
        durationMs,
      });
      await finishScrapeRun(env.DB, runId, {
        status: "skipped_sanity",
        seenCount,
        usCount,
        insertedCount,
        updatedCount,
        unchangedCount,
        archivedCount: 0,
        pendingDetailsCount,
        truncated: listTruncated,
        truncationReason: reason,
        filteredNonUsCount,
        unknownLocationCount,
        detailErrorsCount,
        teaserFallbackCount,
        refreshedCount,
        durationMs,
        errorMessage: reason,
      });
      await updateCompanyScrapeStatus(env.DB, company.slug, "skipped_sanity", null, reason);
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
        filteredNonUsCount,
        unknownLocationCount,
        detailErrorsCount,
        teaserFallbackCount,
        refreshedCount,
        durationMs,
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
      pendingDetailsCount,
      truncated: false,
      truncationReason: null,
      filteredNonUsCount,
      unknownLocationCount,
      detailErrorsCount,
      teaserFallbackCount,
      refreshedCount,
      durationMs,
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
      filteredNonUsCount,
      unknownLocationCount,
      detailErrorsCount,
      teaserFallbackCount,
      refreshedCount,
      durationMs,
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
      filteredNonUsCount,
      unknownLocationCount,
      detailErrorsCount,
      teaserFallbackCount,
      refreshedCount,
      durationMs,
    };
  } catch (err) {
    const durationMs = Date.now() - startedMs;
    const errorMessage = err instanceof Error ? err.message : String(err);
    ctx.log("error", "scrape failed", { errorMessage, durationMs });
    await finishScrapeRun(env.DB, runId, {
      status: "failed",
      seenCount,
      usCount,
      insertedCount,
      updatedCount,
      unchangedCount,
      archivedCount,
      pendingDetailsCount,
      truncated: listTruncated,
      truncationReason: truncationReason ?? null,
      filteredNonUsCount,
      unknownLocationCount,
      detailErrorsCount,
      teaserFallbackCount,
      refreshedCount,
      durationMs,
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
      filteredNonUsCount,
      unknownLocationCount,
      detailErrorsCount,
      teaserFallbackCount,
      refreshedCount,
      durationMs,
      errorMessage,
    };
  }
}
