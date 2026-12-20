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
  return Number(res.meta.last_row_id);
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
      payload.errorMessage ?? null,
      runId
    )
    .run();
}

export async function getRecentScrapeRuns(
  db: D1Database,
  limit = 50
): Promise<ScrapeRunRow[]> {
  const res = await db
    .prepare(
      `SELECT * FROM scrape_runs ORDER BY started_at DESC, id DESC LIMIT ?`
    )
    .bind(limit)
    .all<ScrapeRunRow>();
  return res.results ?? [];
}
