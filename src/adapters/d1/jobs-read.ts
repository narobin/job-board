import type { AppConfig } from "../../shared/config.ts";
import type { JobReadRepo } from "../../shared/types/deps.ts";
import type {
  BackfillCandidateRow,
  EnrichmentCandidateRecord,
  ExistingJobState,
  JobDetailRecord,
  JobListItem,
  ReparseCandidateRow,
  SearchFacets,
  SearchFilters,
} from "../../shared/types/domain.ts";
import { getDataVersion } from "./cache-meta.ts";
import { recordD1BatchMeta, recordD1Meta, type D1MetricsAccumulator } from "./metrics.ts";

type RollupScope = "all" | "student";
type RollupFacetDimension = "state" | "ohio_metro" | "term" | "degree" | "major";

interface JobReadConfig {
  readonly defaultPageSize: number;
  readonly maxPageSize: number;
  readonly defaultUiRoleFilter: AppConfig["ingest"]["defaultUiRoleFilter"];
  readonly facetCacheTtlMs?: number | undefined;
}

const rollupFacetsCache = new Map<string, { version: number; facets: SearchFacets }>();

function resolveRollupScope(
  studentRoleSet: ReadonlySet<string>,
  filters?: Pick<SearchFilters, "roleTypes" | "allRoles" | "includeArchived">
): RollupScope | null {
  if (filters?.includeArchived) return null;
  if (!filters || filters.allRoles || !filters.roleTypes || filters.roleTypes.length === 0) {
    return "all";
  }
  if (filters.roleTypes.length !== studentRoleSet.size) return null;
  const seen = new Set<string>(filters.roleTypes);
  if (seen.size !== studentRoleSet.size) return null;
  for (const r of studentRoleSet) {
    if (!seen.has(r)) return null;
  }
  return "student";
}

interface RollupTotalSpec {
  scope: RollupScope;
  dimension?: RollupFacetDimension | undefined;
  key?: string | undefined;
}

function canUseRollupTotal(
  filters: SearchFilters,
  studentRoleSet: ReadonlySet<string>
): RollupTotalSpec | null {
  const scope = resolveRollupScope(studentRoleSet, filters);
  if (!scope) return null;
  if (
    filters.q?.trim() ||
    filters.workMode ||
    filters.clearance ||
    filters.citizenship ||
    filters.exportControl ||
    filters.hasPay ||
    (filters.postedDays && filters.postedDays > 0) ||
    (filters.termYear && filters.termYear > 0)
  ) {
    return null;
  }

  const state = filters.state ? filters.state.toUpperCase() : undefined;
  const activeDims: Array<{ dimension: RollupFacetDimension; key: string }> = [];
  if (filters.metro) {
    if (state && state !== "OH") return null;
    activeDims.push({ dimension: "ohio_metro", key: filters.metro });
  } else if (state) {
    activeDims.push({ dimension: "state", key: state });
  }
  if (filters.term) activeDims.push({ dimension: "term", key: filters.term });
  if (filters.degree) activeDims.push({ dimension: "degree", key: filters.degree });
  if (filters.major) activeDims.push({ dimension: "major", key: filters.major });

  if (activeDims.length === 0) return { scope };
  if (activeDims.length === 1) {
    const dim = activeDims[0];
    if (dim) return { scope, dimension: dim.dimension, key: dim.key };
  }
  return null;
}

