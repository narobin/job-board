import type { AppConfig } from "../../shared/config.ts";
import { MAJOR_LABELS } from "../../shared/enums.ts";
import type {
  ArchiveMissedResult,
  EnrichmentDbPatch,
  JobWriteRepo,
  UpsertJobResult,
} from "../../shared/types/deps.ts";
import type {
  ExistingJobState,
  ExtractedJob,
  NormalizedLocation,
} from "../../shared/types/domain.ts";
import { recordD1BatchMeta, recordD1Meta, type D1MetricsAccumulator } from "./metrics.ts";
import { refreshCompanyRollups } from "./rollups.ts";

interface JobWriteConfig {
  readonly inClauseChunkSize: number;
  readonly defaultUiRoleFilter: AppConfig["ingest"]["defaultUiRoleFilter"];
}

/**
 * Only resets jobs that previously missed a run or were archived.
 * Healthy active rows with `missed_runs = 0` are intentionally untouched to
 * avoid rewriting the row and every status-bearing index on every scrape.
 */
async function touchUnchangedJobs(
  db: D1Database,
  jobIds: number[],
  seenAt: string,
  inClauseChunkSize: number,
  metrics?: D1MetricsAccumulator
): Promise<number> {
  if (jobIds.length === 0) return 0;
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < jobIds.length; i += inClauseChunkSize) {
    const chunk = jobIds.slice(i, i + inClauseChunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    stmts.push(
      db
        .prepare(
          `UPDATE jobs SET
            last_seen_at = ?,
            missed_runs = 0,
            status = 'active',
            archived_at = NULL
           WHERE id IN (${placeholders})
             AND (missed_runs > 0 OR status != 'active')`
        )
        .bind(seenAt, ...chunk)
    );
  }
  const results = await db.batch(stmts);
  recordD1BatchMeta(metrics, results);
  return stmts.length;
}

async function touchDetailMetadata(
  db: D1Database,
  jobId: number,
  extractionMeta: Record<string, unknown>,
  metrics?: D1MetricsAccumulator
): Promise<void> {
  const res = await db
    .prepare(`UPDATE jobs SET extraction_meta_json = ? WHERE id = ?`)
    .bind(JSON.stringify(extractionMeta), jobId)
    .run();
  recordD1Meta(metrics, res.meta);
}

interface ExistingLocationRow {
  id: number;
  canonical_key: string;
  city: string | null;
  state: string | null;
  metro_area: string | null;
}

/**
 * Read-first canonical location resolver: avoids unconditional ON CONFLICT DO UPDATE
 * writes (table + secondary indexes) for cities that already exist unchanged.
 */
