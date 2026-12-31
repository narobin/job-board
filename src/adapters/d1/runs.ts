import type { RunRepo } from "../../shared/types/deps.ts";
import type { FinishScrapeRunInput, ScrapeRunRow, ScrapeTrigger } from "../../shared/types/runs.ts";

import { recordD1Meta, type D1MetricsAccumulator } from "./metrics.ts";

async function createScrapeRun(
  db: D1Database | D1DatabaseSession,
  companySlug: string,
  trigger: ScrapeTrigger,
  startedAt: string,
  metrics?: D1MetricsAccumulator
): Promise<number> {
  const res = await db
    .prepare(
      `INSERT INTO scrape_runs (company_slug, trigger, started_at, status)
       VALUES (?, ?, ?, 'running')`
    )
    .bind(companySlug, trigger, startedAt)
    .run();
  recordD1Meta(metrics, res.meta);
  return res.meta.last_row_id;
}

async function finishScrapeRun(
  db: D1Database | D1DatabaseSession,
  runId: number,
  payload: FinishScrapeRunInput,
  finishedAt: string,
  metrics?: D1MetricsAccumulator
): Promise<void> {
  const res = await db
    .prepare(
      `UPDATE scrape_runs SET
        finished_at = ?,
        status = ?,
        seen_count = ?,
        us_count = ?,
        inserted_count = ?,
        updated_count = ?,
        unchanged_count = ?,
        archived_count = ?,
        pending_details_count = ?,
        truncated = ?,
        truncation_reason = ?,
        filtered_non_us_count = ?,
        unknown_location_count = ?,
        detail_errors_count = ?,
        teaser_fallback_count = ?,
        refreshed_count = ?,
        duration_ms = ?,
        error_message = ?
      WHERE id = ?`
    )
    .bind(
      finishedAt,
      payload.status,
      payload.seenCount,
      payload.usCount,
      payload.insertedCount,
      payload.updatedCount,
      payload.unchangedCount,
      payload.archivedCount,
      payload.pendingDetailsCount ?? 0,
      payload.truncated ? 1 : 0,
      payload.truncationReason ?? null,
      payload.filteredNonUsCount ?? 0,
      payload.unknownLocationCount ?? 0,
      payload.detailErrorsCount ?? 0,
      payload.teaserFallbackCount ?? 0,
      payload.refreshedCount ?? 0,
      payload.durationMs ?? null,
      payload.errorMessage ?? null,
      runId
    )
    .run();
  recordD1Meta(metrics, res.meta);
}

async function reapStaleScrapeRuns(
  db: D1Database | D1DatabaseSession,
  maxAgeMinutes: number,
  nowMs: number,
  nowIso: string
): Promise<number> {
  const cutoff = new Date(nowMs - maxAgeMinutes * 60_000).toISOString();
  const res = await db
    .prepare(
      `UPDATE scrape_runs SET
        finished_at = ?,
        status = 'failed',
        error_message = COALESCE(error_message, 'Marked failed by stale-run reaper (Worker timeout or crash)')
       WHERE status = 'running' AND started_at < ?`
    )
    .bind(nowIso, cutoff)
    .run();
  return res.meta.changes;
}

async function getRecentScrapeRuns(
  db: D1Database | D1DatabaseSession,
  limit: number
): Promise<ScrapeRunRow[]> {
  const res = await db
    .prepare(`SELECT * FROM scrape_runs ORDER BY started_at DESC, id DESC LIMIT ?`)
    .bind(limit)
    .all<ScrapeRunRow>();
  return res.results;
}

export function createRunRepo(
  db: D1Database | D1DatabaseSession,
  metrics?: D1MetricsAccumulator
): RunRepo {
  return {
    create: (slug, trigger, startedAt) => createScrapeRun(db, slug, trigger, startedAt, metrics),
    finish: (runId, summary, finishedAt) =>
      finishScrapeRun(db, runId, summary, finishedAt, metrics),
    reapStale: (maxAgeMinutes, nowMs, nowIso) =>
      reapStaleScrapeRuns(db, maxAgeMinutes, nowMs, nowIso),
    listRecent: (limit) => getRecentScrapeRuns(db, limit),
  };
}
