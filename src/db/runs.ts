import { APP_CONFIG } from "../config/app.config.ts";

export type ScrapeRunStatus = "running" | "complete" | "failed" | "skipped_sanity";
export type ScrapeTrigger = "cron" | "queue" | "dev" | "reparse";

export interface ScrapeRunRow {
  id: number;
  company_slug: string;
  trigger: ScrapeTrigger;
  started_at: string;
  finished_at: string | null;
  status: ScrapeRunStatus;
  seen_count: number;
  us_count: number;
  inserted_count: number;
  updated_count: number;
  unchanged_count: number;
  archived_count: number;
  pending_details_count: number;
  truncated: number;
  truncation_reason: string | null;
  filtered_non_us_count: number;
  unknown_location_count: number;
  detail_errors_count: number;
  teaser_fallback_count: number;
  refreshed_count: number;
  duration_ms: number | null;
  error_message: string | null;
}

export async function createScrapeRun(
  db: D1Database,
  companySlug: string,
  trigger: ScrapeTrigger
): Promise<number> {
  const now = new Date().toISOString();
  const res = await db
    .prepare(
      `INSERT INTO scrape_runs (company_slug, trigger, started_at, status)
       VALUES (?, ?, ?, 'running')`
    )
    .bind(companySlug, trigger, now)
    .run();
  return res.meta.last_row_id;
}

export async function finishScrapeRun(
  db: D1Database,
  runId: number,
  payload: {
    status: Exclude<ScrapeRunStatus, "running">;
    seenCount: number;
    usCount: number;
    insertedCount: number;
    updatedCount: number;
    unchangedCount: number;
    archivedCount: number;
    pendingDetailsCount?: number;
    truncated?: boolean;
    truncationReason?: string | null;
    filteredNonUsCount?: number;
    unknownLocationCount?: number;
    detailErrorsCount?: number;
    teaserFallbackCount?: number;
    refreshedCount?: number;
    durationMs?: number | null;
    errorMessage?: string | null;
  }
): Promise<void> {
  await db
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
      new Date().toISOString(),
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
}

export async function reapStaleScrapeRuns(db: D1Database, maxAgeMinutes: number): Promise<number> {
  const cutoff = new Date(Date.now() - maxAgeMinutes * 60_000).toISOString();
  const now = new Date().toISOString();
  const res = await db
    .prepare(
      `UPDATE scrape_runs SET
        finished_at = ?,
        status = 'failed',
        error_message = COALESCE(error_message, 'Marked failed by stale-run reaper (Worker timeout or crash)')
       WHERE status = 'running' AND started_at < ?`
    )
    .bind(now, cutoff)
    .run();
  return res.meta.changes;
}

export async function getRecentScrapeRuns(
  db: D1Database,
  limit = APP_CONFIG.db.recentRunsLimit
): Promise<ScrapeRunRow[]> {
  const res = await db
    .prepare(`SELECT * FROM scrape_runs ORDER BY started_at DESC, id DESC LIMIT ?`)
    .bind(limit)
    .all<ScrapeRunRow>();
  return res.results;
}
