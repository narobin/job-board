import type { ScrapeConfig } from "../../shared/config.ts";
import { normalizePostedDate } from "../../shared/dates.ts";
import { isSubrequestLimitError } from "../../shared/errors.ts";
import { isRecord, parseJsonRecord } from "../../shared/json.ts";
import type { CompanyConfig } from "../../shared/types/company.ts";
import type {
  AtsClient,
  JobWriteRepo,
  Logger,
  QueueProducers,
  RawPayloadStore,
  UpsertJobInput,
} from "../../shared/types/deps.ts";
import type { ExtractedJob, RawJobDetail } from "../../shared/types/domain.ts";
import { extractJobDeterministically } from "../extract/job.ts";
import {
  computeRawFingerprint,
  type DetailBudget,
  type HydrationNeed,
  type ScrapeCandidate,
  type ScrapeCounters,
} from "./candidates.ts";

interface PendingBatchUpsert {
  input: UpsertJobInput;
  extracted: ExtractedJob;
  detailPending: boolean;
  prevContentHash: string | undefined;
}

export interface HydrateCandidateDeps {
  jobsWrite: Pick<JobWriteRepo, "touchDetailMetadata" | "markDetailFetchFailure">;
  rawStore: Pick<RawPayloadStore, "put">;
  queues: Pick<QueueProducers, "hasEnrichQueue" | "sendEnrichBatch">;
  ats: AtsClient;
  log: Logger;
}

export interface HydrationState {
  budget: DetailBudget;
  needsExternalDetail: boolean;
  hasDetailFetcher: boolean;
  nowIso: string;
  config: Pick<ScrapeConfig, "ai" | "ingest">;
  seenExternalIds: Set<string>;
  recoveryIds: number[];
  seenLocationIds: Set<number>;
  locationIdCache: Map<string, number>;
  pendingUpserts: PendingBatchUpsert[];
  subrequestLimitHit: boolean;
  consecutiveRateLimitErrors: number;
  rateLimitHit: boolean;
}

const MAX_CONSECUTIVE_RATE_LIMIT_ERRORS = 5;

export function createHydrationState(
  budget: DetailBudget,
  needsExternalDetail: boolean,
  hasDetailFetcher: boolean,
  nowIso: string,
  config: Pick<ScrapeConfig, "ai" | "ingest">
): HydrationState {
  return {
    budget: { ...budget },
    needsExternalDetail,
    hasDetailFetcher,
    nowIso,
    config,
    seenExternalIds: new Set<string>(),
    recoveryIds: [],
    seenLocationIds: new Set<number>(),
    locationIdCache: new Map<string, number>(),
    pendingUpserts: [],
    subrequestLimitHit: false,
    consecutiveRateLimitErrors: 0,
    rateLimitHit: false,
  };
}

function tripSubrequestLimit(state: HydrationState, log: Logger, context: string): void {
  if (state.subrequestLimitHit) return;
  state.subrequestLimitHit = true;
  log.warn("subrequest limit hit; skipping remaining detail fetches and R2 writes", { context });
}

function skipActiveCandidate(
  state: HydrationState,
  counters: ScrapeCounters,
  externalId: string,
  existing: NonNullable<ScrapeCandidate["existing"]>,
  isPending: boolean
): void {
  state.seenExternalIds.add(externalId);
  if (existing.missed_runs > 0 || existing.status !== "active") {
    state.recoveryIds.push(existing.id);
  }
  if (isPending) counters.pendingDetailsCount++;
  counters.unchangedCount++;
}

function recordRateLimitDetailError(state: HydrationState, log: Logger): void {
  state.consecutiveRateLimitErrors++;
  if (
    !state.rateLimitHit &&
    state.consecutiveRateLimitErrors >= MAX_CONSECUTIVE_RATE_LIMIT_ERRORS
  ) {
    state.rateLimitHit = true;
    log.warn("rate limit circuit breaker tripped; skipping remaining detail fetches", {
      consecutiveRateLimitErrors: state.consecutiveRateLimitErrors,
    });
  }
}

function getHttpStatus(err: unknown): number | null {
  if (!(err instanceof Error) || err.name !== "HttpError" || !("status" in err)) {
    return null;
  }
  return typeof err.status === "number" ? err.status : null;
}

