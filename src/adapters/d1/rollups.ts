import type { AppConfig } from "../../shared/config.ts";
import { prepareBumpDataVersion } from "./cache-meta.ts";
import { recordD1BatchMeta, type D1MetricsAccumulator } from "./metrics.ts";

interface CompanyStatsRow {
  active_count: number;
  intern_count: number;
  ohio_count: number;
  pending_details_count: number;
  office_count: number;
}

interface FacetCountRow {
  scope: string;
  dimension: string;
  key: string;
  count: number;
}

function facetKey(row: Pick<FacetCountRow, "scope" | "dimension" | "key">): string {
  return `${row.scope}\0${row.dimension}\0${row.key}`;
}

function readNum(r: Record<string, unknown> | undefined, k: string): number {
  const v = r?.[k];
  return typeof v === "number" ? v : 0;
}

function toFacetRow(r: Record<string, unknown>): FacetCountRow {
  return {
    scope: typeof r["scope"] === "string" ? r["scope"] : "",
    dimension: typeof r["dimension"] === "string" ? r["dimension"] : "",
    key: typeof r["key"] === "string" ? r["key"] : "",
    count: readNum(r, "count"),
  };
}

function addPairedFacetRows(
  target: Map<string, FacetCountRow>,
  rows: ReadonlyArray<Record<string, unknown>> | undefined
): void {
  if (!rows) return;
  for (const r of rows) {
    const dimension = typeof r["dimension"] === "string" ? r["dimension"] : "";
    const key = typeof r["key"] === "string" ? r["key"] : "";
    if (!dimension || !key) continue;
    const allCount = readNum(r, "all_count");
    if (allCount > 0) {
      const row: FacetCountRow = { scope: "all", dimension, key, count: allCount };
      target.set(facetKey(row), row);
    }
    const studentCount = readNum(r, "student_count");
    if (studentCount > 0) {
      const row: FacetCountRow = { scope: "student", dimension, key, count: studentCount };
      target.set(facetKey(row), row);
    }
  }
}

