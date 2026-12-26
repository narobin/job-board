import { APP_CONFIG } from "../config/app.config.ts";
import type { AdapterConfig, CompanyConfig, SectorTag } from "../types/company.ts";
import { SECTOR_TAGS } from "../types/enums.ts";
import { isOneOf, parseJsonUnknown } from "../utils/json.ts";

const ADAPTER_TYPES = [
  "greenhouse",
  "ashby",
  "lever",
  "workday",
  "oracle_hcm",
  "phenom",
  "eightfold",
  "usajobs",
  "successfactors",
  "radancy",
  "icims",
  "json_ld_html",
] as const;

function isAdapterConfig(value: unknown): value is AdapterConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const type = "type" in value ? value.type : undefined;
  return typeof type === "string" && isOneOf(ADAPTER_TYPES, type);
}

export interface CompanyDirectoryRow {
  slug: string;
  name: string;
  enabled: number;
  paused_reason: string | null;
  website_url: string;
  careers_url: string;
  adapter_type: string;
  detail_mode: "full" | "teaser";
  description: string | null;
  last_scraped_at: string | null;
  last_status: string | null;
  last_job_count: number | null;
  last_error: string | null;
  active_count: number;
  intern_count: number;
  ohio_count: number;
  pending_details_count: number;
  office_count: number;
  sectors: string[];
  ohio_locations: string[];
}

export interface CompanyLocationRow {
  location_id: number;
  canonical_key: string;
  city: string | null;
  state: string | null;
  country: string;
  metro_area: string | null;
  display_name: string;
  is_us: number;
  is_remote: number;
  source: "seed" | "scraped" | "both";
  first_seen_at: string;
  last_seen_at: string;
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
    COUNT(j.id) AS active_count,
    COALESCE(SUM(CASE WHEN j.role_type IN ({ROLE_PLACEHOLDERS}) THEN 1 ELSE 0 END), 0) AS intern_count,
    COALESCE(SUM(CASE WHEN j.has_ohio = 1 THEN 1 ELSE 0 END), 0) AS ohio_count,
    COALESCE(SUM(CASE WHEN j.detail_pending = 1 THEN 1 ELSE 0 END), 0) AS pending_details_count,
    (SELECT COUNT(*) FROM company_locations cl WHERE cl.company_slug = c.slug) AS office_count
  FROM companies c
  LEFT JOIN jobs j ON j.company_slug = c.slug AND j.status = 'active'
`;

async function hydrateCompanyMeta(
  db: D1Database,
  slugs: string[]
): Promise<{ sectorsBySlug: Map<string, SectorTag[]>; ohioLocsBySlug: Map<string, string[]> }> {
  const sectorsBySlug = new Map<string, SectorTag[]>();
  const ohioLocsBySlug = new Map<string, string[]>();
  if (slugs.length === 0) return { sectorsBySlug, ohioLocsBySlug };

  const chunkSize = APP_CONFIG.db.inClauseChunkSize;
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

export async function getCompanyConfigFromDb(
  db: D1Database,
  slug: string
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

  const { sectorsBySlug, ohioLocsBySlug } = await hydrateCompanyMeta(db, [slug]);
  return rowToCompanyConfig(row, sectorsBySlug.get(slug) ?? [], ohioLocsBySlug.get(slug) ?? []);
}

export async function listEnabledCompanyConfigsFromDb(db: D1Database): Promise<CompanyConfig[]> {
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
    res.results.map((r) => r.slug)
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

export async function updateCompanyScrapeStatus(
  db: D1Database,
  slug: string,
  status: "complete" | "failed" | "skipped_sanity",
  jobCount: number | null,
  errorMessage: string | null
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE companies SET
        last_scraped_at = ?,
        last_status = ?,
        last_job_count = COALESCE(?, last_job_count),
        last_error = ?,
        updated_at = ?
      WHERE slug = ?`
    )
    .bind(now, status, jobCount, errorMessage, now, slug)
    .run();
}

export async function listCompaniesDirectory(
  db: D1Database,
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

  const roleFilter = APP_CONFIG.ingest.defaultUiRoleFilter;
  const rolePlaceholders = roleFilter.map(() => "?").join(", ");
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const selectSql = COMPANY_DIRECTORY_SELECT.replace("{ROLE_PLACEHOLDERS}", rolePlaceholders);

  const sql = `
    ${selectSql}
    ${whereSql}
    GROUP BY c.slug
    ORDER BY c.enabled DESC, ohio_count DESC, intern_count DESC, c.name ASC
  `;

  const result = await db
    .prepare(sql)
    .bind(...roleFilter, ...params)
    .all<Omit<CompanyDirectoryRow, "sectors" | "ohio_locations">>();

  const { sectorsBySlug, ohioLocsBySlug } = await hydrateCompanyMeta(
    db,
    result.results.map((r) => r.slug)
  );
  return result.results.map((row) =>
    Object.assign(row, {
      detail_mode: row.detail_mode === "teaser" ? ("teaser" as const) : ("full" as const),
      sectors: sectorsBySlug.get(row.slug) ?? [],
      ohio_locations: ohioLocsBySlug.get(row.slug) ?? [],
    })
  );
}

export async function getCompanyDirectoryRow(
  db: D1Database,
  slug: string
): Promise<CompanyDirectoryRow | null> {
  const roleFilter = APP_CONFIG.ingest.defaultUiRoleFilter;
  const rolePlaceholders = roleFilter.map(() => "?").join(", ");
  const selectSql = COMPANY_DIRECTORY_SELECT.replace("{ROLE_PLACEHOLDERS}", rolePlaceholders);

  const row = await db
    .prepare(
      `${selectSql}
       WHERE c.slug = ?
       GROUP BY c.slug`
    )
    .bind(...roleFilter, slug)
    .first<Omit<CompanyDirectoryRow, "sectors" | "ohio_locations">>();
  if (!row) return null;

  const { sectorsBySlug, ohioLocsBySlug } = await hydrateCompanyMeta(db, [slug]);
  return {
    ...row,
    detail_mode: row.detail_mode === "teaser" ? "teaser" : "full",
    sectors: sectorsBySlug.get(slug) ?? [],
    ohio_locations: ohioLocsBySlug.get(slug) ?? [],
  };
}

export async function listCompanyLocations(
  db: D1Database,
  slug: string
): Promise<CompanyLocationRow[]> {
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

export async function listAllCompanySectors(db: D1Database): Promise<string[]> {
  const res = await db
    .prepare(`SELECT DISTINCT sector FROM company_sectors ORDER BY sector ASC`)
    .all<{ sector: string }>();
  return res.results.map((r) => r.sector);
}
