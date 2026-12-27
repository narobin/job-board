import { ADAPTER_TYPES, SECTOR_TAGS } from "../../shared/enums.ts";
import { isOneOf, parseJsonUnknown } from "../../shared/json.ts";
import type {
  AdapterConfig,
  CompanyConfig,
  CompanyDirectoryRow,
  CompanyLocationRow,
  CompanySummary,
  SectorTag,
} from "../../shared/types/company.ts";
import type { CompanyRepo } from "../../shared/types/deps.ts";
import { recordD1Meta, type D1MetricsAccumulator } from "./metrics.ts";

function isAdapterConfig(value: unknown): value is AdapterConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const type = "type" in value ? value.type : undefined;
  return typeof type === "string" && isOneOf(ADAPTER_TYPES, type);
}

interface RawCompanyDbRow {
  slug: string;
  name: string;
  enabled: number;
  paused_reason: string | null;
  website_url: string;
  careers_url: string;
  description: string | null;
  fetch_mode: string;
  adapter_type: string;
  adapter_config_json: string;
  detail_mode: string;
  missed_runs_to_archive: number | null;
  max_detail_fetches: number | null;
  timeout_ms: number | null;
  last_scraped_at: string | null;
  last_status: string | null;
  last_job_count: number | null;
  last_error: string | null;
}

function rowToCompanyConfig(
  row: RawCompanyDbRow,
  sectors: SectorTag[],
  ohioLocations: string[]
): CompanyConfig | null {
  const parsedAdapter = parseJsonUnknown(row.adapter_config_json);
  if (!isAdapterConfig(parsedAdapter)) return null;
  const fetchMode: "http" | "browser" = row.fetch_mode === "browser" ? "browser" : "http";
  const detailMode: "full" | "teaser" = row.detail_mode === "teaser" ? "teaser" : "full";
  return {
    slug: row.slug,
    name: row.name,
    enabled: row.enabled === 1,
    pausedReason: row.paused_reason ?? undefined,
    websiteUrl: row.website_url,
    careersUrl: row.careers_url,
    ohioLocations,
    sectors,
    description: row.description ?? undefined,
    missedRunsToArchive: row.missed_runs_to_archive ?? undefined,
    maxDetailFetches: row.max_detail_fetches ?? undefined,
    timeoutMs: row.timeout_ms ?? undefined,
    fetchMode,
    detailMode,
    adapter: parsedAdapter,
  };
}

const COMPANY_DIRECTORY_SELECT = `
  SELECT
    c.slug, c.name, c.enabled, c.paused_reason, c.website_url, c.careers_url,
    c.adapter_type, c.detail_mode, c.description,
    c.last_scraped_at, c.last_status, c.last_job_count, c.last_error,
    COALESCE(cs.active_count, 0) AS active_count,
    COALESCE(cs.intern_count, 0) AS intern_count,
    COALESCE(cs.ohio_count, 0) AS ohio_count,
    COALESCE(cs.pending_details_count, 0) AS pending_details_count,
    COALESCE(cs.office_count, 0) AS office_count
  FROM companies c
  LEFT JOIN company_stats cs ON cs.company_slug = c.slug
`;

async function hydrateCompanyMeta(
  db: D1Database,
  slugs: string[],
  inClauseChunkSize: number
): Promise<{ sectorsBySlug: Map<string, SectorTag[]>; ohioLocsBySlug: Map<string, string[]> }> {
  const sectorsBySlug = new Map<string, SectorTag[]>();
  const ohioLocsBySlug = new Map<string, string[]>();
  if (slugs.length === 0) return { sectorsBySlug, ohioLocsBySlug };

  const chunkSize = inClauseChunkSize;
  const sectorStmts: D1PreparedStatement[] = [];
  const locStmts: D1PreparedStatement[] = [];
  for (let i = 0; i < slugs.length; i += chunkSize) {
    const chunk = slugs.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    sectorStmts.push(
      db
        .prepare(
          `SELECT company_slug, sector FROM company_sectors WHERE company_slug IN (${placeholders}) ORDER BY sector ASC`
        )
        .bind(...chunk)
    );
    locStmts.push(
      db
        .prepare(
          `SELECT cl.company_slug, l.display_name
           FROM company_locations cl
           JOIN locations l ON l.id = cl.location_id
           WHERE cl.company_slug IN (${placeholders}) AND l.state = 'OH'
           ORDER BY l.display_name ASC`
        )
        .bind(...chunk)
    );
  }

  const sectorResults = await db.batch<{ company_slug: string; sector: string }>(sectorStmts);
  for (const res of sectorResults) {
    for (const row of res.results) {
      if (!isOneOf(SECTOR_TAGS, row.sector)) continue;
      const list = sectorsBySlug.get(row.company_slug) ?? [];
      list.push(row.sector);
      sectorsBySlug.set(row.company_slug, list);
    }
  }

  const locResults = await db.batch<{ company_slug: string; display_name: string }>(locStmts);
  for (const res of locResults) {
    for (const row of res.results) {
      const list = ohioLocsBySlug.get(row.company_slug) ?? [];
      list.push(row.display_name);
      ohioLocsBySlug.set(row.company_slug, list);
    }
  }

  return { sectorsBySlug, ohioLocsBySlug };
}

