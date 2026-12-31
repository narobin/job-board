import type { AppConfig } from "../../shared/config.ts";
import { MAJOR_LABELS } from "../../shared/enums.ts";
import type {
  ArchiveMissedResult,
  EnrichmentDbPatch,
  JobWriteRepo,
  UpsertJobInput,
  UpsertJobResult,
} from "../../shared/types/deps.ts";
import type {
  ExistingJobState,
  ExtractedJob,
  NormalizedLocation,
} from "../../shared/types/domain.ts";
import { prepareBumpDataVersion } from "./cache-meta.ts";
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

function formatJobWriteFields(job: ExtractedJob) {
  return {
    locationsText: job.locations.map((l) => l.displayName).join(" • "),
    majorsText: job.majors.map((m) => MAJOR_LABELS[m]).join(", "),
    termsText: job.terms.map((t) => (t.year > 0 ? `${t.term} ${t.year}` : t.term)).join(", "),
    hasOhio: job.locations.some((l) => l.state === "OH") ? 1 : 0,
    detailPending: (job.provenance as Record<string, unknown>)["detailPending"] === true ? 1 : 0,
  };
}

function prepareUpsertOnConflictStmt(
  db: D1Database,
  companySlug: string,
  companyName: string,
  job: ExtractedJob,
  r2Key: string | null,
  seenAt: string
): D1PreparedStatement {
  const { locationsText, majorsText, termsText, hasOhio, detailPending } =
    formatJobWriteFields(job);
  return db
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
      )
      ON CONFLICT(company_slug, external_id) DO UPDATE SET
        company_name = excluded.company_name,
        title = excluded.title,
        department = excluded.department,
        source_url = excluded.source_url,
        apply_url = excluded.apply_url,
        status = 'active',
        role_type = excluded.role_type,
        work_mode = excluded.work_mode,
        pay_min = excluded.pay_min,
        pay_max = excluded.pay_max,
        pay_currency = excluded.pay_currency,
        pay_period = excluded.pay_period,
        us_citizenship_required = excluded.us_citizenship_required,
        export_control = excluded.export_control,
        clearance_level = excluded.clearance_level,
        grad_year_min = excluded.grad_year_min,
        grad_year_max = excluded.grad_year_max,
        class_years_json = excluded.class_years_json,
        skills_json = excluded.skills_json,
        description_text = excluded.description_text,
        qualifications_text = excluded.qualifications_text,
        summary_snippet = excluded.summary_snippet,
        locations_text = excluded.locations_text,
        majors_text = excluded.majors_text,
        terms_text = excluded.terms_text,
        has_ohio = excluded.has_ohio,
        detail_pending = excluded.detail_pending,
        content_hash = excluded.content_hash,
        r2_key = COALESCE(excluded.r2_key, jobs.r2_key),
        posted_at = COALESCE(excluded.posted_at, jobs.posted_at),
        expires_at = excluded.expires_at,
        last_seen_at = excluded.last_seen_at,
        archived_at = NULL,
        missed_runs = 0,
        extraction_meta_json = excluded.extraction_meta_json
      RETURNING id, external_id, (first_seen_at = ?) AS is_new`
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
      JSON.stringify(job.provenance),
      seenAt
    );
}

interface ExistingJoins {
  locations: Map<number, string>;
  terms: Set<string>;
  degrees: Set<string>;
  majors: Set<string>;
}

async function loadExistingJoinsMap(
  db: D1Database,
  jobIds: number[],
  inClauseChunkSize: number,
  metrics?: D1MetricsAccumulator
): Promise<Map<number, ExistingJoins>> {
  const map = new Map<number, ExistingJoins>();
  if (jobIds.length === 0) return map;

  const ensure = (id: number): ExistingJoins => {
    let entry = map.get(id);
    if (!entry) {
      entry = {
        locations: new Map<number, string>(),
        terms: new Set<string>(),
        degrees: new Set<string>(),
        majors: new Set<string>(),
      };
      map.set(id, entry);
    }
    return entry;
  };

  for (let i = 0; i < jobIds.length; i += inClauseChunkSize) {
    const chunk = jobIds.slice(i, i + inClauseChunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    const [locsRes, termsRes, degRes, majRes] = await db.batch<Record<string, unknown>>([
      db
        .prepare(
          `SELECT job_id, location_id, location_raw FROM job_locations WHERE job_id IN (${placeholders})`
        )
        .bind(...chunk),
      db
        .prepare(`SELECT job_id, term, year FROM job_terms WHERE job_id IN (${placeholders})`)
        .bind(...chunk),
      db
        .prepare(
          `SELECT job_id, degree_level FROM job_degree_levels WHERE job_id IN (${placeholders})`
        )
        .bind(...chunk),
      db
        .prepare(`SELECT job_id, major FROM job_majors WHERE job_id IN (${placeholders})`)
        .bind(...chunk),
    ]);
    recordD1BatchMeta(metrics, [locsRes, termsRes, degRes, majRes]);

    for (const r of locsRes?.results ?? []) {
      const jobId = r["job_id"];
      const locId = r["location_id"];
      const raw = r["location_raw"];
      if (typeof jobId === "number" && typeof locId === "number" && typeof raw === "string") {
        ensure(jobId).locations.set(locId, raw);
      }
    }
    for (const r of termsRes?.results ?? []) {
      const jobId = r["job_id"];
      const term = r["term"];
      const year = r["year"];
      if (typeof jobId === "number" && typeof term === "string" && typeof year === "number") {
        ensure(jobId).terms.add(`${term}\0${year}`);
      }
    }
    for (const r of degRes?.results ?? []) {
      const jobId = r["job_id"];
      const deg = r["degree_level"];
      if (typeof jobId === "number" && typeof deg === "string") {
        ensure(jobId).degrees.add(deg);
      }
    }
    for (const r of majRes?.results ?? []) {
      const jobId = r["job_id"];
      const maj = r["major"];
      if (typeof jobId === "number" && typeof maj === "string") {
        ensure(jobId).majors.add(maj);
      }
    }
  }

  return map;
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
  const { locationsText, majorsText, termsText, hasOhio, detailPending } =
    formatJobWriteFields(job);

  let jobId: number;
  let isNew = false;
  if (options?.existingId === undefined) {
    const row = await prepareUpsertOnConflictStmt(
      db,
      companySlug,
      companyName,
      job,
      r2Key,
      seenAt
    ).first<{ id: number; external_id: string; is_new: number }>();
    if (!row) {
      throw new Error(`Upsert returned no row for ${companySlug}:${job.externalId}`);
    }
    jobId = row.id;
    isNew = row.is_new === 1;
  } else {
    jobId = options.existingId;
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

  const existingJoins = !isNew
    ? (await loadExistingJoinsMap(db, [jobId], inClauseChunkSize, metrics)).get(jobId)
    : undefined;

  const joinStmts = buildJoinDiffStatements(db, jobId, job, locationEntries, existingJoins);
  if (joinStmts.length > 0) {
    for (let i = 0; i < joinStmts.length; i += inClauseChunkSize) {
      const joinRes = await db.batch(joinStmts.slice(i, i + inClauseChunkSize));
      recordD1BatchMeta(metrics, joinRes);
    }
  }
  return { jobId, isNew, locationIds };
}

async function upsertBatchJobs(
  db: D1Database,
  inputs: UpsertJobInput[],
  inClauseChunkSize: number,
  cache: Map<string, number>,
  metrics?: D1MetricsAccumulator
): Promise<UpsertJobResult[]> {
  if (inputs.length === 0) return [];

  const allLocations: NormalizedLocation[] = [];
  for (const item of inputs) {
    for (const loc of item.job.locations) {
      if (!cache.has(loc.canonicalKey)) {
        allLocations.push(loc);
      }
    }
  }
  if (allLocations.length > 0) {
    await ensureCanonicalLocations(db, allLocations, inClauseChunkSize, cache, metrics);
  }

  const upsertStmts = inputs.map((item) =>
    prepareUpsertOnConflictStmt(
      db,
      item.companySlug,
      item.companyName,
      item.job,
      item.r2Key,
      item.seenAt
    )
  );

  const upsertedByKey = new Map<string, { id: number; isNew: boolean }>();
  for (let i = 0; i < upsertStmts.length; i += inClauseChunkSize) {
    const chunk = upsertStmts.slice(i, i + inClauseChunkSize);
    const batchRes = await db.batch<{ id: number; external_id: string; is_new: number }>(chunk);
    recordD1BatchMeta(metrics, batchRes);
    for (let j = 0; j < batchRes.length; j++) {
      const row = batchRes[j]?.results[0];
      const input = inputs[i + j];
      if (row && input) {
        upsertedByKey.set(`${input.companySlug}\0${row.external_id}`, {
          id: row.id,
          isNew: row.is_new === 1,
        });
      }
    }
  }

  const reactivatedIds: number[] = [];
  for (const item of inputs) {
    const rec = upsertedByKey.get(`${item.companySlug}\0${item.job.externalId}`);
    if (rec && !rec.isNew) {
      reactivatedIds.push(rec.id);
    }
  }
  const existingJoinsById = await loadExistingJoinsMap(
    db,
    reactivatedIds,
    inClauseChunkSize,
    metrics
  );

  const joinStmts: D1PreparedStatement[] = [];
  const results: UpsertJobResult[] = [];
  for (const item of inputs) {
    const rec = upsertedByKey.get(`${item.companySlug}\0${item.job.externalId}`);
    if (!rec) {
      throw new Error(
        `Batch upsert returned no row for ${item.companySlug}:${item.job.externalId}`
      );
    }
    const locationEntries: Array<{ locId: number; raw: string }> = [];
    const locationIds: number[] = [];
    for (const loc of item.job.locations) {
      const locId = cache.get(loc.canonicalKey);
      if (locId !== undefined) {
        locationEntries.push({ locId, raw: loc.raw });
        locationIds.push(locId);
      }
    }
    const existingJoins = rec.isNew ? undefined : existingJoinsById.get(rec.id);
    joinStmts.push(
      ...buildJoinDiffStatements(db, rec.id, item.job, locationEntries, existingJoins)
    );
    results.push({ jobId: rec.id, isNew: rec.isNew, locationIds });
  }

  for (let i = 0; i < joinStmts.length; i += inClauseChunkSize) {
    const joinRes = await db.batch(joinStmts.slice(i, i + inClauseChunkSize));
    recordD1BatchMeta(metrics, joinRes);
  }

  return results;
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
  config: JobWriteConfig,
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
  if (patch.classYears !== undefined) {
    updates.push("class_years_json = ?");
    params.push(JSON.stringify(patch.classYears));
  }
  if (patch.majors !== undefined) {
    updates.push("majors_text = ?");
    params.push(patch.majors.map((m) => MAJOR_LABELS[m]).join(", "));
  }

  const hasDegreeUpdates = patch.degreeLevels !== undefined && patch.degreeLevels.length > 0;
  const hasMajorUpdates = patch.majors !== undefined && patch.majors.length > 0;
  const fieldsChanged = updates.length > 0 || hasDegreeUpdates || hasMajorUpdates;
  const rollupsAffected = patch.roleType !== undefined || hasDegreeUpdates || hasMajorUpdates;

  updates.push("extraction_meta_json = ?");
  params.push(JSON.stringify(patch.extractionMeta));
  params.push(jobId);

  const stmts: D1PreparedStatement[] = [
    db.prepare(`UPDATE jobs SET ${updates.join(", ")} WHERE id = ?`).bind(...params),
  ];
  if (hasDegreeUpdates && patch.degreeLevels) {
    for (const deg of patch.degreeLevels) {
      stmts.push(
        db
          .prepare(`INSERT OR IGNORE INTO job_degree_levels (job_id, degree_level) VALUES (?, ?)`)
          .bind(jobId, deg)
      );
    }
  }
  if (hasMajorUpdates && patch.majors) {
    for (const maj of patch.majors) {
      stmts.push(
        db
          .prepare(`INSERT OR IGNORE INTO job_majors (job_id, major) VALUES (?, ?)`)
          .bind(jobId, maj)
      );
    }
  }

  for (let i = 0; i < stmts.length; i += config.inClauseChunkSize) {
    const batchRes = await db.batch(stmts.slice(i, i + config.inClauseChunkSize));
    recordD1BatchMeta(metrics, batchRes);
  }

  if (rollupsAffected && patch.companySlug && patch.updatedAt) {
    await refreshCompanyRollups(db, patch.companySlug, patch.updatedAt, config, metrics);
  } else if (fieldsChanged && patch.updatedAt) {
    const bumpRes = await prepareBumpDataVersion(db, patch.updatedAt).run();
    recordD1Meta(metrics, bumpRes.meta);
  }
}

export function createJobWriteRepo(
  db: D1Database,
  config: JobWriteConfig,
  metrics?: D1MetricsAccumulator
): JobWriteRepo {
  return {
    warmLocations: async (locations, cache) => {
      await ensureCanonicalLocations(db, locations, config.inClauseChunkSize, cache, metrics);
    },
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
    upsertBatch: (inputs, cache) =>
      upsertBatchJobs(db, inputs, config.inClauseChunkSize, cache, metrics),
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
    applyEnrichmentPatch: (jobId, patch) =>
      applyJobEnrichmentPatch(db, jobId, patch, config, metrics),
  };
}
