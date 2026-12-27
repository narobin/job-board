import type { ScrapeConfig } from "../../shared/config.ts";
import { normalizePostedDate } from "../../shared/dates.ts";
import { isRecord, parseJsonRecord } from "../../shared/json.ts";
import type { CompanyConfig } from "../../shared/types/company.ts";
import type {
  AtsClient,
  JobWriteRepo,
  Logger,
  QueueProducers,
  RawPayloadStore,
} from "../../shared/types/deps.ts";
import type { RawJobDetail } from "../../shared/types/domain.ts";
import { needsClefEnrichment } from "../enrich/job.ts";
import { extractJobDeterministically } from "../extract/job.ts";
import {
  computeRawFingerprint,
  type DetailBudget,
  type HydrationNeed,
  type ScrapeCandidate,
  type ScrapeCounters,
} from "./candidates.ts";

export interface HydrateCandidateDeps {
  jobsWrite: Pick<
    JobWriteRepo,
    "upsertExtracted" | "touchDetailMetadata" | "markDetailFetchFailure"
  >;
  rawStore: Pick<RawPayloadStore, "put">;
  queues: Pick<QueueProducers, "hasEnrichQueue" | "sendEnrich">;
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
}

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
  };
}

function getGoneHttpStatus(err: unknown): number | null {
  if (!(err instanceof Error) || err.name !== "HttpError" || !("status" in err)) {
    return null;
  }
  const status = err.status;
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
    state.seenExternalIds.add(summary.externalId);
    if (existing.missed_runs > 0) state.recoveryIds.push(existing.id);
    counters.unchangedCount++;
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
    state.seenExternalIds.add(summary.externalId);
    if (existing.missed_runs > 0) state.recoveryIds.push(existing.id);
    counters.unchangedCount++;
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
      if (consumeDetailBudget(state.budget, need)) {
        usedDetailFetch = true;
        try {
          detail = await deps.ats.fetchJobDetail(company, summary);
          detailAttempts = 0;
          detailGone = false;
          detailFetchedAt = state.nowIso;
          if (need === "stale" || need === "changed") counters.refreshedCount++;
        } catch (err) {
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
      } else if (need === "unseen" || need === "pending") {
        detailPending = true;
      } else {
        state.seenExternalIds.add(summary.externalId);
        if (existing && (existing.missed_runs > 0 || existing.status !== "active")) {
          state.recoveryIds.push(existing.id);
        }
        counters.unchangedCount++;
        return;
      }
    } else {
      try {
        detail = await deps.ats.fetchJobDetail(company, summary);
        detailFetchedAt = state.nowIso;
      } catch (err) {
        counters.detailErrorsCount++;
        deps.log.warn("detail fetch failed, using summary", {
          externalId: summary.externalId,
          error: err instanceof Error ? err.message : String(err),
        });
        detail = summary;
      }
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
    if (usedDetailFetch) {
      await deps.jobsWrite.touchDetailMetadata(existing.id, provenanceMeta);
    }
    if (existing.missed_runs > 0) {
      state.recoveryIds.push(existing.id);
    }
    counters.unchangedCount++;
    return;
  }

  let r2Key: string | null = null;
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
    deps.log.warn("r2 put failed", {
      externalId: extracted.externalId,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const { jobId, isNew, locationIds } = await deps.jobsWrite.upsertExtracted({
    companySlug: company.slug,
    companyName: company.name,
    job: extracted,
    r2Key,
    seenAt: state.nowIso,
    existingId: existing?.id,
    locationIdCache: state.locationIdCache,
  });
  for (const locId of locationIds) {
    state.seenLocationIds.add(locId);
  }

  if (isNew) counters.insertedCount++;
  else if (existing && existing.content_hash === extracted.contentHash) counters.unchangedCount++;
  else counters.updatedCount++;

  if (
    !detailPending &&
    state.config.ai.enabled &&
    deps.queues.hasEnrichQueue &&
    state.budget.aiEnrichBudget > 0 &&
    needsClefEnrichment(extracted)
  ) {
    state.budget.aiEnrichBudget--;
    await deps.queues.sendEnrich({
      kind: "enrich_job",
      jobId,
      companySlug: company.slug,
      contentHash: extracted.contentHash,
      enqueuedAt: state.nowIso,
    });
  }
}