async function getCompanyConfigFromDb(
  db: D1Database,
  slug: string,
  inClauseChunkSize: number
): Promise<CompanyConfig | null> {
  const row = await db
    .prepare(
      `SELECT slug, name, enabled, paused_reason, website_url, careers_url, description,
              fetch_mode, adapter_type, adapter_config_json, detail_mode,
              missed_runs_to_archive, max_detail_fetches, timeout_ms,
              last_scraped_at, last_status, last_job_count, last_error
       FROM companies WHERE slug = ?`
    )
    .bind(slug)
    .first<RawCompanyDbRow>();
  if (!row) return null;

  const { sectorsBySlug, ohioLocsBySlug } = await hydrateCompanyMeta(db, [slug], inClauseChunkSize);
  return rowToCompanyConfig(row, sectorsBySlug.get(slug) ?? [], ohioLocsBySlug.get(slug) ?? []);
}

async function listEnabledCompanyConfigsFromDb(
  db: D1Database,
  inClauseChunkSize: number
): Promise<CompanyConfig[]> {
  const res = await db
    .prepare(
      `SELECT slug, name, enabled, paused_reason, website_url, careers_url, description,
              fetch_mode, adapter_type, adapter_config_json, detail_mode,
              missed_runs_to_archive, max_detail_fetches, timeout_ms,
              last_scraped_at, last_status, last_job_count, last_error
       FROM companies WHERE enabled = 1 ORDER BY slug ASC`
    )
    .all<RawCompanyDbRow>();
  if (res.results.length === 0) return [];

  const { sectorsBySlug, ohioLocsBySlug } = await hydrateCompanyMeta(
    db,
    res.results.map((r) => r.slug),
    inClauseChunkSize
  );
  const out: CompanyConfig[] = [];
  for (const row of res.results) {
    const cfg = rowToCompanyConfig(
      row,
      sectorsBySlug.get(row.slug) ?? [],
      ohioLocsBySlug.get(row.slug) ?? []
    );
    if (cfg) out.push(cfg);
  }
  return out;
}

async function updateCompanyScrapeStatus(
  db: D1Database,
  slug: string,
  status: "complete" | "failed" | "skipped_sanity",
  jobCount: number | null,
  errorMessage: string | null,
  nowIso: string,
  metrics?: D1MetricsAccumulator
): Promise<void> {
  const res = await db
    .prepare(
      `UPDATE companies SET
        last_scraped_at = ?,
        last_status = ?,
        last_job_count = COALESCE(?, last_job_count),
        last_error = ?,
        updated_at = ?
      WHERE slug = ?`
    )
    .bind(nowIso, status, jobCount, errorMessage, nowIso, slug)
    .run();
  recordD1Meta(metrics, res.meta);
}

async function getCompanySummary(db: D1Database, slug: string): Promise<CompanySummary | null> {
  return db
    .prepare(`SELECT slug, name, enabled, careers_url FROM companies WHERE slug = ?`)
    .bind(slug)
    .first<CompanySummary>();
}

