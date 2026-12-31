import type { ScrapeConfig } from "../shared/config.ts";
import type { CompanyConfig } from "../shared/types/company.ts";
import type {
  AtsClient,
  Clock,
  CompanyRepo,
  ConcurrencyRunner,
  JobReadRepo,
  JobWriteRepo,
  Logger,
  QueueProducers,
  RawPayloadStore,
  RunRepo,
} from "../shared/types/deps.ts";
import type { EnrichQueueMessage } from "../shared/types/queues.ts";
import type { ScrapeTrigger } from "../shared/types/runs.ts";
import { needsClefEnrichment } from "../steps/enrich/job.ts";
import {
  allocateDetailBudget,
  assertSupportedFetchMode,
  createScrapeCounters,
  fetchCappedListing,
  prioritizeCandidates,
} from "../steps/scrape/candidates.ts";
import { createHydrationState, processCandidate } from "../steps/scrape/hydrate.ts";
import {
  archiveMissedPostings,
  evaluateSanityGuard,
  recordCompletedRun,
  recordFailedRun,
  recordSkippedSanity,
  type ScrapeCompanyResult,
} from "../steps/scrape/outcome.ts";

export type { ScrapeCompanyResult };

export interface ScrapeCompanyDeps {
  config: ScrapeConfig;
  companies: Pick<CompanyRepo, "updateScrapeStatus">;
  jobsRead: Pick<JobReadRepo, "getCompanyJobsMap">;
  jobsWrite: Pick<
    JobWriteRepo,
    | "warmLocations"
    | "upsertBatch"
    | "touchUnchanged"
    | "touchDetailMetadata"
    | "markDetailFetchFailure"
    | "recordCompanyLocations"
    | "refreshCompanyRollups"
    | "applyMissedRuns"
  >;
  runs: Pick<RunRepo, "create" | "finish">;
  rawStore: Pick<RawPayloadStore, "put" | "deleteMany">;
  queues: Pick<QueueProducers, "hasEnrichQueue" | "sendEnrichBatch">;
  ats: AtsClient;
  clock: Clock;
  log: Logger;
  runWithConcurrency: ConcurrencyRunner;
  getD1Metrics?: () => { rowsRead: number; rowsWritten: number };
}

