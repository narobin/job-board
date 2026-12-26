import type {
  ExtractedJob,
  NormalizedLocation,
  SearchFilters,
} from "../types/domain.ts";
import { MAJOR_LABELS } from "../extract/deterministic.ts";
import { deleteRawPayload } from "../storage/r2.ts";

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
  for (const row of res.results ?? []) {
    map.set(row.external_id, row);
  }
  return map;
}

export async function touchUnchangedJob(
  db: D1Database,
  jobId: number,
  seenAt: string
): Promise<void> {
  await db
    .prepare(
      `UPDATE jobs SET
        last_seen_at = ?,
        missed_runs = 0,
        status = 'active',
        archived_at = NULL
       WHERE id = ?`
    )
    .bind(seenAt, jobId)
    .run();
}

async function ensureCanonicalLocations(
  db: D1Database,
  locations: NormalizedLocation[]
): Promise<Map<string, number>> {
  const idMap = new Map<string, number>();
  if (locations.length === 0) return idMap;

  const insertStmts = locations.map((loc) =>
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

  const keys = locations.map((l) => l.canonicalKey);
  const placeholders = keys.map(() => "?").join(", ");
  const fetched = await db
    .prepare(`SELECT id, canonical_key FROM locations WHERE canonical_key IN (${placeholders})`)
    .bind(...keys)
    .all<{ id: number; canonical_key: string }>();

  for (const row of fetched.results ?? []) {
    idMap.set(row.canonical_key, row.id);
  }
  return idMap;
}

export async function upsertExtractedJob(
  db: D1Database,
  companySlug: string,
  companyName: string,
  job: ExtractedJob,
  r2Key: string | null,
  seenAt: string
): Promise<{ jobId: number; isNew: boolean }> {
  const existing = await db
    .prepare(`SELECT id FROM jobs WHERE company_slug = ? AND external_id = ?`)
    .bind(companySlug, job.externalId)
    .first<{ id: number }>();

  const locationsText = job.locations.map((l) => l.displayName).join(" • ");
  const majorsText = job.majors.map((m) => MAJOR_LABELS[m] ?? m).join(", ");
  const termsText = job.terms
    .map((t) => (t.year > 0 ? `${t.term} ${t.year}` : t.term))
    .join(", ");

  let jobId: number;
  if (!existing) {
    const res = await db
      .prepare(
        `INSERT INTO jobs (
          company_slug, company_name, external_id, title, department, source_url, apply_url,
          status, role_type, work_mode, pay_min, pay_max, pay_currency, pay_period,
          us_citizenship_required, export_control, clearance_level,
          grad_year_min, grad_year_max, class_years_json, skills_json,
          description_text, qualifications_text, summary_snippet,
          locations_text, majors_text, terms_text,
          content_hash, r2_key, posted_at, expires_at,
          first_seen_at, last_seen_at, archived_at, missed_runs, extraction_meta_json
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          'active', ?, ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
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
        job.contentHash,
        r2Key,
        job.postedAt,
        job.expiresAt,
        seenAt,
        seenAt,
        JSON.stringify(job.provenance)
      )
      .run();
    jobId = Number(res.meta.last_row_id);
  } else {
    jobId = existing.id;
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
  const locationIdMap = await ensureCanonicalLocations(db, job.locations);
  const joinStmts: D1PreparedStatement[] = [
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

  await db.batch(joinStmts);
  return { jobId, isNew: !existing };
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
  threshold: number
): Promise<number> {
  const activeRes = await db
    .prepare(
      `SELECT id, external_id, r2_key, missed_runs
       FROM jobs WHERE company_slug = ? AND status = 'active'`
    )
    .bind(companySlug)
    .all<{ id: number; external_id: string; r2_key: string | null; missed_runs: number }>();

  const now = new Date().toISOString();
  const updateStmts: D1PreparedStatement[] = [];
  const r2KeysToDelete: string[] = [];
  let archivedCount = 0;

  for (const row of activeRes.results ?? []) {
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
        db
          .prepare(`UPDATE jobs SET missed_runs = ? WHERE id = ?`)
          .bind(nextMissed, row.id)
      );
    }
  }

  // Batch D1 updates in chunks of 100
  for (let i = 0; i < updateStmts.length; i += 100) {
    await db.batch(updateStmts.slice(i, i + 100));
  }

  // Delete archived R2 objects
  for (const key of r2KeysToDelete) {
    await deleteRawPayload(bucket, key);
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
  const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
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

  const fromSql = usingFts
    ? "FROM jobs_fts JOIN jobs j ON j.id = jobs_fts.rowid"
    : "FROM jobs j";
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

  const sort = filters.sort ?? (usingFts ? "relevance" : "newest");
  const orderSql =
    sort === "relevance" && usingFts
      ? "ORDER BY bm25(jobs_fts, 6.0, 2.0, 2.0, 2.0, 1.5, 2.0, 1.0, 1.2) ASC, COALESCE(j.posted_at, j.first_seen_at) DESC"
      : sort === "pay"
        ? "ORDER BY COALESCE(j.pay_max, j.pay_min, -1) DESC, COALESCE(j.posted_at, j.first_seen_at) DESC"
        : "ORDER BY COALESCE(j.posted_at, j.first_seen_at) DESC, j.id DESC";

  const countSql = `SELECT COUNT(*) AS cnt ${fromSql} ${whereSql}`;
  const countRow = await db.prepare(countSql).bind(...params).first<{ cnt: number }>();
  const total = countRow?.cnt ?? 0;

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
      j.summary_snippet, j.posted_at, j.last_seen_at, j.archived_at,
      EXISTS (
        SELECT 1 FROM job_locations jl
        JOIN locations l ON l.id = jl.location_id
        WHERE jl.job_id = j.id AND l.state = 'OH'
      ) AS has_ohio,
      ${snippetSelect}
    ${fromSql}
    ${whereSql}
    ${orderSql}
    LIMIT ? OFFSET ?
  `;

  const res = await db
    .prepare(dataSql)
    .bind(...params, pageSize, offset)
    .all<JobListItem>();

  return { items: res.results ?? [], total, page, pageSize };
}

export async function getSearchFacets(
  db: D1Database,
  filters?: Pick<SearchFilters, "roleTypes" | "allRoles" | "includeArchived">
): Promise<SearchFacets> {
  const statusCond = filters?.includeArchived ? "1=1" : "j.status = 'active'";
  const roleCondParams: string[] = [];
  let roleCond = "";
  if (filters && !filters.allRoles && filters.roleTypes && filters.roleTypes.length > 0) {
    const placeholders = filters.roleTypes.map(() => "?").join(", ");
    roleCond = ` AND j.role_type IN (${placeholders})`;
    roleCondParams.push(...filters.roleTypes);
  }

  const [states, ohioMetros, companies, terms, degrees, majors, roleTypes] =
    await Promise.all([
      db
        .prepare(
          `SELECT l.state, COUNT(DISTINCT jl.job_id) AS count
           FROM job_locations jl
           JOIN locations l ON l.id = jl.location_id
           JOIN jobs j ON j.id = jl.job_id
           WHERE ${statusCond} AND l.state IS NOT NULL${roleCond}
           GROUP BY l.state
           ORDER BY CASE WHEN l.state = 'OH' THEN 0 ELSE 1 END, count DESC`
        )
        .bind(...roleCondParams)
        .all<{ state: string; count: number }>(),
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
        .all<{ metro_area: string; count: number }>(),
      db
        .prepare(
          `SELECT c.slug, c.name, COUNT(j.id) AS count
           FROM companies c
           LEFT JOIN jobs j ON j.company_slug = c.slug AND ${statusCond}${roleCond}
           GROUP BY c.slug
           ORDER BY count DESC, c.name ASC`
        )
        .bind(...roleCondParams)
        .all<{ slug: string; name: string; count: number }>(),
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
        .all<{ term: string; count: number }>(),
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
        .all<{ degree_level: string; count: number }>(),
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
        .all<{ major: string; count: number }>(),
      db
        .prepare(
          `SELECT role_type, COUNT(*) AS count
           FROM jobs j WHERE ${statusCond}
           GROUP BY role_type
           ORDER BY count DESC`
        )
        .all<{ role_type: string; count: number }>(),
    ]);

  return {
    states: states.results ?? [],
    ohioMetros: ohioMetros.results ?? [],
    companies: companies.results ?? [],
    terms: terms.results ?? [],
    degrees: degrees.results ?? [],
    majors: majors.results ?? [],
    roleTypes: roleTypes.results ?? [],
  };
}

export async function getJobDetailById(
  db: D1Database,
  id: number
): Promise<JobDetailRecord | null> {
  const row = await db
    .prepare(
      `SELECT j.*,
        EXISTS (
          SELECT 1 FROM job_locations jl
          JOIN locations l ON l.id = jl.location_id
          WHERE jl.job_id = j.id AND l.state = 'OH'
        ) AS has_ohio
       FROM jobs j WHERE j.id = ?`
    )
    .bind(id)
    .first<Omit<JobDetailRecord, "locations" | "terms" | "degrees" | "majors">>();

  if (!row) return null;

  const [locs, terms, degrees, majors] = await Promise.all([
    db
      .prepare(
        `SELECT l.id, l.canonical_key, l.city, l.state, l.country,
                l.metro_area, l.display_name, l.is_remote, jl.location_raw
         FROM job_locations jl
         JOIN locations l ON l.id = jl.location_id
         WHERE jl.job_id = ?
         ORDER BY CASE WHEN l.state = 'OH' THEN 0 ELSE 1 END, l.display_name ASC`
      )
      .bind(id)
      .all<JobDetailRecord["locations"][number]>(),
    db
      .prepare(`SELECT term, year FROM job_terms WHERE job_id = ? ORDER BY year DESC, term ASC`)
      .bind(id)
      .all<{ term: string; year: number }>(),
    db
      .prepare(`SELECT degree_level FROM job_degree_levels WHERE job_id = ?`)
      .bind(id)
      .all<{ degree_level: string }>(),
    db
      .prepare(`SELECT major FROM job_majors WHERE job_id = ? ORDER BY major ASC`)
      .bind(id)
      .all<{ major: string }>(),
  ]);

  return {
    ...row,
    locations: locs.results ?? [],
    terms: terms.results ?? [],
    degrees: (degrees.results ?? []).map((d) => d.degree_level),
    majors: (majors.results ?? []).map((m) => m.major),
  };
}