async function listCompaniesDirectory(
  db: D1Database,
  inClauseChunkSize: number,
  query?: { q?: string | undefined; sector?: string | undefined }
): Promise<CompanyDirectoryRow[]> {
  const where: string[] = [];
  const params: unknown[] = [];

  if (query?.q?.trim()) {
    const like = `%${query.q.trim()}%`;
    where.push(
      `(c.name LIKE ? OR c.description LIKE ? OR EXISTS (
        SELECT 1 FROM company_locations cl
        JOIN locations l ON l.id = cl.location_id
        WHERE cl.company_slug = c.slug AND l.display_name LIKE ?
      ))`
    );
    params.push(like, like, like);
  }
  if (query?.sector?.trim()) {
    where.push(
      `EXISTS (
        SELECT 1 FROM company_sectors cs
        WHERE cs.company_slug = c.slug AND cs.sector = ?
      )`
    );
    params.push(query.sector.trim());
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

  const sql = `
    ${COMPANY_DIRECTORY_SELECT}
    ${whereSql}
    ORDER BY c.enabled DESC, ohio_count DESC, intern_count DESC, c.name ASC
  `;

  const result = await db
    .prepare(sql)
    .bind(...params)
    .all<Omit<CompanyDirectoryRow, "sectors" | "ohio_locations">>();

  const { sectorsBySlug, ohioLocsBySlug } = await hydrateCompanyMeta(
    db,
    result.results.map((r) => r.slug),
    inClauseChunkSize
  );
  return result.results.map((row) =>
    Object.assign(row, {
      detail_mode: row.detail_mode === "teaser" ? ("teaser" as const) : ("full" as const),
      sectors: sectorsBySlug.get(row.slug) ?? [],
      ohio_locations: ohioLocsBySlug.get(row.slug) ?? [],
    })
  );
}

async function getCompanyDirectoryRow(
  db: D1Database,
  slug: string,
  inClauseChunkSize: number
): Promise<CompanyDirectoryRow | null> {
  const row = await db
    .prepare(
      `${COMPANY_DIRECTORY_SELECT}
       WHERE c.slug = ?`
    )
    .bind(slug)
    .first<Omit<CompanyDirectoryRow, "sectors" | "ohio_locations">>();
  if (!row) return null;

  const { sectorsBySlug, ohioLocsBySlug } = await hydrateCompanyMeta(db, [slug], inClauseChunkSize);
  return {
    ...row,
    detail_mode: row.detail_mode === "teaser" ? "teaser" : "full",
    sectors: sectorsBySlug.get(slug) ?? [],
    ohio_locations: ohioLocsBySlug.get(slug) ?? [],
  };
}

async function listCompanyLocations(db: D1Database, slug: string): Promise<CompanyLocationRow[]> {
  const res = await db
    .prepare(
      `SELECT l.id AS location_id, l.canonical_key, l.city, l.state, l.country,
              l.metro_area, l.display_name, l.is_us, l.is_remote,
              cl.source, cl.first_seen_at, cl.last_seen_at
       FROM company_locations cl
       JOIN locations l ON l.id = cl.location_id
       WHERE cl.company_slug = ?
       ORDER BY CASE WHEN l.state = 'OH' THEN 0 ELSE 1 END, l.state ASC, l.display_name ASC`
    )
    .bind(slug)
    .all<CompanyLocationRow>();
  return res.results;
}

async function listAllCompanySectors(db: D1Database): Promise<string[]> {
  const res = await db
    .prepare(`SELECT DISTINCT sector FROM company_sectors ORDER BY sector ASC`)
    .all<{ sector: string }>();
  return res.results.map((r) => r.sector);
}

export function createCompanyRepo(
  db: D1Database,
  inClauseChunkSize: number,
  metrics?: D1MetricsAccumulator
): CompanyRepo {
  return {
    getConfig: (slug) => getCompanyConfigFromDb(db, slug, inClauseChunkSize),
    listEnabledConfigs: () => listEnabledCompanyConfigsFromDb(db, inClauseChunkSize),
    listDirectory: (query) => listCompaniesDirectory(db, inClauseChunkSize, query),
    getDirectoryRow: (slug) => getCompanyDirectoryRow(db, slug, inClauseChunkSize),
    getSummary: (slug) => getCompanySummary(db, slug),
    listAllSectors: () => listAllCompanySectors(db),
    listLocations: (slug) => listCompanyLocations(db, slug),
    updateScrapeStatus: (slug, status, jobCount, errorMessage, nowIso) =>
      updateCompanyScrapeStatus(db, slug, status, jobCount, errorMessage, nowIso, metrics),
  };
}
