import { APP_CONFIG } from "../config/app.config.ts";
import type { ExtractedJob, NormalizedLocation, SearchFilters } from "../types/domain.ts";
import { MAJOR_LABELS } from "../types/enums.ts";
import { deleteRawPayloads } from "../storage/r2.ts";

export interface ExistingJobState {
  id: number;
  external_id: string;
  content_hash: string;
  status: "active" | "archived";
  r2_key: string | null;
  missed_runs: number;
  extraction_meta_json: string;
}

export interface JobListItem {
  id: number;
  company_slug: string;
  company_name: string;
  external_id: string;
  title: string;
  source_url: string;
  apply_url: string | null;
  status: "active" | "archived";
  role_type: string;
  work_mode: string;
  pay_min: number | null;
  pay_max: number | null;
  pay_currency: string | null;
  pay_period: string | null;
  us_citizenship_required: number | null;
  export_control: string;
  clearance_level: string;
  locations_text: string;
  majors_text: string;
  terms_text: string;
  skills_json: string;
  summary_snippet: string;
  posted_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
  archived_at: string | null;
  has_ohio: number;
  highlighted_snippet?: string | null;
}

export interface JobDetailRecord extends JobListItem {
  department: string | null;
  grad_year_min: number | null;
  grad_year_max: number | null;
  class_years_json: string;
  description_text: string;
  qualifications_text: string;
  expires_at: string | null;
  first_seen_at: string;
  r2_key: string | null;
  extraction_meta_json: string;
  locations: Array<{
    id: number;
    canonical_key: string;
    city: string | null;
    state: string | null;
    country: string;
    metro_area: string | null;
    display_name: string;
    is_remote: number;
    location_raw: string;
  }>;
  terms: Array<{ term: string; year: number }>;
  degrees: string[];
  majors: string[];
}

export interface SearchFacets {
  states: Array<{ state: string; count: number }>;
  ohioMetros: Array<{ metro_area: string; count: number }>;
  companies: Array<{ slug: string; name: string; count: number }>;
  terms: Array<{ term: string; count: number }>;
  degrees: Array<{ degree_level: string; count: number }>;
  majors: Array<{ major: string; count: number }>;
  roleTypes: Array<{ role_type: string; count: number }>;
}