export async function scrapeCompany(
  deps: ScrapeCompanyDeps,
  company: CompanyConfig,
  trigger: ScrapeTrigger,
  options?: {
    maxDetails?: number | undefined;
    enrichInline?: ((jobId: number, contentHash: string) => Promise<void>) | undefined;
  }
): Promise<ScrapeCompanyResult> {
  const startedMs = deps.clock.nowMs();
  const nowIso = deps.clock.nowIso();
  const runId = await deps.runs.create(company.slug, trigger, nowIso);
  const counters = createScrapeCounters();
  let listing = { truncated: false, truncationReason: undefined as string | undefined };

  try {
    assertSupportedFetchMode(company);

    const fetched = await fetchCappedListing(
      deps.ats,
      company,
      deps.config.ingest.maxJobsPerCompany
    );
    listing = { truncated: fetched.truncated, truncationReason: fetched.truncationReason };
    counters.seenCount = fetched.jobs.length;

    const existingMap = await deps.jobsRead.getCompanyJobsMap(company.slug);
    const needsExternalDetail = deps.ats.needsExternalDetail(company);
    const hasDetailFetcher = deps.ats.hasDetailFetcher(company);

    const plan = prioritizeCandidates(
      fetched.jobs,
      existingMap,
      needsExternalDetail,
      startedMs,
      counters,
      deps.config.ingest
    );
    const budget = allocateDetailBudget(plan, company, deps.config, options?.maxDetails);
    const state = createHydrationState(
      budget,
      needsExternalDetail,
      hasDetailFetcher,
      nowIso,
      deps.config
    );

    const candidateLocations = plan.candidates.flatMap((c) => c.normalizedLocations ?? []);
    if (candidateLocations.length > 0) {
      await deps.jobsWrite.warmLocations(candidateLocations, state.locationIdCache);
    }

    await deps.runWithConcurrency(
      plan.candidates,
      deps.config.http.maxConcurrencyPerCompany,
      (candidate) => processCandidate(deps, company, candidate, state, counters)
    );

    if (state.pendingUpserts.length > 0) {
      const batchResults = await deps.jobsWrite.upsertBatch(
        state.pendingUpserts.map((p) => p.input),
        state.locationIdCache
      );
      const enrichBatch: EnrichQueueMessage[] = [];
      for (let i = 0; i < batchResults.length; i++) {
        const res = batchResults[i];
        const pending = state.pendingUpserts[i];
        if (!res || !pending) continue;
        for (const locId of res.locationIds) {
          state.seenLocationIds.add(locId);
        }
        if (res.isNew) counters.insertedCount++;
        else if (pending.prevContentHash === pending.extracted.contentHash) {
          counters.unchangedCount++;
        } else counters.updatedCount++;
        if (
          !pending.detailPending &&
          !state.subrequestLimitHit &&
          deps.config.ai.enabled &&
          state.budget.aiEnrichBudget > 0 &&
          needsClefEnrichment(pending.extracted, deps.config.ingest.defaultUiRoleFilter)
        ) {
          if (options?.enrichInline) {
            state.budget.aiEnrichBudget--;
            await options.enrichInline(res.jobId, pending.extracted.contentHash);
          } else if (deps.queues.hasEnrichQueue) {
            state.budget.aiEnrichBudget--;
            enrichBatch.push({
              kind: "enrich_job",
              jobId: res.jobId,
              companySlug: company.slug,
              contentHash: pending.extracted.contentHash,
              enqueuedAt: nowIso,
            });
          }
        }
      }
      if (enrichBatch.length > 0) {
        await deps.queues.sendEnrichBatch(enrichBatch);
      }
    }

    const touchBatches = await deps.jobsWrite.touchUnchanged(state.recoveryIds, nowIso);
    const companyLocationWrites = await deps.jobsWrite.recordCompanyLocations(
      company.slug,
      [...state.seenLocationIds],
      nowIso
    );
    const existingRows = [...existingMap.values()];
    const durationMs = deps.clock.nowMs() - startedMs;

    const sanity = evaluateSanityGuard(
      listing.truncated,
      listing.truncationReason,
      existingRows,
      state.seenExternalIds.size,
      deps.config
    );
    if (sanity.skipArchive) {
      if (counters.insertedCount > 0 || counters.updatedCount > 0 || companyLocationWrites > 0) {
        await deps.jobsWrite.refreshCompanyRollups(company.slug, nowIso);
      }
      return await recordSkippedSanity(
        deps,
        company,
        runId,
        counters,
        sanity,
        state.seenExternalIds.size,
        durationMs
      );
    }

    counters.archivedCount = await archiveMissedPostings(
      deps,
      company,
      state.seenExternalIds,
      existingRows,
      deps.config.defaultMissedRunsToArchive
    );

    if (
      counters.insertedCount > 0 ||
      counters.updatedCount > 0 ||
      counters.archivedCount > 0 ||
      companyLocationWrites > 0
    ) {
      await deps.jobsWrite.refreshCompanyRollups(company.slug, nowIso);
    }

    const d1 = deps.getD1Metrics?.();
    return await recordCompletedRun(deps, company, runId, counters, {
      touchBatches,
      locationCacheSize: state.locationIdCache.size,
      durationMs,
      d1RowsRead: d1?.rowsRead,
      d1RowsWritten: d1?.rowsWritten,
    });
  } catch (err) {
    return recordFailedRun(
      deps,
      company,
      runId,
      counters,
      listing,
      err,
      deps.clock.nowMs() - startedMs
    );
  }
}