function prepareRollupTotalQuery(
  db: D1Database | D1DatabaseSession,
  filters: SearchFilters,
  spec: RollupTotalSpec
): D1PreparedStatement {
  if (spec.dimension && spec.key) {
    if (spec.dimension === "state" && spec.key === "OH" && spec.scope === "all") {
      if (filters.company) {
        return db
          .prepare(
            `SELECT COALESCE(ohio_count, 0) AS cnt FROM company_stats WHERE company_slug = ?`
          )
          .bind(filters.company);
      }
      return db.prepare(`SELECT COALESCE(SUM(ohio_count), 0) AS cnt FROM company_stats`);
    }
    if (filters.company) {
      return db
        .prepare(
          `SELECT COALESCE(count, 0) AS cnt FROM company_facet_counts
           WHERE company_slug = ? AND scope = ? AND dimension = ? AND key = ?`
        )
        .bind(filters.company, spec.scope, spec.dimension, spec.key);
    }
    return db
      .prepare(
        `SELECT COALESCE(SUM(count), 0) AS cnt FROM company_facet_counts
         WHERE scope = ? AND dimension = ? AND key = ?`
      )
      .bind(spec.scope, spec.dimension, spec.key);
  }

  const col = spec.scope === "student" ? "intern_count" : "active_count";
  if (filters.company) {
    return db
      .prepare(`SELECT COALESCE(${col}, 0) AS cnt FROM company_stats WHERE company_slug = ?`)
      .bind(filters.company);
  }
  return db.prepare(`SELECT COALESCE(SUM(${col}), 0) AS cnt FROM company_stats`);
}

/**
 * Loads active postings only. Previously archived postings that reappear are
 * looked up and reactivated via UNIQUE(company_slug, external_id) on upsert.
 */
async function getCompanyJobsMap(
  db: D1Database | D1DatabaseSession,
  companySlug: string,
  metrics?: D1MetricsAccumulator
): Promise<Map<string, ExistingJobState>> {
  const res = await db
    .prepare(
      `SELECT id, external_id, content_hash, status, r2_key, missed_runs, extraction_meta_json
       FROM jobs WHERE company_slug = ? AND status = 'active'`
    )
    .bind(companySlug)
    .all<ExistingJobState>();
  recordD1Meta(metrics, res.meta);

  const map = new Map<string, ExistingJobState>();
  for (const row of res.results) {
    map.set(row.external_id, row);
  }
  return map;
}

async function listReparseCandidates(
  db: D1Database | D1DatabaseSession,
  companySlug: string,
  metrics?: D1MetricsAccumulator
): Promise<ReparseCandidateRow[]> {
  const rows = await db
    .prepare(
      `SELECT id, external_id, title, department, source_url, apply_url, locations_text,
              role_type, work_mode, clearance_level, export_control, us_citizenship_required,
              r2_key, posted_at, expires_at, extraction_meta_json
       FROM jobs WHERE company_slug = ? AND status = 'active' AND r2_key IS NOT NULL`
    )
    .bind(companySlug)
    .all<ReparseCandidateRow>();
  recordD1Meta(metrics, rows.meta);
  return rows.results;
}

async function listBackfillCandidates(
  db: D1Database | D1DatabaseSession,
  limit: number,
  promptVersion: number,
  defaultUiRoleFilter: AppConfig["ingest"]["defaultUiRoleFilter"],
  metrics?: D1MetricsAccumulator
): Promise<BackfillCandidateRow[]> {
  if (limit <= 0) return [];
  const rolePlaceholders = defaultUiRoleFilter.map(() => "?").join(", ");
  const rows = await db
    .prepare(
      `SELECT id, company_slug, content_hash
       FROM jobs
       WHERE status = 'active'
         AND detail_pending = 0
         AND (
           work_mode = 'unspecified'
           OR clearance_level = 'unspecified'
           OR export_control = 'unspecified'
           OR us_citizenship_required IS NULL
           OR role_type = 'other'
         )
         AND (
           CASE
             WHEN json_valid(extraction_meta_json) THEN
               CASE
                 WHEN json_extract(extraction_meta_json, '$.clefVersion') IS ?
                   AND json_extract(extraction_meta_json, '$.clefAttemptedHash') IS content_hash
                 THEN 0
                 ELSE 1
               END
             ELSE 1
           END
         ) = 1
       ORDER BY has_ohio DESC,
                CASE WHEN role_type IN (${rolePlaceholders}) THEN 0 ELSE 1 END,
                posted_at DESC,
                id DESC
       LIMIT ?`
    )
    .bind(promptVersion, ...defaultUiRoleFilter, limit)
    .all<BackfillCandidateRow>();
  recordD1Meta(metrics, rows.meta);
  return rows.results;
}

const PLAIN_FTS_TOKEN_RE = /^[\p{L}\p{N}_]+$/u;
const HAS_ALNUM_RE = /[\p{L}\p{N}]/u;