export async function getCompanyJobsMap(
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

export async function touchUnchangedJobs(
  db: D1Database,
  jobIds: number[],
  seenAt: string
): Promise<number> {
  if (jobIds.length === 0) return 0;
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < jobIds.length; i += APP_CONFIG.db.inClauseChunkSize) {
    const chunk = jobIds.slice(i, i + APP_CONFIG.db.inClauseChunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    stmts.push(
      db
        .prepare(
          `UPDATE jobs SET
            last_seen_at = ?,
            missed_runs = 0,
            status = 'active',
            archived_at = NULL
           WHERE id IN (${placeholders})`
        )
        .bind(seenAt, ...chunk)
    );
  }
  await db.batch(stmts);
  return stmts.length;
}

async function ensureCanonicalLocations(
  db: D1Database,
  locations: NormalizedLocation[],
  cache?: Map<string, number>
): Promise<Map<string, number>> {
  const idMap = new Map<string, number>();
  if (locations.length === 0) return idMap;

  const missing: NormalizedLocation[] = [];
  for (const loc of locations) {
    const cached = cache?.get(loc.canonicalKey);
    if (cached !== undefined) {
      idMap.set(loc.canonicalKey, cached);
    } else {
      missing.push(loc);
    }
  }
  if (missing.length === 0) return idMap;

  const insertStmts = missing.map((loc) =>
    db
      .prepare(
        `INSERT INTO locations (canonical_key, city, state, country, metro_area, display_name, is_us, is_remote)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(canonical_key) DO UPDATE SET
           city = COALESCE(excluded.city, locations.city),
           state = COALESCE(excluded.state, locations.state),
           metro_area = COALESCE(excluded.metro_area, locations.metro_area),
           display_name = excluded.display_name,
           is_us = excluded.is_us,
           is_remote = excluded.is_remote`
      )
      .bind(
        loc.canonicalKey,
        loc.city,
        loc.state,
        loc.country,
        loc.metroArea,
        loc.displayName,
        loc.isUs ? 1 : 0,
        loc.isRemote ? 1 : 0
      )
  );
  await db.batch(insertStmts);

  const keys = missing.map((l) => l.canonicalKey);
  const placeholders = keys.map(() => "?").join(", ");
  const fetched = await db
    .prepare(`SELECT id, canonical_key FROM locations WHERE canonical_key IN (${placeholders})`)
    .bind(...keys)
    .all<{ id: number; canonical_key: string }>();

  for (const row of fetched.results) {
    idMap.set(row.canonical_key, row.id);
    cache?.set(row.canonical_key, row.id);
  }
  return idMap;
}

export async function upsertExtractedJob(
  db: D1Database,
  companySlug: string,
  companyName: string,
  job: ExtractedJob,
  r2Key: string | null,
  seenAt: string,
  options?: {
    existingId?: number | undefined;
    locationIdCache?: Map<string, number> | undefined;
  }
): Promise<{ jobId: number; isNew: boolean }> {
  let existingId = options?.existingId;
  if (existingId === undefined) {
    const existing = await db
      .prepare(`SELECT id FROM jobs WHERE company_slug = ? AND external_id = ?`)
      .bind(companySlug, job.externalId)
      .first<{ id: number }>();
    existingId = existing?.id;
  }

  const locationsText = job.locations.map((l) => l.displayName).join(" • ");
  const majorsText = job.majors.map((m) => MAJOR_LABELS[m]).join(", ");
  const termsText = job.terms.map((t) => (t.year > 0 ? `${t.term} ${t.year}` : t.term)).join(", ");
  const hasOhio = job.locations.some((l) => l.state === "OH") ? 1 : 0;
  const detailPending =
    (job.provenance as Record<string, unknown>)["detailPending"] === true ? 1 : 0;

  let jobId: number;
  let isNew = false;
  if (existingId === undefined) {
    isNew = true;
    const res = await db
      .prepare(
        `INSERT INTO jobs (
          company_slug, company_name, external_id, title, department, source_url, apply_url,
          status, role_type, work_mode, pay_min, pay_max, pay_currency, pay_period,
          us_citizenship_required, export_control, clearance_level,
          grad_year_min, grad_year_max, class_years_json, skills_json,
          description_text, qualifications_text, summary_snippet,
          locations_text, majors_text, terms_text, has_ohio, detail_pending,
          content_hash, r2_key, posted_at, expires_at,
          first_seen_at, last_seen_at, archived_at, missed_runs, extraction_meta_json
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          'active', ?, ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, NULL, 0, ?
        )`
      )
      .bind(
        companySlug,
        companyName,
        job.externalId,
        job.title,
        job.department,
        job.sourceUrl,
        job.applyUrl,
        job.roleType,
        job.workMode,
        job.payMin,
        job.payMax,
        job.payCurrency,
        job.payPeriod,
        job.usCitizenshipRequired === null ? null : job.usCitizenshipRequired ? 1 : 0,
        job.exportControl,
        job.clearanceLevel,
        job.gradYearMin,
        job.gradYearMax,
        JSON.stringify(job.classYears),
        JSON.stringify(job.skills),
        job.descriptionText,
        job.qualificationsText,
        job.summarySnippet,
        locationsText,
        majorsText,
        termsText,
        hasOhio,
        detailPending,
        job.contentHash,
        r2Key,
        job.postedAt,
        job.expiresAt,
        seenAt,
        seenAt,
        JSON.stringify(job.provenance)
      )
      .run();
    jobId = res.meta.last_row_id;
  } else {
    jobId = existingId;
    await db
      .prepare(
        `UPDATE jobs SET
          company_name = ?,
          title = ?,
          department = ?,
          source_url = ?,
          apply_url = ?,
          status = 'active',
          role_type = ?,
          work_mode = ?,
          pay_min = ?,
          pay_max = ?,
          pay_currency = ?,
          pay_period = ?,
          us_citizenship_required = ?,
          export_control = ?,
          clearance_level = ?,
          grad_year_min = ?,
          grad_year_max = ?,
          class_years_json = ?,
          skills_json = ?,
          description_text = ?,
          qualifications_text = ?,
          summary_snippet = ?,
          locations_text = ?,
          majors_text = ?,
          terms_text = ?,
          has_ohio = ?,
          detail_pending = ?,
          content_hash = ?,
          r2_key = COALESCE(?, r2_key),
          posted_at = COALESCE(?, posted_at),
          expires_at = ?,
          last_seen_at = ?,
          archived_at = NULL,
          missed_runs = 0,
          extraction_meta_json = ?
        WHERE id = ?`
      )
      .bind(
        companyName,
        job.title,
        job.department,
        job.sourceUrl,
        job.applyUrl,
        job.roleType,
        job.workMode,
        job.payMin,
        job.payMax,
        job.payCurrency,
        job.payPeriod,
        job.usCitizenshipRequired === null ? null : job.usCitizenshipRequired ? 1 : 0,
        job.exportControl,
        job.clearanceLevel,
        job.gradYearMin,
        job.gradYearMax,
        JSON.stringify(job.classYears),
        JSON.stringify(job.skills),
        job.descriptionText,
        job.qualificationsText,
        job.summarySnippet,
        locationsText,
        majorsText,
        termsText,
        hasOhio,
        detailPending,
        job.contentHash,
        r2Key,
        job.postedAt,
        job.expiresAt,
        seenAt,
        JSON.stringify(job.provenance),
        jobId
      )
      .run();
  }

  // Upsert canonical locations & refresh join tables cleanly
  const locationIdMap = await ensureCanonicalLocations(db, job.locations, options?.locationIdCache);
  const joinStmts: D1PreparedStatement[] = isNew
    ? []
    : [
        db.prepare(`DELETE FROM job_locations WHERE job_id = ?`).bind(jobId),
        db.prepare(`DELETE FROM job_terms WHERE job_id = ?`).bind(jobId),
        db.prepare(`DELETE FROM job_degree_levels WHERE job_id = ?`).bind(jobId),
        db.prepare(`DELETE FROM job_majors WHERE job_id = ?`).bind(jobId),
      ];

  for (const loc of job.locations) {
    const locId = locationIdMap.get(loc.canonicalKey);
    if (locId !== undefined) {
      joinStmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO job_locations (job_id, location_id, location_raw) VALUES (?, ?, ?)`
          )
          .bind(jobId, locId, loc.raw)
      );
      joinStmts.push(
        db
          .prepare(
            `INSERT INTO company_locations (company_slug, location_id, source, first_seen_at, last_seen_at)
             VALUES (?, ?, 'scraped', ?, ?)
             ON CONFLICT(company_slug, location_id) DO UPDATE SET
               source = CASE WHEN company_locations.source = 'seed' THEN 'both' ELSE company_locations.source END,
               last_seen_at = excluded.last_seen_at`
          )
          .bind(companySlug, locId, seenAt, seenAt)
      );
    }
  }

  for (const term of job.terms) {
    joinStmts.push(
      db
        .prepare(`INSERT OR IGNORE INTO job_terms (job_id, term, year) VALUES (?, ?, ?)`)
        .bind(jobId, term.term, term.year)
    );
  }

  for (const degree of job.degreeLevels) {
    joinStmts.push(
      db
        .prepare(`INSERT OR IGNORE INTO job_degree_levels (job_id, degree_level) VALUES (?, ?)`)
        .bind(jobId, degree)
    );
  }

  for (const major of job.majors) {
    joinStmts.push(
      db
        .prepare(`INSERT OR IGNORE INTO job_majors (job_id, major) VALUES (?, ?)`)
        .bind(jobId, major)
    );
  }

  if (joinStmts.length > 0) {
    await db.batch(joinStmts);
  }
  return { jobId, isNew };
}

/**
 * Increments missed_runs for unseen active postings of a company and archives
 * any that reach the threshold (also deleting their raw R2 payload).
 */
export async function applyMissedRunsAndArchive(
  db: D1Database,
  bucket: R2Bucket,
  companySlug: string,
  seenExternalIds: Set<string>,
  threshold: number,
  existingJobs?: ExistingJobState[]
): Promise<number> {
  const activeRows = existingJobs
    ? existingJobs.filter((r) => r.status === "active")
    : (
        await db
          .prepare(
            `SELECT id, external_id, r2_key, missed_runs
             FROM jobs WHERE company_slug = ? AND status = 'active'`
          )
          .bind(companySlug)
          .all<{ id: number; external_id: string; r2_key: string | null; missed_runs: number }>()
      ).results;

  const now = new Date().toISOString();
  const updateStmts: D1PreparedStatement[] = [];
  const r2KeysToDelete: string[] = [];
  let archivedCount = 0;

  for (const row of activeRows) {
    if (seenExternalIds.has(row.external_id)) continue;
    const nextMissed = row.missed_runs + 1;
    if (nextMissed >= threshold) {
      archivedCount++;
      if (row.r2_key) r2KeysToDelete.push(row.r2_key);
      updateStmts.push(
        db
          .prepare(
            `UPDATE jobs SET
              missed_runs = ?,
              status = 'archived',
              archived_at = ?,
              r2_key = NULL
             WHERE id = ?`
          )
          .bind(nextMissed, now, row.id)
      );
    } else {
      updateStmts.push(
        db.prepare(`UPDATE jobs SET missed_runs = ? WHERE id = ?`).bind(nextMissed, row.id)
      );
    }
  }

  for (let i = 0; i < updateStmts.length; i += 100) {
    await db.batch(updateStmts.slice(i, i + 100));
  }

  if (r2KeysToDelete.length > 0) {
    await deleteRawPayloads(bucket, r2KeysToDelete);
  }

  return archivedCount;
}

/**
 * Sanitizes user search text into a safe FTS5 MATCH query.
 */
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

export async function searchJobs(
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

export async function getSearchFacets(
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

export async function getJobDetailById(
  db: D1Database,
  id: number
): Promise<JobDetailRecord | null> {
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
