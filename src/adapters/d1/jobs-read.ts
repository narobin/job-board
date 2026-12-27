import { APP_CONFIG } from "../../config/app.config.ts";
import type { JobReadRepo } from "../../shared/types/deps.ts";
import type {
  ExistingJobState,
  JobDetailRecord,
  JobListItem,
  ReparseCandidateRow,
  SearchFacets,
  SearchFilters,
} from "../../shared/types/domain.ts";

async function getCompanyJobsMap(
  db: D1Database,
  companySlug: string
): Promise<Map<string, ExistingJobState>> {
  const res = await db
    .prepare(
      `SELECT id, external_id, content_hash, status, r2_key, missed_runs, extraction_meta_json
       FROM jobs WHERE company_slug = ?`
    )
    .bind(companySlug)
    .all<ExistingJobState>();

  const map = new Map<string, ExistingJobState>();
  for (const row of res.results) {
    map.set(row.external_id, row);
  }
  return map;
}

async function listReparseCandidates(
  db: D1Database,
  companySlug: string
): Promise<ReparseCandidateRow[]> {
  const rows = await db
    .prepare(
      `SELECT id, external_id, title, department, source_url, apply_url, locations_text,
              r2_key, posted_at, expires_at, extraction_meta_json
       FROM jobs WHERE company_slug = ? AND status = 'active' AND r2_key IS NOT NULL`
    )
    .bind(companySlug)
    .all<ReparseCandidateRow>();
  return rows.results;
}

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
      if (safe) tokens.push(`"${safe}"`);
    } else if (word) {
      const safe = word.replace(/["*^():]/g, "").trim();
      if (safe) tokens.push(`${safe}*`);
    }
  }
  return tokens.length > 0 ? tokens.join(" ") : null;
}

async function searchJobs(
  db: D1Database,
  filters: SearchFilters
): Promise<{ items: JobListItem[]; total: number; page: number; pageSize: number }> {
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(
    APP_CONFIG.db.maxPageSize,
    Math.max(1, filters.pageSize ?? APP_CONFIG.db.defaultPageSize)
  );
  const offset = (page - 1) * pageSize;

  const where: string[] = [];
  const params: unknown[] = [];

  const ftsQuery = filters.q ? buildFtsQuery(filters.q) : null;
  const usingFts = Boolean(ftsQuery);

  if (usingFts) {
    where.push("jobs_fts MATCH ?");
    params.push(ftsQuery);
  }

  if (!filters.includeArchived) {
    where.push("j.status = 'active'");
  }

  if (filters.company) {
    where.push("j.company_slug = ?");
    params.push(filters.company);
  }

  if (!filters.allRoles && filters.roleTypes && filters.roleTypes.length > 0) {
    const placeholders = filters.roleTypes.map(() => "?").join(", ");
    where.push(`j.role_type IN (${placeholders})`);
    params.push(...filters.roleTypes);
  }

  if (filters.state) {
    where.push(
      `EXISTS (
        SELECT 1 FROM job_locations jl
        JOIN locations l ON l.id = jl.location_id
        WHERE jl.job_id = j.id AND l.state = ?
      )`
    );
    params.push(filters.state.toUpperCase());
  }

  if (filters.metro) {
    where.push(
      `EXISTS (
        SELECT 1 FROM job_locations jl
        JOIN locations l ON l.id = jl.location_id
        WHERE jl.job_id = j.id AND l.metro_area = ?
      )`
    );
    params.push(filters.metro);
  }

  if (filters.term) {
    if (filters.termYear && filters.termYear > 0) {
      where.push(
        `EXISTS (SELECT 1 FROM job_terms jt WHERE jt.job_id = j.id AND jt.term = ? AND (jt.year = ? OR jt.year = 0))`
      );
      params.push(filters.term, filters.termYear);
    } else {
      where.push(`EXISTS (SELECT 1 FROM job_terms jt WHERE jt.job_id = j.id AND jt.term = ?)`);
      params.push(filters.term);
    }
  }

  if (filters.degree) {
    where.push(
      `EXISTS (SELECT 1 FROM job_degree_levels jd WHERE jd.job_id = j.id AND jd.degree_level = ?)`
    );
    params.push(filters.degree);
  }

  if (filters.major) {
    where.push(`EXISTS (SELECT 1 FROM job_majors jm WHERE jm.job_id = j.id AND jm.major = ?)`);
    params.push(filters.major);
  }

  if (filters.workMode) {
    where.push("j.work_mode = ?");
    params.push(filters.workMode);
  }

  if (filters.clearance) {
    where.push("j.clearance_level = ?");
    params.push(filters.clearance);
  }

  if (filters.citizenship === "required") {
    where.push("j.us_citizenship_required = 1");
  } else if (filters.citizenship === "not_required") {
    where.push("j.us_citizenship_required = 0");
  }

  if (filters.exportControl) {
    where.push("j.export_control = ?");
    params.push(filters.exportControl);
  }

  if (filters.hasPay) {
    where.push("(j.pay_min IS NOT NULL OR j.pay_max IS NOT NULL)");
  }

  if (filters.postedDays && filters.postedDays > 0) {
    const cutoff = new Date(Date.now() - filters.postedDays * 86_400_000).toISOString();
    where.push("COALESCE(j.posted_at, j.first_seen_at) >= ?");
    params.push(cutoff);
  }

  const fromSql = usingFts ? "FROM jobs_fts JOIN jobs j ON j.id = jobs_fts.rowid" : "FROM jobs j";
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

  const sort = filters.sort ?? (usingFts ? "relevance" : "newest");
  const orderSql =
    sort === "relevance" && usingFts
      ? "ORDER BY bm25(jobs_fts, 6.0, 2.0, 2.0, 2.0, 1.5, 2.0, 1.0, 1.2) ASC, COALESCE(j.posted_at, j.first_seen_at) DESC"
      : sort === "pay"
        ? "ORDER BY COALESCE(j.pay_max, j.pay_min, -1) DESC, COALESCE(j.posted_at, j.first_seen_at) DESC"
        : "ORDER BY COALESCE(j.posted_at, j.first_seen_at) DESC, j.id DESC";

  const countSql = `SELECT COUNT(*) AS cnt ${fromSql} ${whereSql}`;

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
    ${whereSql}
    ${orderSql}
    LIMIT ? OFFSET ?
  `;

  const [countRes, dataRes] = await db.batch<JobListItem & { cnt?: number }>([
    db.prepare(countSql).bind(...params),
    db.prepare(dataSql).bind(...params, pageSize, offset),
  ]);

  const total = countRes?.results[0]?.cnt ?? 0;
  const items: JobListItem[] = dataRes?.results ?? [];

  return { items, total, page, pageSize };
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

async function getSearchFacets(
  db: D1Database,
  filters?: Pick<SearchFilters, "roleTypes" | "allRoles" | "includeArchived">,
  options?: {
    mode?: "all" | "ui" | undefined;
    includeOhioMetros?: boolean | undefined;
  }
): Promise<SearchFacets> {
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

async function getJobDetailById(db: D1Database, id: number): Promise<JobDetailRecord | null> {
  const row = await db
    .prepare(`SELECT j.* FROM jobs j WHERE j.id = ?`)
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

export function createJobReadRepo(db: D1Database): JobReadRepo {
  return {
    getCompanyJobsMap: (slug) => getCompanyJobsMap(db, slug),
    listReparseCandidates: (slug) => listReparseCandidates(db, slug),
    search: (filters) => searchJobs(db, filters),
    getFacets: (filters, options) => getSearchFacets(db, filters, options),
    getDetailById: (id) => getJobDetailById(db, id),
  };
}