export function buildFtsQuery(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const tokens: string[] = [];
  const phraseRegex = /"([^"]+)"|(\S+)/g;
  for (const m of trimmed.matchAll(phraseRegex)) {
    const phrase = m[1];
    const word = m[2];
    if (phrase) {
      const safe = phrase.replace(/["*^():]/g, " ").trim();
      if (safe && HAS_ALNUM_RE.test(safe)) tokens.push(`"${safe}"`);
    } else if (word) {
      const safe = word.replace(/["*^():]/g, "").trim();
      if (!safe || !HAS_ALNUM_RE.test(safe)) continue;
      tokens.push(PLAIN_FTS_TOKEN_RE.test(safe) ? `${safe}*` : `"${safe}"`);
    }
  }
  return tokens.length > 0 ? tokens.join(" ") : null;
}

async function searchJobs(
  db: D1Database | D1DatabaseSession,
  filters: SearchFilters,
  config: JobReadConfig,
  studentRoleSet: ReadonlySet<string>
): Promise<{ items: JobListItem[]; total: number; page: number; pageSize: number }> {
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(
    config.maxPageSize,
    Math.max(1, filters.pageSize ?? config.defaultPageSize)
  );
  const offset = (page - 1) * pageSize;

  const dataWhere: string[] = [];
  const dataParams: unknown[] = [];
  const countWhere: string[] = [];
  const countParams: unknown[] = [];

  const pushBoth = (sql: string, ...values: unknown[]) => {
    dataWhere.push(sql);
    dataParams.push(...values);
    countWhere.push(sql);
    countParams.push(...values);
  };

  const ftsQuery = filters.q ? buildFtsQuery(filters.q) : null;
  const usingFts = Boolean(ftsQuery);

  if (usingFts) {
    pushBoth("jobs_fts MATCH ?", ftsQuery);
  }

  if (!filters.includeArchived) {
    pushBoth("j.status = 'active'");
  }

  if (filters.company) {
    pushBoth("j.company_slug = ?", filters.company);
  }

  if (!filters.allRoles && filters.roleTypes && filters.roleTypes.length > 0) {
    const placeholders = filters.roleTypes.map(() => "?").join(", ");
    pushBoth(`j.role_type IN (${placeholders})`, ...filters.roleTypes);
  }

  if (filters.state) {
    const stateUpper = filters.state.toUpperCase();
    if (stateUpper === "OH") {
      pushBoth("j.has_ohio = 1");
    } else {
      pushBoth(
        `j.id IN (
          SELECT jl.job_id FROM job_locations jl
          JOIN locations l ON l.id = jl.location_id
          WHERE l.state = ?
        )`,
        stateUpper
      );
    }
  }

  if (filters.metro) {
    pushBoth(
      `j.id IN (
        SELECT jl.job_id FROM job_locations jl
        JOIN locations l ON l.id = jl.location_id
        WHERE l.metro_area = ?
      )`,
      filters.metro
    );
  }

  // Keep EXISTS for ordered LIMIT queries (early stop via idx_jobs_active_sort),
  // but use j.id IN (...) for COUNT(*) so SQLite drives from the join-table index.
  if (filters.term) {
    if (filters.termYear && filters.termYear > 0) {
      dataWhere.push(
        `EXISTS (SELECT 1 FROM job_terms jt WHERE jt.job_id = j.id AND jt.term = ? AND (jt.year = ? OR jt.year = 0))`
      );
      dataParams.push(filters.term, filters.termYear);
      countWhere.push(
        `j.id IN (SELECT jt.job_id FROM job_terms jt WHERE jt.term = ? AND (jt.year = ? OR jt.year = 0))`
      );
      countParams.push(filters.term, filters.termYear);
    } else {
      dataWhere.push(`EXISTS (SELECT 1 FROM job_terms jt WHERE jt.job_id = j.id AND jt.term = ?)`);
      dataParams.push(filters.term);
      countWhere.push(`j.id IN (SELECT jt.job_id FROM job_terms jt WHERE jt.term = ?)`);
      countParams.push(filters.term);
    }
  }

  if (filters.degree) {
    dataWhere.push(
      `EXISTS (SELECT 1 FROM job_degree_levels jd WHERE jd.job_id = j.id AND jd.degree_level = ?)`
    );
    dataParams.push(filters.degree);
    countWhere.push(
      `j.id IN (SELECT jd.job_id FROM job_degree_levels jd WHERE jd.degree_level = ?)`
    );
    countParams.push(filters.degree);
  }

  if (filters.major) {
    dataWhere.push(`EXISTS (SELECT 1 FROM job_majors jm WHERE jm.job_id = j.id AND jm.major = ?)`);
    dataParams.push(filters.major);
    countWhere.push(`j.id IN (SELECT jm.job_id FROM job_majors jm WHERE jm.major = ?)`);
    countParams.push(filters.major);
  }

  if (filters.workMode) {
    pushBoth("j.work_mode = ?", filters.workMode);
  }

  if (filters.clearance) {
    pushBoth("j.clearance_level = ?", filters.clearance);
  }

  if (filters.citizenship === "required") {
    pushBoth("j.us_citizenship_required = 1");
  } else if (filters.citizenship === "not_required") {
    pushBoth("j.us_citizenship_required = 0");
  }

  if (filters.exportControl) {
    pushBoth("j.export_control = ?", filters.exportControl);
  }

  if (filters.hasPay) {
    pushBoth("(j.pay_min IS NOT NULL OR j.pay_max IS NOT NULL)");
  }

  if (filters.postedDays && filters.postedDays > 0) {
    const cutoff = new Date(Date.now() - filters.postedDays * 86_400_000).toISOString();
    pushBoth("COALESCE(j.posted_at, j.first_seen_at) >= ?", cutoff);
  }

  const fromSql = usingFts ? "FROM jobs_fts JOIN jobs j ON j.id = jobs_fts.rowid" : "FROM jobs j";
  const dataWhereSql = dataWhere.length > 0 ? `WHERE ${dataWhere.join(" AND ")}` : "";
  const countWhereSql = countWhere.length > 0 ? `WHERE ${countWhere.join(" AND ")}` : "";

  const sort = filters.sort ?? (usingFts ? "relevance" : "newest");
  const orderSql =
    sort === "relevance" && usingFts
      ? "ORDER BY bm25(jobs_fts, 6.0, 2.0, 2.0, 2.0, 1.5, 2.0, 1.0, 1.2) ASC, COALESCE(j.posted_at, j.first_seen_at) DESC"
      : sort === "pay"
        ? "ORDER BY COALESCE(j.pay_max, j.pay_min, -1) DESC, COALESCE(j.posted_at, j.first_seen_at) DESC"
        : "ORDER BY COALESCE(j.posted_at, j.first_seen_at) DESC, j.id DESC";

  const snippetSelect = usingFts
    ? "snippet(jobs_fts, 6, '<mark>', '</mark>', '…', 24) AS highlighted_snippet"
    : "NULL AS highlighted_snippet";

  const dataSql = `
    SELECT
      j.id, j.company_slug, j.company_name, j.external_id, j.title,
      j.source_url, j.apply_url, j.status, j.role_type, j.work_mode,
      j.pay_min, j.pay_max, j.pay_currency, j.pay_period,
      j.us_citizenship_required, j.export_control, j.clearance_level,
      j.locations_text, j.majors_text, j.terms_text, j.skills_json,
      j.summary_snippet, j.posted_at, j.first_seen_at, j.last_seen_at, j.archived_at,
      j.has_ohio,
      ${snippetSelect}
    ${fromSql}
    ${dataWhereSql}
    ${orderSql}
    LIMIT ? OFFSET ?
  `;

  const rollupSpec = canUseRollupTotal(filters, studentRoleSet);
  if (rollupSpec) {
    const [countRes, dataRes] = await db.batch<JobListItem & { cnt?: number }>([
      prepareRollupTotalQuery(db, filters, rollupSpec),
      db.prepare(dataSql).bind(...dataParams, pageSize, offset),
    ]);
    return {
      items: dataRes?.results ?? [],
      total: countRes?.results[0]?.cnt ?? 0,
      page,
      pageSize,
    };
  }

  if (page === 1) {
    const dataRes = await db
      .prepare(dataSql)
      .bind(...dataParams, pageSize + 1, offset)
      .all<JobListItem>();
    if (dataRes.results.length <= pageSize) {
      return { items: dataRes.results, total: dataRes.results.length, page, pageSize };
    }
    const countRow = await db
      .prepare(`SELECT COUNT(*) AS cnt ${fromSql} ${countWhereSql}`)
      .bind(...countParams)
      .first<{ cnt: number }>();
    return {
      items: dataRes.results.slice(0, pageSize),
      total: countRow?.cnt ?? dataRes.results.length,
      page,
      pageSize,
    };
  }

  const [countRes, dataRes] = await db.batch<JobListItem & { cnt?: number }>([
    db.prepare(`SELECT COUNT(*) AS cnt ${fromSql} ${countWhereSql}`).bind(...countParams),
    db.prepare(dataSql).bind(...dataParams, pageSize, offset),
  ]);

  return {
    items: dataRes?.results ?? [],
    total: countRes?.results[0]?.cnt ?? 0,
    page,
    pageSize,
  };
}

function rowString(row: Record<string, unknown>, key: string): string {
  const val = row[key];
  return typeof val === "string" ? val : "";
}

function rowOptString(row: Record<string, unknown>, key: string): string | null {
  const val = row[key];
  return typeof val === "string" ? val : null;
}

function rowNumber(row: Record<string, unknown>, key: string): number {
  const val = row[key];
  return typeof val === "number" ? val : 0;
}

async function getRollupFacets(
  db: D1Database | D1DatabaseSession,
  scope: RollupScope,
  facetCacheTtlMs: number,
  options?: {
    mode?: "all" | "ui" | undefined;
    includeOhioMetros?: boolean | undefined;
  }
): Promise<SearchFacets> {
  const mode = options?.mode ?? "all";
  const wantOhioMetros = mode === "all" || Boolean(options?.includeOhioMetros);
  const cacheKey = `${scope}:${mode}:${wantOhioMetros ? 1 : 0}`;
  let version: number | undefined;
  if (facetCacheTtlMs > 0) {
    version = await getDataVersion(db, facetCacheTtlMs);
    const cached = rollupFacetsCache.get(cacheKey);
    if (cached && cached.version === version) {
      return cached.facets;
    }
  }
  const companyCountCol = scope === "student" ? "intern_count" : "active_count";

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `SELECT key AS state, SUM(count) AS count
         FROM company_facet_counts
         WHERE scope = ? AND dimension = 'state'
         GROUP BY key
         ORDER BY CASE WHEN key = 'OH' THEN 0 ELSE 1 END, count DESC`
      )
      .bind(scope),
    db.prepare(
      `SELECT c.slug, c.name, COALESCE(cs.${companyCountCol}, 0) AS count
       FROM companies c
       LEFT JOIN company_stats cs ON cs.company_slug = c.slug
       ORDER BY count DESC, c.name ASC`
    ),
  ];

  let ohioMetrosIdx = -1;
  if (wantOhioMetros) {
    ohioMetrosIdx = stmts.length;
    stmts.push(
      db
        .prepare(
          `SELECT key AS metro_area, SUM(count) AS count
           FROM company_facet_counts
           WHERE scope = ? AND dimension = 'ohio_metro'
           GROUP BY key
           ORDER BY count DESC`
        )
        .bind(scope)
    );
  }

  let termsIdx = -1;
  let degreesIdx = -1;
  let majorsIdx = -1;
  let roleTypesIdx = -1;
  if (mode === "all") {
    termsIdx = stmts.length;
    stmts.push(
      db
        .prepare(
          `SELECT key AS term, SUM(count) AS count
           FROM company_facet_counts
           WHERE scope = ? AND dimension = 'term'
           GROUP BY key
           ORDER BY count DESC`
        )
        .bind(scope)
    );
    degreesIdx = stmts.length;
    stmts.push(
      db
        .prepare(
          `SELECT key AS degree_level, SUM(count) AS count
           FROM company_facet_counts
           WHERE scope = ? AND dimension = 'degree'
           GROUP BY key
           ORDER BY count DESC`
        )
        .bind(scope)
    );
    majorsIdx = stmts.length;
    stmts.push(
      db
        .prepare(
          `SELECT key AS major, SUM(count) AS count
           FROM company_facet_counts
           WHERE scope = ? AND dimension = 'major'
           GROUP BY key
           ORDER BY count DESC`
        )
        .bind(scope)
    );
    roleTypesIdx = stmts.length;
    stmts.push(
      db.prepare(
        `SELECT key AS role_type, SUM(count) AS count
         FROM company_facet_counts
         WHERE scope = 'all' AND dimension = 'role_type'
         GROUP BY key
         ORDER BY count DESC`
      )
    );
  }

  const results = await db.batch<Record<string, unknown>>(stmts);
  const rowsAt = (idx: number): Record<string, unknown>[] =>
    idx >= 0 ? (results[idx]?.results ?? []) : [];

  const facets: SearchFacets = {
    states: rowsAt(0).map((r) => ({ state: rowString(r, "state"), count: rowNumber(r, "count") })),
    companies: rowsAt(1).map((r) => ({
      slug: rowString(r, "slug"),
      name: rowString(r, "name"),
      count: rowNumber(r, "count"),
    })),
    ohioMetros: rowsAt(ohioMetrosIdx).map((r) => ({
      metro_area: rowString(r, "metro_area"),
      count: rowNumber(r, "count"),
    })),
    terms: rowsAt(termsIdx).map((r) => ({
      term: rowString(r, "term"),
      count: rowNumber(r, "count"),
    })),
    degrees: rowsAt(degreesIdx).map((r) => ({
      degree_level: rowString(r, "degree_level"),
      count: rowNumber(r, "count"),
    })),
    majors: rowsAt(majorsIdx).map((r) => ({
      major: rowString(r, "major"),
      count: rowNumber(r, "count"),
    })),
    roleTypes: rowsAt(roleTypesIdx).map((r) => ({
      role_type: rowString(r, "role_type"),
      count: rowNumber(r, "count"),
    })),
  };
  if (version !== undefined) {
    rollupFacetsCache.set(cacheKey, { version, facets });
  }
  return facets;
}

async function getSearchFacets(
  db: D1Database | D1DatabaseSession,
  studentRoleSet: ReadonlySet<string>,
  facetCacheTtlMs: number,
  filters?: Pick<SearchFilters, "roleTypes" | "allRoles" | "includeArchived">,
  options?: {
    mode?: "all" | "ui" | undefined;
    includeOhioMetros?: boolean | undefined;
  }
): Promise<SearchFacets> {
  const rollupScope = resolveRollupScope(studentRoleSet, filters);
  if (rollupScope) {
    return getRollupFacets(db, rollupScope, facetCacheTtlMs, options);
  }

  const statusCond = filters?.includeArchived ? "1=1" : "j.status = 'active'";
  const roleCondParams: string[] = [];
  let roleCond = "";
  if (filters && !filters.allRoles && filters.roleTypes && filters.roleTypes.length > 0) {
    const placeholders = filters.roleTypes.map(() => "?").join(", ");
    roleCond = ` AND j.role_type IN (${placeholders})`;
    roleCondParams.push(...filters.roleTypes);
  }

  const mode = options?.mode ?? "all";
  const wantOhioMetros = mode === "all" || Boolean(options?.includeOhioMetros);

  const statesStmt = db
    .prepare(
      `SELECT l.state, COUNT(DISTINCT jl.job_id) AS count
         FROM job_locations jl
         JOIN locations l ON l.id = jl.location_id
         JOIN jobs j ON j.id = jl.job_id
         WHERE ${statusCond} AND l.state IS NOT NULL${roleCond}
         GROUP BY l.state
         ORDER BY CASE WHEN l.state = 'OH' THEN 0 ELSE 1 END, count DESC`
    )
    .bind(...roleCondParams);

  const companiesStmt = db
    .prepare(
      `SELECT c.slug, c.name, COUNT(j.id) AS count
         FROM companies c
         LEFT JOIN jobs j ON j.company_slug = c.slug AND ${statusCond}${roleCond}
         GROUP BY c.slug
         ORDER BY count DESC, c.name ASC`
    )
    .bind(...roleCondParams);

  const stmts: D1PreparedStatement[] = [statesStmt, companiesStmt];
  let ohioMetrosIdx = -1;
  if (wantOhioMetros) {
    ohioMetrosIdx = stmts.length;
    stmts.push(
      db
        .prepare(
          `SELECT l.metro_area, COUNT(DISTINCT jl.job_id) AS count
             FROM job_locations jl
             JOIN locations l ON l.id = jl.location_id
             JOIN jobs j ON j.id = jl.job_id
             WHERE ${statusCond} AND l.state = 'OH' AND l.metro_area IS NOT NULL${roleCond}
             GROUP BY l.metro_area
             ORDER BY count DESC`
        )
        .bind(...roleCondParams)
    );
  }

  let termsIdx = -1;
  let degreesIdx = -1;
  let majorsIdx = -1;
  let roleTypesIdx = -1;
  if (mode === "all") {
    termsIdx = stmts.length;
    stmts.push(
      db
        .prepare(
          `SELECT jt.term, COUNT(DISTINCT jt.job_id) AS count
             FROM job_terms jt
             JOIN jobs j ON j.id = jt.job_id
             WHERE ${statusCond}${roleCond}
             GROUP BY jt.term
             ORDER BY count DESC`
        )
        .bind(...roleCondParams)
    );
    degreesIdx = stmts.length;
    stmts.push(
      db
        .prepare(
          `SELECT jd.degree_level, COUNT(DISTINCT jd.job_id) AS count
             FROM job_degree_levels jd
             JOIN jobs j ON j.id = jd.job_id
             WHERE ${statusCond}${roleCond}
             GROUP BY jd.degree_level
             ORDER BY count DESC`
        )
        .bind(...roleCondParams)
    );
    majorsIdx = stmts.length;
    stmts.push(
      db
        .prepare(
          `SELECT jm.major, COUNT(DISTINCT jm.job_id) AS count
             FROM job_majors jm
             JOIN jobs j ON j.id = jm.job_id
             WHERE ${statusCond}${roleCond}
             GROUP BY jm.major
             ORDER BY count DESC`
        )
        .bind(...roleCondParams)
    );
    roleTypesIdx = stmts.length;
    stmts.push(
      db.prepare(
        `SELECT role_type, COUNT(*) AS count
           FROM jobs j WHERE ${statusCond}
           GROUP BY role_type
           ORDER BY count DESC`
      )
    );
  }

  const results = await db.batch<Record<string, unknown>>(stmts);
  const rowsAt = (idx: number): Record<string, unknown>[] =>
    idx >= 0 ? (results[idx]?.results ?? []) : [];

  return {
    states: rowsAt(0).map((r) => ({ state: rowString(r, "state"), count: rowNumber(r, "count") })),
    companies: rowsAt(1).map((r) => ({
      slug: rowString(r, "slug"),
      name: rowString(r, "name"),
      count: rowNumber(r, "count"),
    })),
    ohioMetros: rowsAt(ohioMetrosIdx).map((r) => ({
      metro_area: rowString(r, "metro_area"),
      count: rowNumber(r, "count"),
    })),
    terms: rowsAt(termsIdx).map((r) => ({
      term: rowString(r, "term"),
      count: rowNumber(r, "count"),
    })),
    degrees: rowsAt(degreesIdx).map((r) => ({
      degree_level: rowString(r, "degree_level"),
      count: rowNumber(r, "count"),
    })),
    majors: rowsAt(majorsIdx).map((r) => ({
      major: rowString(r, "major"),
      count: rowNumber(r, "count"),
    })),
    roleTypes: rowsAt(roleTypesIdx).map((r) => ({
      role_type: rowString(r, "role_type"),
      count: rowNumber(r, "count"),
    })),
  };
}

async function getJobDetailById(
  db: D1Database | D1DatabaseSession,
  id: number
): Promise<JobDetailRecord | null> {
  const row = await db
    .prepare(
      `SELECT j.*, c.last_scraped_at AS company_last_scraped_at
       FROM jobs j
       LEFT JOIN companies c ON c.slug = j.company_slug
       WHERE j.id = ?`
    )
    .bind(id)
    .first<Omit<JobDetailRecord, "locations" | "terms" | "degrees" | "majors">>();

  if (!row) return null;

  const [locsRes, termsRes, degreesRes, majorsRes] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT l.id, l.canonical_key, l.city, l.state, l.country,
                l.metro_area, l.display_name, l.is_remote, jl.location_raw
         FROM job_locations jl
         JOIN locations l ON l.id = jl.location_id
         WHERE jl.job_id = ?
         ORDER BY CASE WHEN l.state = 'OH' THEN 0 ELSE 1 END, l.display_name ASC`
      )
      .bind(id),
    db
      .prepare(`SELECT term, year FROM job_terms WHERE job_id = ? ORDER BY year DESC, term ASC`)
      .bind(id),
    db.prepare(`SELECT degree_level FROM job_degree_levels WHERE job_id = ?`).bind(id),
    db.prepare(`SELECT major FROM job_majors WHERE job_id = ? ORDER BY major ASC`).bind(id),
  ]);
  recordD1BatchMeta(undefined, [locsRes, termsRes, degreesRes, majorsRes]);

  return {
    ...row,
    locations: (locsRes?.results ?? []).map((l) => ({
      id: rowNumber(l, "id"),
      canonical_key: rowString(l, "canonical_key"),
      city: rowOptString(l, "city"),
      state: rowOptString(l, "state"),
      country: rowString(l, "country"),
      metro_area: rowOptString(l, "metro_area"),
      display_name: rowString(l, "display_name"),
      is_remote: rowNumber(l, "is_remote"),
      location_raw: rowString(l, "location_raw"),
    })),
    terms: (termsRes?.results ?? []).map((t) => ({
      term: rowString(t, "term"),
      year: rowNumber(t, "year"),
    })),
    degrees: (degreesRes?.results ?? []).map((d) => rowString(d, "degree_level")),
    majors: (majorsRes?.results ?? []).map((m) => rowString(m, "major")),
  };
}

async function getEnrichmentRecordById(
  db: D1Database | D1DatabaseSession,
  id: number,
  metrics?: D1MetricsAccumulator
): Promise<EnrichmentCandidateRecord | null> {
  const res = await db
    .prepare(
      `SELECT id, company_slug, external_id, title, department, source_url, apply_url,
              role_type, work_mode, pay_min, pay_max, pay_currency, pay_period,
              us_citizenship_required, export_control, clearance_level,
              locations_text, description_text, qualifications_text, summary_snippet,
              content_hash, posted_at, expires_at, extraction_meta_json
       FROM jobs
       WHERE id = ?`
    )
    .bind(id)
    .all<EnrichmentCandidateRecord>();
  recordD1Meta(metrics, res.meta);
  return res.results[0] ?? null;
}

export function createJobReadRepo(
  db: D1Database | D1DatabaseSession,
  config: JobReadConfig,
  metrics?: D1MetricsAccumulator
): JobReadRepo {
  const studentRoleSet = new Set<string>(config.defaultUiRoleFilter);
  const facetCacheTtlMs = config.facetCacheTtlMs ?? 0;
  return {
    getCompanyJobsMap: (slug) => getCompanyJobsMap(db, slug, metrics),
    listReparseCandidates: (slug) => listReparseCandidates(db, slug, metrics),
    listBackfillCandidates: (limit, promptVersion) =>
      listBackfillCandidates(db, limit, promptVersion, config.defaultUiRoleFilter, metrics),
    search: (filters) => searchJobs(db, filters, config, studentRoleSet),
    getFacets: (filters, options) =>
      getSearchFacets(db, studentRoleSet, facetCacheTtlMs, filters, options),
    getDetailById: (id) => getJobDetailById(db, id),
    getEnrichmentRecordById: (id) => getEnrichmentRecordById(db, id, metrics),
  };
}