export async function refreshCompanyRollups(
  db: D1Database,
  companySlug: string,
  nowIso: string,
  config: {
    inClauseChunkSize: number;
    defaultUiRoleFilter: AppConfig["ingest"]["defaultUiRoleFilter"];
  },
  metrics?: D1MetricsAccumulator
): Promise<{ changed: boolean }> {
  const roleFilter = config.defaultUiRoleFilter;
  const rolePlaceholders = roleFilter.map(() => "?").join(", ");

  // CROSS JOIN forces driving from jobs -> join table -> locations so SQLite
  // uses idx_jobs_company_status / idx_jobs_active_ohio instead of looping over
  // every Ohio location row for each company job.
  const results = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT active_count, intern_count, ohio_count, pending_details_count, office_count
         FROM company_stats WHERE company_slug = ?`
      )
      .bind(companySlug),
    db
      .prepare(
        `SELECT
           COUNT(j.id) AS active_count,
           COALESCE(SUM(CASE WHEN j.role_type IN (${rolePlaceholders}) THEN 1 ELSE 0 END), 0) AS intern_count,
           COALESCE(SUM(CASE WHEN j.has_ohio = 1 THEN 1 ELSE 0 END), 0) AS ohio_count,
           COALESCE(SUM(CASE WHEN j.detail_pending = 1 THEN 1 ELSE 0 END), 0) AS pending_details_count,
           (SELECT COUNT(*) FROM company_locations cl WHERE cl.company_slug = ?) AS office_count
         FROM jobs j
         WHERE j.company_slug = ? AND j.status = 'active'`
      )
      .bind(...roleFilter, companySlug, companySlug),
    db
      .prepare(
        `SELECT scope, dimension, key, count
         FROM company_facet_counts WHERE company_slug = ?`
      )
      .bind(companySlug),
    db
      .prepare(
        `SELECT 'state' AS dimension, l.state AS key,
                COUNT(DISTINCT jl.job_id) AS all_count,
                COUNT(DISTINCT CASE WHEN j.role_type IN (${rolePlaceholders}) THEN jl.job_id END) AS student_count
         FROM jobs j
         CROSS JOIN job_locations jl ON jl.job_id = j.id
         CROSS JOIN locations l ON l.id = jl.location_id
         WHERE j.company_slug = ? AND j.status = 'active' AND l.state IS NOT NULL
         GROUP BY l.state`
      )
      .bind(...roleFilter, companySlug),
    db
      .prepare(
        `SELECT 'ohio_metro' AS dimension, l.metro_area AS key,
                COUNT(DISTINCT jl.job_id) AS all_count,
                COUNT(DISTINCT CASE WHEN j.role_type IN (${rolePlaceholders}) THEN jl.job_id END) AS student_count
         FROM jobs j
         CROSS JOIN job_locations jl ON jl.job_id = j.id
         CROSS JOIN locations l ON l.id = jl.location_id
         WHERE j.company_slug = ? AND j.status = 'active' AND j.has_ohio = 1
           AND l.state = 'OH' AND l.metro_area IS NOT NULL
         GROUP BY l.metro_area`
      )
      .bind(...roleFilter, companySlug),
    db
      .prepare(
        `SELECT 'term' AS dimension, jt.term AS key,
                COUNT(DISTINCT jt.job_id) AS all_count,
                COUNT(DISTINCT CASE WHEN j.role_type IN (${rolePlaceholders}) THEN jt.job_id END) AS student_count
         FROM jobs j
         CROSS JOIN job_terms jt ON jt.job_id = j.id
         WHERE j.company_slug = ? AND j.status = 'active'
         GROUP BY jt.term`
      )
      .bind(...roleFilter, companySlug),
    db
      .prepare(
        `SELECT 'degree' AS dimension, jd.degree_level AS key,
                COUNT(DISTINCT jd.job_id) AS all_count,
                COUNT(DISTINCT CASE WHEN j.role_type IN (${rolePlaceholders}) THEN jd.job_id END) AS student_count
         FROM jobs j
         CROSS JOIN job_degree_levels jd ON jd.job_id = j.id
         WHERE j.company_slug = ? AND j.status = 'active'
         GROUP BY jd.degree_level`
      )
      .bind(...roleFilter, companySlug),
    db
      .prepare(
        `SELECT 'major' AS dimension, jm.major AS key,
                COUNT(DISTINCT jm.job_id) AS all_count,
                COUNT(DISTINCT CASE WHEN j.role_type IN (${rolePlaceholders}) THEN jm.job_id END) AS student_count
         FROM jobs j
         CROSS JOIN job_majors jm ON jm.job_id = j.id
         WHERE j.company_slug = ? AND j.status = 'active'
         GROUP BY jm.major`
      )
      .bind(...roleFilter, companySlug),
    db
      .prepare(
        `SELECT 'all' AS scope, 'role_type' AS dimension, j.role_type AS key, COUNT(*) AS count
         FROM jobs j
         WHERE j.company_slug = ? AND j.status = 'active'
         GROUP BY j.role_type`
      )
      .bind(companySlug),
  ]);
  recordD1BatchMeta(metrics, results);

  const prevStatsRaw = results[0]?.results[0];
  const nextStatsRaw = results[1]?.results[0];
  const nextStats: CompanyStatsRow = {
    active_count: readNum(nextStatsRaw, "active_count"),
    intern_count: readNum(nextStatsRaw, "intern_count"),
    ohio_count: readNum(nextStatsRaw, "ohio_count"),
    pending_details_count: readNum(nextStatsRaw, "pending_details_count"),
    office_count: readNum(nextStatsRaw, "office_count"),
  };

  const statsChanged =
    !prevStatsRaw ||
    readNum(prevStatsRaw, "active_count") !== nextStats.active_count ||
    readNum(prevStatsRaw, "intern_count") !== nextStats.intern_count ||
    readNum(prevStatsRaw, "ohio_count") !== nextStats.ohio_count ||
    readNum(prevStatsRaw, "pending_details_count") !== nextStats.pending_details_count ||
    readNum(prevStatsRaw, "office_count") !== nextStats.office_count;

  const prevFacets = new Map<string, FacetCountRow>();
  for (const r of results[2]?.results ?? []) {
    const row = toFacetRow(r);
    prevFacets.set(facetKey(row), row);
  }

  const nextFacets = new Map<string, FacetCountRow>();
  for (const res of results.slice(3, 8)) {
    addPairedFacetRows(nextFacets, res.results);
  }
  for (const r of results[8]?.results ?? []) {
    const row = toFacetRow(r);
    if (row.key && row.count > 0) {
      nextFacets.set(facetKey(row), row);
    }
  }

  const writeStmts: D1PreparedStatement[] = [];
  if (statsChanged) {
    writeStmts.push(
      db
        .prepare(
          `INSERT INTO company_stats (
             company_slug, active_count, intern_count, ohio_count,
             pending_details_count, office_count, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(company_slug) DO UPDATE SET
             active_count = excluded.active_count,
             intern_count = excluded.intern_count,
             ohio_count = excluded.ohio_count,
             pending_details_count = excluded.pending_details_count,
             office_count = excluded.office_count,
             updated_at = excluded.updated_at`
        )
        .bind(
          companySlug,
          nextStats.active_count,
          nextStats.intern_count,
          nextStats.ohio_count,
          nextStats.pending_details_count,
          nextStats.office_count,
          nowIso
        )
    );
  }

  let facetsChanged = false;
  for (const [k, prev] of prevFacets) {
    if (!nextFacets.has(k)) {
      facetsChanged = true;
      writeStmts.push(
        db
          .prepare(
            `DELETE FROM company_facet_counts
             WHERE company_slug = ? AND scope = ? AND dimension = ? AND key = ?`
          )
          .bind(companySlug, prev.scope, prev.dimension, prev.key)
      );
    }
  }

  for (const [k, next] of nextFacets) {
    const prev = prevFacets.get(k);
    if (!prev || prev.count !== next.count) {
      facetsChanged = true;
      writeStmts.push(
        db
          .prepare(
            `INSERT INTO company_facet_counts (company_slug, scope, dimension, key, count)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(company_slug, scope, dimension, key) DO UPDATE SET
               count = excluded.count`
          )
          .bind(companySlug, next.scope, next.dimension, next.key, next.count)
      );
    }
  }

  const changed = statsChanged || facetsChanged;
  if (writeStmts.length > 0) {
    writeStmts.push(prepareBumpDataVersion(db, nowIso));
    const chunkSize = config.inClauseChunkSize;
    for (let i = 0; i < writeStmts.length; i += chunkSize) {
      const batchRes = await db.batch(writeStmts.slice(i, i + chunkSize));
      recordD1BatchMeta(metrics, batchRes);
    }
  }
  return { changed };
}