function getGoneHttpStatus(err: unknown): number | null {
  const status = getHttpStatus(err);
  return status === 404 || status === 410 ? status : null;
}

function consumeDetailBudget(budget: DetailBudget, need: HydrationNeed): boolean {
  if (need === "stale") {
    if (budget.refreshBudget > 0) {
      budget.refreshBudget--;
      return true;
    }
    if (budget.primaryBudget > 0) {
      budget.primaryBudget--;
      return true;
    }
    return false;
  }
  if (budget.primaryBudget > 0) {
    budget.primaryBudget--;
    return true;
  }
  if (budget.refreshBudget > 0) {
    budget.refreshBudget--;
    return true;
  }
  return false;
}

export async function processCandidate(
  deps: HydrateCandidateDeps,
  company: CompanyConfig,
  candidate: ScrapeCandidate,
  state: HydrationState,
  counters: ScrapeCounters
): Promise<void> {
  const { summary, need, existing, existingMeta } = candidate;

  if (existing && existing.status === "active" && state.needsExternalDetail && need === "skip") {
    skipActiveCandidate(state, counters, summary.externalId, existing, existingMeta.detailPending);
    return;
  }

  const rawFp = !state.needsExternalDetail ? computeRawFingerprint(summary) : undefined;
  if (
    existing &&
    existing.status === "active" &&
    !state.needsExternalDetail &&
    !existingMeta.detailPending &&
    rawFp !== undefined &&
    existingMeta.rawFp === rawFp
  ) {
    counters.usCount++;
    skipActiveCandidate(state, counters, summary.externalId, existing, false);
    counters.rawSkippedCount++;
    return;
  }

  let detail: RawJobDetail = summary;
  let detailPending = false;
  let detailGone = existingMeta.detailGone;
  let detailAttempts = existingMeta.detailAttempts;
  let detailFetchedAt = existingMeta.detailFetchedAt;
  let usedDetailFetch = false;

  if (state.hasDetailFetcher) {
    if (state.needsExternalDetail) {
      if (
        !state.subrequestLimitHit &&
        !state.rateLimitHit &&
        consumeDetailBudget(state.budget, need)
      ) {
        usedDetailFetch = true;
        try {
          detail = await deps.ats.fetchJobDetail(company, summary);
          state.consecutiveRateLimitErrors = 0;
          detailAttempts = 0;
          detailGone = false;
          detailFetchedAt = state.nowIso;
          if (need === "stale" || need === "changed") counters.refreshedCount++;
        } catch (err) {
          if (isSubrequestLimitError(err)) {
            tripSubrequestLimit(state, deps.log, "fetchJobDetail");
            if (existing && existing.status === "active") {
              skipActiveCandidate(
                state,
                counters,
                summary.externalId,
                existing,
                existingMeta.detailPending
              );
              return;
            }
            detailPending = true;
            detail = summary;
          } else if (getHttpStatus(err) === 429) {
            counters.detailErrorsCount++;
            recordRateLimitDetailError(state, deps.log);
            if (existing && existing.status === "active") {
              skipActiveCandidate(
                state,
                counters,
                summary.externalId,
                existing,
                existingMeta.detailPending
              );
              return;
            }
            detailPending = true;
            detail = summary;
          } else {
            state.consecutiveRateLimitErrors = 0;
            counters.detailErrorsCount++;
            const goneStatus = getGoneHttpStatus(err);
            const isGone = goneStatus !== null;
            if (isGone) {
              detailGone = true;
              detailAttempts = state.config.ingest.maxDetailRetryAttempts;
              deps.log.warn("detail endpoint returned gone status, stopping retries", {
                externalId: summary.externalId,
                status: goneStatus,
              });
            } else {
              detailAttempts++;
              deps.log.warn("detail fetch failed, keeping summary as pending", {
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
              await deps.jobsWrite.markDetailFetchFailure(existing.id, state.nowIso, updatedMeta);
              state.seenExternalIds.add(summary.externalId);
              counters.unchangedCount++;
              return;
            }
            detailPending = true;
            detail = summary;
          }
        }
      } else if (need === "pending" && existing && existing.status === "active") {
        skipActiveCandidate(state, counters, summary.externalId, existing, true);
        return;
      } else if (need === "unseen" || need === "pending") {
        detailPending = true;
      } else {
        if (existing) {
          skipActiveCandidate(
            state,
            counters,
            summary.externalId,
            existing,
            existingMeta.detailPending
          );
        } else {
          state.seenExternalIds.add(summary.externalId);
          counters.unchangedCount++;
        }
        return;
      }
    } else if (!state.subrequestLimitHit && !state.rateLimitHit) {
      try {
        detail = await deps.ats.fetchJobDetail(company, summary);
        state.consecutiveRateLimitErrors = 0;
        detailFetchedAt = state.nowIso;
      } catch (err) {
        if (isSubrequestLimitError(err)) {
          tripSubrequestLimit(state, deps.log, "fetchJobDetail");
          if (existing && existing.status === "active") {
            skipActiveCandidate(
              state,
              counters,
              summary.externalId,
              existing,
              existingMeta.detailPending
            );
            return;
          }
          detailPending = true;
        } else if (getHttpStatus(err) === 429) {
          counters.detailErrorsCount++;
          recordRateLimitDetailError(state, deps.log);
          if (existing && existing.status === "active") {
            skipActiveCandidate(
              state,
              counters,
              summary.externalId,
              existing,
              existingMeta.detailPending
            );
            return;
          }
          detailPending = true;
        } else {
          state.consecutiveRateLimitErrors = 0;
          counters.detailErrorsCount++;
          deps.log.warn("detail fetch failed, using summary", {
            externalId: summary.externalId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        detail = summary;
      }
    } else if (existing && existing.status === "active") {
      skipActiveCandidate(
        state,
        counters,
        summary.externalId,
        existing,
        existingMeta.detailPending
      );
      return;
    } else {
      detailPending = true;
      detail = summary;
    }
  }

  if (isRecord(detail.rawDetail) && detail.rawDetail["fallback"] === "teaser_no_jsonld") {
    counters.teaserFallbackCount++;
  }

  const extracted = await extractJobDeterministically(
    detail,
    state.config.ingest.defaultUiRoleFilter
  );
  if (extracted.locations.length > 0 && !extracted.isUs) {
    return;
  }

  counters.usCount++;
  state.seenExternalIds.add(extracted.externalId);
  const provenanceMeta: Record<string, unknown> = extracted.provenance;
  if (detailPending) {
    counters.pendingDetailsCount++;
    provenanceMeta["detailPending"] = true;
  }
  if (rawFp !== undefined) provenanceMeta["rawFp"] = rawFp;
  if (detailGone) provenanceMeta["detailGone"] = true;
  if (detailAttempts > 0) provenanceMeta["detailAttempts"] = detailAttempts;
  if (detailFetchedAt) provenanceMeta["detailFetchedAt"] = detailFetchedAt;
  const sourceUpdatedIso = normalizePostedDate(summary.updatedAt ?? detail.updatedAt);
  if (sourceUpdatedIso) provenanceMeta["sourceUpdatedAt"] = sourceUpdatedIso;

  if (
    existing &&
    existing.status === "active" &&
    existing.content_hash === extracted.contentHash &&
    existingMeta.detailPending === detailPending
  ) {
    if (usedDetailFetch && !state.subrequestLimitHit) {
      await deps.jobsWrite.touchDetailMetadata(existing.id, provenanceMeta);
    }
    if (existing.missed_runs > 0) {
      state.recoveryIds.push(existing.id);
    }
    counters.unchangedCount++;
    return;
  }

  let r2Key: string | null = null;
  if (!detailPending && !state.subrequestLimitHit) {
    try {
      r2Key = await deps.rawStore.put({
        companySlug: company.slug,
        externalId: extracted.externalId,
        fetchedAt: state.nowIso,
        sourceUrl: extracted.sourceUrl,
        summary: summary.raw,
        detail: detail.rawDetail,
      });
    } catch (err) {
      if (isSubrequestLimitError(err)) {
        tripSubrequestLimit(state, deps.log, "rawStore.put");
      } else {
        deps.log.warn("r2 put failed", {
          externalId: extracted.externalId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  state.pendingUpserts.push({
    input: {
      companySlug: company.slug,
      companyName: company.name,
      job: extracted,
      r2Key,
      seenAt: state.nowIso,
      locationIdCache: state.locationIdCache,
    },
    extracted,
    detailPending,
    prevContentHash: existing?.content_hash,
  });
}
