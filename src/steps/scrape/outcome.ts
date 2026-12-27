import type { ScrapeConfig } from "../../shared/config.ts";
import type { CompanyConfig } from "../../shared/types/company.ts";
import type {
  Clock,
  CompanyRepo,
  JobWriteRepo,
  Logger,
  RawPayloadStore,
  RunRepo,
} from "../../shared/types/deps.ts";
import type { ExistingJobState } from "../../shared/types/domain.ts";
import type { ScrapeCounters } from "./candidates.ts";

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

export interface SanityEvaluation {
  skipArchive: boolean;
  previousActiveCount: number;
  truncated: boolean;
  reason?: string | undefined;
}

export function evaluateSanityGuard(
  listingTruncated: boolean,
  truncationReason: string | undefined,
  existingRows: ExistingJobState[],
  seenUsCount: number,
  config: Pick<ScrapeConfig, "sanityDropThreshold" | "sanityMinPreviousCount">
): SanityEvaluation {
  const previousActiveCount = existingRows.filter((r) => r.status === "active").length;
  const minExpected = previousActiveCount * (1 - config.sanityDropThreshold);
  const skipArchive =
    listingTruncated ||
    (previousActiveCount >= config.sanityMinPreviousCount && seenUsCount < minExpected);

  if (!skipArchive) {
    return { skipArchive: false, previousActiveCount, truncated: false };
  }

  return {
    skipArchive: true,
    previousActiveCount,
    truncated: listingTruncated,
    reason:
      truncationReason ??
      `Sanity guard: saw ${seenUsCount} US jobs vs ${previousActiveCount} previously active`,
  };
}

export async function archiveMissedPostings(
  deps: {
    jobsWrite: Pick<JobWriteRepo, "applyMissedRuns">;
    rawStore: Pick<RawPayloadStore, "deleteMany">;
    clock: Clock;
  },
  company: CompanyConfig,
  seenExternalIds: Set<string>,
  existingRows: ExistingJobState[],
  defaultMissedRunsToArchive: number
): Promise<number> {
  const threshold = company.missedRunsToArchive ?? defaultMissedRunsToArchive;
  const archive = await deps.jobsWrite.applyMissedRuns(
    company.slug,
    seenExternalIds,
    threshold,
    deps.clock.nowIso(),
    existingRows
  );
  if (archive.r2KeysToDelete.length > 0) {
    await deps.rawStore.deleteMany(archive.r2KeysToDelete);
  }
  return archive.archivedCount;
}

interface OutcomeDeps {
  companies: Pick<CompanyRepo, "updateScrapeStatus">;
  runs: Pick<RunRepo, "finish">;
  clock: Clock;
  log: Logger;
}

function baseResult(
  companySlug: string,
  runId: number,
  status: ScrapeCompanyResult["status"],
  counters: ScrapeCounters,
  durationMs: number
): ScrapeCompanyResult {
  return {
    companySlug,
    runId,
    status,
    seenCount: counters.seenCount,
    usCount: counters.usCount,
    insertedCount: counters.insertedCount,
    updatedCount: counters.updatedCount,
    unchangedCount: counters.unchangedCount,
    archivedCount: counters.archivedCount,
    pendingDetailsCount: counters.pendingDetailsCount,
    filteredNonUsCount: counters.filteredNonUsCount,
    unknownLocationCount: counters.unknownLocationCount,
    detailErrorsCount: counters.detailErrorsCount,
    teaserFallbackCount: counters.teaserFallbackCount,
    refreshedCount: counters.refreshedCount,
    durationMs,
  };
}

export async function recordSkippedSanity(
  deps: OutcomeDeps,
  company: CompanyConfig,
  runId: number,
  counters: ScrapeCounters,
  sanity: SanityEvaluation,
  seenCount: number,
  durationMs: number
): Promise<ScrapeCompanyResult> {
  const reason = sanity.reason ?? "Skipped archive step";
  const nowIso = deps.clock.nowIso();
  deps.log.warn("skipping archive step (truncated or sanity guard)", {
    previousActiveCount: sanity.previousActiveCount,
    seenCount,
    listTruncated: sanity.truncated,
    reason,
    durationMs,
  });
  await deps.runs.finish(
    runId,
    {
      status: "skipped_sanity",
      ...counters,
      archivedCount: 0,
      truncated: sanity.truncated,
      truncationReason: reason,
      durationMs,
      errorMessage: reason,
    },
    nowIso
  );
  await deps.companies.updateScrapeStatus(company.slug, "skipped_sanity", null, reason, nowIso);
  return {
    ...baseResult(
      company.slug,
      runId,
      "skipped_sanity",
      { ...counters, archivedCount: 0 },
      durationMs
    ),
    truncated: sanity.truncated,
    errorMessage: reason,
  };
}

export async function recordCompletedRun(
  deps: OutcomeDeps,
  company: CompanyConfig,
  runId: number,
  counters: ScrapeCounters,
  stats: {
    touchBatches: number;
    locationCacheSize: number;
    durationMs: number;
    d1RowsRead?: number | undefined;
    d1RowsWritten?: number | undefined;
  }
): Promise<ScrapeCompanyResult> {
  const nowIso = deps.clock.nowIso();
  await deps.runs.finish(
    runId,
    {
      status: "complete",
      ...counters,
      truncated: false,
      truncationReason: null,
      durationMs: stats.durationMs,
    },
    nowIso
  );
  await deps.companies.updateScrapeStatus(company.slug, "complete", counters.usCount, null, nowIso);
  deps.log.info("scrape complete", {
    ...counters,
    touchBatches: stats.touchBatches,
    locationCacheSize: stats.locationCacheSize,
    durationMs: stats.durationMs,
    ...(stats.d1RowsRead !== undefined ? { d1RowsRead: stats.d1RowsRead } : {}),
    ...(stats.d1RowsWritten !== undefined ? { d1RowsWritten: stats.d1RowsWritten } : {}),
  });
  return baseResult(company.slug, runId, "complete", counters, stats.durationMs);
}

export async function recordFailedRun(
  deps: OutcomeDeps,
  company: CompanyConfig,
  runId: number,
  counters: ScrapeCounters,
  listing: { truncated: boolean; truncationReason: string | undefined },
  err: unknown,
  durationMs: number
): Promise<ScrapeCompanyResult> {
  const errorMessage = err instanceof Error ? err.message : String(err);
  const nowIso = deps.clock.nowIso();
  deps.log.error("scrape failed", { errorMessage, durationMs });
  try {
    await deps.runs.finish(
      runId,
      {
        status: "failed",
        ...counters,
        truncated: listing.truncated,
        truncationReason: listing.truncationReason ?? null,
        durationMs,
        errorMessage,
      },
      nowIso
    );
    await deps.companies.updateScrapeStatus(company.slug, "failed", null, errorMessage, nowIso);
  } catch (recordErr) {
    deps.log.warn("failed to persist scrape failure state", {
      originalError: errorMessage,
      recordError: recordErr instanceof Error ? recordErr.message : String(recordErr),
    });
  }
  return {
    ...baseResult(company.slug, runId, "failed", counters, durationMs),
    errorMessage,
  };
}
