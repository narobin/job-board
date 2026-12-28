import type { AppConfig } from "../shared/config.ts";
import type { Clock, JobReadRepo, QueueProducers } from "../shared/types/deps.ts";

export interface BackfillEnrichDeps {
  config: Pick<AppConfig["ai"], "enabled" | "backfillPerTick" | "promptVersion">;
  jobsRead: Pick<JobReadRepo, "listBackfillCandidates">;
  queues: Pick<QueueProducers, "hasEnrichQueue" | "sendEnrichBatch">;
  clock: Clock;
}

export interface BackfillEnrichResult {
  enqueued: number;
  reason?: string;
}

export async function enqueueClefBackfill(deps: BackfillEnrichDeps): Promise<BackfillEnrichResult> {
  if (!deps.config.enabled) {
    return { enqueued: 0, reason: "ai_disabled" };
  }
  if (!deps.queues.hasEnrichQueue) {
    return { enqueued: 0, reason: "enrich_queue_missing" };
  }
  if (deps.config.backfillPerTick <= 0) {
    return { enqueued: 0, reason: "backfill_disabled" };
  }

  const candidates = await deps.jobsRead.listBackfillCandidates(
    deps.config.backfillPerTick,
    deps.config.promptVersion
  );
  if (candidates.length === 0) {
    return { enqueued: 0, reason: "no_candidates" };
  }

  const enqueuedAt = deps.clock.nowIso();
  await deps.queues.sendEnrichBatch(
    candidates.map((row) => ({
      kind: "enrich_job",
      jobId: row.id,
      companySlug: row.company_slug,
      contentHash: row.content_hash,
      enqueuedAt,
    }))
  );

  return { enqueued: candidates.length };
}