async function ensureCanonicalLocations(
  db: D1Database,
  locations: NormalizedLocation[],
  inClauseChunkSize: number,
  cache?: Map<string, number>,
  metrics?: D1MetricsAccumulator
): Promise<Map<string, number>> {
  const idMap = new Map<string, number>();
  if (locations.length === 0) return idMap;

  const missingByKey = new Map<string, NormalizedLocation>();
  for (const loc of locations) {
    const cached = cache?.get(loc.canonicalKey);
    if (cached !== undefined) {
      idMap.set(loc.canonicalKey, cached);
    } else if (!missingByKey.has(loc.canonicalKey)) {
      missingByKey.set(loc.canonicalKey, loc);
    }
  }
  if (missingByKey.size === 0) return idMap;

  const chunkSize = inClauseChunkSize;
  const missingKeys = [...missingByKey.keys()];
  const selectStmts: D1PreparedStatement[] = [];
  for (let i = 0; i < missingKeys.length; i += chunkSize) {
    const chunk = missingKeys.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    selectStmts.push(
      db
        .prepare(
          `SELECT id, canonical_key, city, state, metro_area
           FROM locations WHERE canonical_key IN (${placeholders})`
        )
        .bind(...chunk)
    );
  }

  const existingByKey = new Map<string, ExistingLocationRow>();
  const selectResults = await db.batch<ExistingLocationRow>(selectStmts);
  recordD1BatchMeta(metrics, selectResults);
  for (const res of selectResults) {
    for (const row of res.results) {
      existingByKey.set(row.canonical_key, row);
      idMap.set(row.canonical_key, row.id);
      cache?.set(row.canonical_key, row.id);
    }
  }

  const toInsert: NormalizedLocation[] = [];
  const toEnrich: Array<{ id: number; loc: NormalizedLocation }> = [];
  for (const [key, loc] of missingByKey) {
    const existing = existingByKey.get(key);
    if (!existing) {
      toInsert.push(loc);
    } else if (
      (existing.city === null && loc.city !== null) ||
      (existing.state === null && loc.state !== null) ||
      (existing.metro_area === null && loc.metroArea !== null)
    ) {
      toEnrich.push({ id: existing.id, loc });
    }
  }

  const writeStmts: D1PreparedStatement[] = [];
  for (const loc of toInsert) {
    writeStmts.push(
      db
        .prepare(
          `INSERT INTO locations (canonical_key, city, state, country, metro_area, display_name, is_us, is_remote)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(canonical_key) DO NOTHING`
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
  }
  for (const { id, loc } of toEnrich) {
    writeStmts.push(
      db
        .prepare(
          `UPDATE locations SET
             city = COALESCE(city, ?),
             state = COALESCE(state, ?),
             metro_area = COALESCE(metro_area, ?)
           WHERE id = ?`
        )
        .bind(loc.city, loc.state, loc.metroArea, id)
    );
  }
  if (writeStmts.length > 0) {
    for (let i = 0; i < writeStmts.length; i += chunkSize) {
      const writeRes = await db.batch(writeStmts.slice(i, i + chunkSize));
      recordD1BatchMeta(metrics, writeRes);
    }
  }

  if (toInsert.length > 0) {
    const insertKeys = toInsert.map((l) => l.canonicalKey);
    const refetchStmts: D1PreparedStatement[] = [];
    for (let i = 0; i < insertKeys.length; i += chunkSize) {
      const chunk = insertKeys.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "?").join(", ");
      refetchStmts.push(
        db
          .prepare(
            `SELECT id, canonical_key FROM locations WHERE canonical_key IN (${placeholders})`
          )
          .bind(...chunk)
      );
    }
    const fetched = await db.batch<{ id: number; canonical_key: string }>(refetchStmts);
    recordD1BatchMeta(metrics, fetched);
    for (const res of fetched) {
      for (const row of res.results) {
        idMap.set(row.canonical_key, row.id);
        cache?.set(row.canonical_key, row.id);
      }
    }
  }

  return idMap;
}

async function recordCompanyLocations(
  db: D1Database,
  companySlug: string,
  locationIds: number[],
  seenAt: string,
  inClauseChunkSize: number,
  metrics?: D1MetricsAccumulator
): Promise<number> {
  const uniqueIds = [...new Set(locationIds)];
  if (uniqueIds.length === 0) return 0;

  const chunkSize = inClauseChunkSize;
  const selectStmts: D1PreparedStatement[] = [];
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    selectStmts.push(
      db
        .prepare(
          `SELECT location_id, source FROM company_locations
           WHERE company_slug = ? AND location_id IN (${placeholders})`
        )
        .bind(companySlug, ...chunk)
    );
  }

  const existing = new Map<number, string>();
  const selectResults = await db.batch<{ location_id: number; source: string }>(selectStmts);
  recordD1BatchMeta(metrics, selectResults);
  for (const res of selectResults) {
    for (const row of res.results) {
      existing.set(row.location_id, row.source);
    }
  }

  const writeStmts: D1PreparedStatement[] = [];
  for (const locId of uniqueIds) {
    const source = existing.get(locId);
    if (source === undefined) {
      writeStmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO company_locations (company_slug, location_id, source, first_seen_at, last_seen_at)
             VALUES (?, ?, 'scraped', ?, ?)`
          )
          .bind(companySlug, locId, seenAt, seenAt)
      );
    } else if (source === "seed") {
      writeStmts.push(
        db
          .prepare(
            `UPDATE company_locations SET source = 'both', last_seen_at = ?
             WHERE company_slug = ? AND location_id = ? AND source = 'seed'`
          )
          .bind(seenAt, companySlug, locId)
      );
    }
  }

  if (writeStmts.length > 0) {
    for (let i = 0; i < writeStmts.length; i += chunkSize) {
      const writeRes = await db.batch(writeStmts.slice(i, i + chunkSize));
      recordD1BatchMeta(metrics, writeRes);
    }
  }
  return writeStmts.length;
}

function buildJoinDiffStatements(
  db: D1Database,
  jobId: number,
  job: ExtractedJob,
  locationEntries: Array<{ locId: number; raw: string }>,
  existing?: {
    locations: Map<number, string>;
    terms: Set<string>;
    degrees: Set<string>;
    majors: Set<string>;
  }
): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [];

  const nextLocations = new Map<number, string>();
  for (const entry of locationEntries) {
    if (!nextLocations.has(entry.locId)) nextLocations.set(entry.locId, entry.raw);
  }
  if (existing) {
    for (const locId of existing.locations.keys()) {
      if (!nextLocations.has(locId)) {
        stmts.push(
          db
            .prepare(`DELETE FROM job_locations WHERE job_id = ? AND location_id = ?`)
            .bind(jobId, locId)
        );
      }
    }
    for (const [locId, raw] of nextLocations) {
      const prevRaw = existing.locations.get(locId);
      if (prevRaw === undefined) {
        stmts.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO job_locations (job_id, location_id, location_raw) VALUES (?, ?, ?)`
            )
            .bind(jobId, locId, raw)
        );
      } else if (prevRaw !== raw) {
        stmts.push(
          db
            .prepare(
              `UPDATE job_locations SET location_raw = ? WHERE job_id = ? AND location_id = ?`
            )
            .bind(raw, jobId, locId)
        );
      }
    }
  } else {
    for (const [locId, raw] of nextLocations) {
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO job_locations (job_id, location_id, location_raw) VALUES (?, ?, ?)`
          )
          .bind(jobId, locId, raw)
      );
    }
  }

  const nextTerms = new Map<string, { term: string; year: number }>();
  for (const t of job.terms) {
    nextTerms.set(`${t.term}\0${t.year}`, t);
  }
  if (existing) {
    for (const key of existing.terms) {
      if (!nextTerms.has(key)) {
        const [term = "", yearStr = "0"] = key.split("\0");
        stmts.push(
          db
            .prepare(`DELETE FROM job_terms WHERE job_id = ? AND term = ? AND year = ?`)
            .bind(jobId, term, Number.parseInt(yearStr, 10))
        );
      }
    }
    for (const [key, t] of nextTerms) {
      if (!existing.terms.has(key)) {
        stmts.push(
          db
            .prepare(`INSERT OR IGNORE INTO job_terms (job_id, term, year) VALUES (?, ?, ?)`)
            .bind(jobId, t.term, t.year)
        );
      }
    }
  } else {
    for (const t of nextTerms.values()) {
      stmts.push(
        db
          .prepare(`INSERT OR IGNORE INTO job_terms (job_id, term, year) VALUES (?, ?, ?)`)
          .bind(jobId, t.term, t.year)
      );
    }
  }

  const nextDegrees = new Set<string>(job.degreeLevels);
  if (existing) {
    for (const d of existing.degrees) {
      if (!nextDegrees.has(d)) {
        stmts.push(
          db
            .prepare(`DELETE FROM job_degree_levels WHERE job_id = ? AND degree_level = ?`)
            .bind(jobId, d)
        );
      }
    }
    for (const d of nextDegrees) {
      if (!existing.degrees.has(d)) {
        stmts.push(
          db
            .prepare(`INSERT OR IGNORE INTO job_degree_levels (job_id, degree_level) VALUES (?, ?)`)
            .bind(jobId, d)
        );
      }
    }
  } else {
    for (const d of nextDegrees) {
      stmts.push(
        db
          .prepare(`INSERT OR IGNORE INTO job_degree_levels (job_id, degree_level) VALUES (?, ?)`)
          .bind(jobId, d)
      );
    }
  }

  const nextMajors = new Set<string>(job.majors);
  if (existing) {
    for (const m of existing.majors) {
      if (!nextMajors.has(m)) {
        stmts.push(
          db.prepare(`DELETE FROM job_majors WHERE job_id = ? AND major = ?`).bind(jobId, m)
        );
      }
    }
    for (const m of nextMajors) {
      if (!existing.majors.has(m)) {
        stmts.push(
          db
            .prepare(`INSERT OR IGNORE INTO job_majors (job_id, major) VALUES (?, ?)`)
            .bind(jobId, m)
        );
      }
    }
  } else {
    for (const m of nextMajors) {
      stmts.push(
        db.prepare(`INSERT OR IGNORE INTO job_majors (job_id, major) VALUES (?, ?)`).bind(jobId, m)
      );
    }
  }

  return stmts;
}

async function upsertExtractedJob(
  db: D1Database,
  companySlug: string,
  companyName: string,
  job: ExtractedJob,
  r2Key: string | null,
  seenAt: string,
  inClauseChunkSize: number,
  options?: {
    existingId?: number | undefined;
    locationIdCache?: Map<string, number> | undefined;
    metrics?: D1MetricsAccumulator | undefined;
  }
): Promise<UpsertJobResult> {
  const metrics = options?.metrics;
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
    recordD1Meta(metrics, res.meta);
    jobId = res.meta.last_row_id;
  } else {
    jobId = existingId;
    const res = await db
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
    recordD1Meta(metrics, res.meta);
  }

  const locationIdMap = await ensureCanonicalLocations(
    db,
    job.locations,
    inClauseChunkSize,
    options?.locationIdCache,
    metrics
  );
  const locationEntries: Array<{ locId: number; raw: string }> = [];
  const locationIds: number[] = [];
  for (const loc of job.locations) {
    const locId = locationIdMap.get(loc.canonicalKey);
    if (locId !== undefined) {
      locationEntries.push({ locId, raw: loc.raw });
      locationIds.push(locId);
    }
  }

  let existingJoins:
    | {
        locations: Map<number, string>;
        terms: Set<string>;
        degrees: Set<string>;
        majors: Set<string>;
      }
    | undefined;
  if (!isNew) {
    const [locsRes, termsRes, degRes, majRes] = await db.batch<Record<string, unknown>>([
      db
        .prepare(`SELECT location_id, location_raw FROM job_locations WHERE job_id = ?`)
        .bind(jobId),
      db.prepare(`SELECT term, year FROM job_terms WHERE job_id = ?`).bind(jobId),
      db.prepare(`SELECT degree_level FROM job_degree_levels WHERE job_id = ?`).bind(jobId),
      db.prepare(`SELECT major FROM job_majors WHERE job_id = ?`).bind(jobId),
    ]);
    recordD1BatchMeta(metrics, [locsRes, termsRes, degRes, majRes]);

    const locations = new Map<number, string>();
    for (const r of locsRes?.results ?? []) {
      const id = r["location_id"];
      const raw = r["location_raw"];
      if (typeof id === "number" && typeof raw === "string") locations.set(id, raw);
    }
    const terms = new Set<string>();
    for (const r of termsRes?.results ?? []) {
      const term = r["term"];
      const year = r["year"];
      if (typeof term === "string" && typeof year === "number") terms.add(`${term}\0${year}`);
    }
    const degrees = new Set<string>();
    for (const r of degRes?.results ?? []) {
      const d = r["degree_level"];
      if (typeof d === "string") degrees.add(d);
    }
    const majors = new Set<string>();
    for (const r of majRes?.results ?? []) {
      const m = r["major"];
      if (typeof m === "string") majors.add(m);
    }
    existingJoins = { locations, terms, degrees, majors };
  }

  const joinStmts = buildJoinDiffStatements(db, jobId, job, locationEntries, existingJoins);
  if (joinStmts.length > 0) {
    const chunkSize = inClauseChunkSize;
    for (let i = 0; i < joinStmts.length; i += chunkSize) {
      const joinRes = await db.batch(joinStmts.slice(i, i + chunkSize));
      recordD1BatchMeta(metrics, joinRes);
    }
  }
  return { jobId, isNew, locationIds };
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
  existingJobs?: ExistingJobState[],
  metrics?: D1MetricsAccumulator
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
          .bind(nextMissed, nowIso, row.id)
      );
    } else {
      updateStmts.push(
        db.prepare(`UPDATE jobs SET missed_runs = ? WHERE id = ?`).bind(nextMissed, row.id)
      );
    }
  }

  for (let i = 0; i < updateStmts.length; i += 100) {
    const res = await db.batch(updateStmts.slice(i, i + 100));
    recordD1BatchMeta(metrics, res);
  }

  return { archivedCount, r2KeysToDelete };
}

async function markJobDetailFetchFailure(
  db: D1Database,
  jobId: number,
  seenAt: string,
  extractionMeta: Record<string, unknown>,
  metrics?: D1MetricsAccumulator
): Promise<void> {
  const res = await db
    .prepare(
      `UPDATE jobs SET last_seen_at = ?, missed_runs = 0, extraction_meta_json = ? WHERE id = ?`
    )
    .bind(seenAt, JSON.stringify(extractionMeta), jobId)
    .run();
  recordD1Meta(metrics, res.meta);
}

async function applyJobEnrichmentPatch(
  db: D1Database,
  jobId: number,
  patch: EnrichmentDbPatch,
  metrics?: D1MetricsAccumulator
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

  const res = await db
    .prepare(`UPDATE jobs SET ${updates.join(", ")} WHERE id = ?`)
    .bind(...params)
    .run();
  recordD1Meta(metrics, res.meta);
}

export function createJobWriteRepo(
  db: D1Database,
  config: JobWriteConfig,
  metrics?: D1MetricsAccumulator
): JobWriteRepo {
  return {
    upsertExtracted: (input) =>
      upsertExtractedJob(
        db,
        input.companySlug,
        input.companyName,
        input.job,
        input.r2Key,
        input.seenAt,
        config.inClauseChunkSize,
        {
          existingId: input.existingId,
          locationIdCache: input.locationIdCache,
          metrics,
        }
      ),
    touchUnchanged: (ids, seenAt) =>
      touchUnchangedJobs(db, ids, seenAt, config.inClauseChunkSize, metrics),
    touchDetailMetadata: (id, extractionMeta) =>
      touchDetailMetadata(db, id, extractionMeta, metrics),
    markDetailFetchFailure: (id, seenAt, extractionMeta) =>
      markJobDetailFetchFailure(db, id, seenAt, extractionMeta, metrics),
    recordCompanyLocations: (slug, locationIds, seenAt) =>
      recordCompanyLocations(db, slug, locationIds, seenAt, config.inClauseChunkSize, metrics),
    refreshCompanyRollups: (slug, nowIso) =>
      refreshCompanyRollups(db, slug, nowIso, config, metrics),
    applyMissedRuns: (slug, seenExternalIds, threshold, nowIso, existingJobs) =>
      applyMissedRunsAndArchive(
        db,
        slug,
        seenExternalIds,
        threshold,
        nowIso,
        existingJobs,
        metrics
      ),
    applyEnrichmentPatch: (jobId, patch) => applyJobEnrichmentPatch(db, jobId, patch, metrics),
  };
}
