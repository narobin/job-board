import { APP_CONFIG } from "../../config/app.config.ts";
import { MAJOR_LABELS } from "../../shared/enums.ts";
import type {
  ArchiveMissedResult,
  EnrichmentDbPatch,
  JobWriteRepo,
} from "../../shared/types/deps.ts";
import type {
  ExistingJobState,
  ExtractedJob,
  NormalizedLocation,
} from "../../shared/types/domain.ts";

async function touchUnchangedJobs(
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

async function upsertExtractedJob(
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
 * any that reach the threshold, returning R2 keys for the caller to delete.
 */
async function applyMissedRunsAndArchive(
  db: D1Database,
  companySlug: string,
  seenExternalIds: Set<string>,
  threshold: number,
  nowIso: string,
  existingJobs?: ExistingJobState[]
): Promise<ArchiveMissedResult> {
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

  const now = nowIso;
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

  return { archivedCount, r2KeysToDelete };
}

/**
 * Sanitizes user search text into a safe FTS5 MATCH query.
 */

async function markJobDetailFetchFailure(
  db: D1Database,
  jobId: number,
  seenAt: string,
  extractionMeta: Record<string, unknown>
): Promise<void> {
  await db
    .prepare(
      `UPDATE jobs SET last_seen_at = ?, missed_runs = 0, extraction_meta_json = ? WHERE id = ?`
    )
    .bind(seenAt, JSON.stringify(extractionMeta), jobId)
    .run();
}

async function applyJobEnrichmentPatch(
  db: D1Database,
  jobId: number,
  patch: EnrichmentDbPatch
): Promise<void> {
  const updates: string[] = [];
  const params: unknown[] = [];

  if (patch.roleType !== undefined) {
    updates.push("role_type = ?");
    params.push(patch.roleType);
  }
  if (patch.workMode !== undefined) {
    updates.push("work_mode = ?");
    params.push(patch.workMode);
  }
  if (patch.clearanceLevel !== undefined) {
    updates.push("clearance_level = ?");
    params.push(patch.clearanceLevel);
  }
  if (patch.exportControl !== undefined) {
    updates.push("export_control = ?");
    params.push(patch.exportControl);
  }
  if (patch.usCitizenshipRequired !== undefined) {
    updates.push("us_citizenship_required = ?");
    params.push(patch.usCitizenshipRequired ? 1 : 0);
  }

  if (updates.length === 0) return;

  updates.push("extraction_meta_json = ?");
  params.push(JSON.stringify(patch.provenance));
  params.push(jobId);

  await db
    .prepare(`UPDATE jobs SET ${updates.join(", ")} WHERE id = ?`)
    .bind(...params)
    .run();
}

export function createJobWriteRepo(db: D1Database): JobWriteRepo {
  return {
    upsertExtracted: (input) =>
      upsertExtractedJob(
        db,
        input.companySlug,
        input.companyName,
        input.job,
        input.r2Key,
        input.seenAt,
        {
          existingId: input.existingId,
          locationIdCache: input.locationIdCache,
        }
      ),
    touchUnchanged: (ids, seenAt) => touchUnchangedJobs(db, ids, seenAt),
    markDetailFetchFailure: (id, seenAt, extractionMeta) =>
      markJobDetailFetchFailure(db, id, seenAt, extractionMeta),
    applyMissedRuns: (slug, seenExternalIds, threshold, nowIso, existingJobs) =>
      applyMissedRunsAndArchive(db, slug, seenExternalIds, threshold, nowIso, existingJobs),
    applyEnrichmentPatch: (jobId, patch) => applyJobEnrichmentPatch(db, jobId, patch),
  };
}
