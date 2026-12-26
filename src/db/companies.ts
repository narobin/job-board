import { APP_CONFIG } from "../config/app.config.ts";
import type { CompanyConfig } from "../config/companies/schema.ts";

export interface CompanyDirectoryRow {
  slug: string;
  name: string;
  enabled: number;
  website_url: string;
  careers_url: string;
  ohio_locations_json: string;
  sectors_json: string;
  adapter_type: string;
  description: string | null;
  last_scraped_at: string | null;
  last_status: string | null;
  last_job_count: number | null;
  last_error: string | null;
  active_count: number;
  intern_count: number;
  ohio_count: number;
  pending_details_count: number;
}

function buildCompanyUpsertStatement(
  db: D1Database,
  c: CompanyConfig,
  now: string
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO companies (
        slug, name, enabled, website_url, careers_url,
        ohio_locations_json, sectors_json, adapter_type, description, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET
        name = excluded.name,
        enabled = excluded.enabled,
        website_url = excluded.website_url,
        careers_url = excluded.careers_url,
        ohio_locations_json = excluded.ohio_locations_json,
        sectors_json = excluded.sectors_json,
        adapter_type = excluded.adapter_type,
        description = excluded.description,
        updated_at = excluded.updated_at`
    )
    .bind(
      c.slug,
      c.name,
      c.enabled ? 1 : 0,
      c.websiteUrl,
      c.careersUrl,
      JSON.stringify(c.ohioLocations),
      JSON.stringify(c.sectors),
      c.adapter.type,
      c.description ?? null,
      now
    );
}

/**
 * Upserts a single company into D1 without modifying any other company's
 * `enabled` flag. Use this during single-company scrapes (dev or queue).
 */
export async function upsertCompanyToDb(db: D1Database, company: CompanyConfig): Promise<void> {
  await buildCompanyUpsertStatement(db, company, new Date().toISOString()).run();
}

/**
 * Idempotently syncs the full TypeScript company catalog into D1.
 * Companies removed from config are disabled (preserving history).
 */
export async function syncCompaniesToDb(
  db: D1Database,
  companies: readonly CompanyConfig[]
): Promise<void> {
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = companies.map((c) =>
    buildCompanyUpsertStatement(db, c, now)
  );

  if (companies.length > 0) {
    const placeholders = companies.map(() => "?").join(", ");
    statements.push(
      db
        .prepare(
          `UPDATE companies SET enabled = 0, updated_at = ? WHERE slug NOT IN (${placeholders})`
        )
        .bind(now, ...companies.map((c) => c.slug))
    );
  }

  await db.batch(statements);
}

export async function updateCompanyScrapeStatus(
  db: D1Database,
  slug: string,
  status: string,
  jobCount: number | null,
  errorMessage: string | null
): Promise<void> {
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
    .bind(new Date().toISOString(), status, jobCount, errorMessage, new Date().toISOString(), slug)
    .run();
}

export async function listCompaniesDirectory(
  db: D1Database,
  query?: { q?: string | undefined; sector?: string | undefined }
): Promise<CompanyDirectoryRow[]> {
  const where: string[] = [];
  const params: unknown[] = [];

  if (query?.q?.trim()) {
    where.push("(c.name LIKE ? OR c.description LIKE ? OR c.ohio_locations_json LIKE ?)");
    const like = `%${query.q.trim()}%`;
    params.push(like, like, like);
  }
  if (query?.sector?.trim()) {
    where.push("c.sectors_json LIKE ?");
    params.push(`%"${query.sector.trim()}"%`);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

  const roleFilter = APP_CONFIG.ingest.defaultUiRoleFilter;
  const rolePlaceholders = roleFilter.map(() => "?").join(", ");

  const sql = `
    SELECT
      c.slug, c.name, c.enabled, c.website_url, c.careers_url,
      c.ohio_locations_json, c.sectors_json, c.adapter_type, c.description,
      c.last_scraped_at, c.last_status, c.last_job_count, c.last_error,
      COUNT(j.id) AS active_count,
      COALESCE(SUM(CASE WHEN j.role_type IN (${rolePlaceholders}) THEN 1 ELSE 0 END), 0) AS intern_count,
      COALESCE(SUM(CASE WHEN j.has_ohio = 1 THEN 1 ELSE 0 END), 0) AS ohio_count,
      COALESCE(SUM(CASE WHEN j.extraction_meta_json LIKE '%"detailPending":true%' THEN 1 ELSE 0 END), 0) AS pending_details_count
    FROM companies c
    LEFT JOIN jobs j ON j.company_slug = c.slug AND j.status = 'active'
    ${whereSql}
    GROUP BY c.slug
    ORDER BY c.enabled DESC, ohio_count DESC, intern_count DESC, c.name ASC
  `;

  const result = await db
    .prepare(sql)
    .bind(...roleFilter, ...params)
    .all<CompanyDirectoryRow>();
  return result.results;
}

export async function getCompanyDirectoryRow(
  db: D1Database,
  slug: string
): Promise<CompanyDirectoryRow | null> {
  const roleFilter = APP_CONFIG.ingest.defaultUiRoleFilter;
  const rolePlaceholders = roleFilter.map(() => "?").join(", ");

  return db
    .prepare(
      `SELECT
        c.slug, c.name, c.enabled, c.website_url, c.careers_url,
        c.ohio_locations_json, c.sectors_json, c.adapter_type, c.description,
        c.last_scraped_at, c.last_status, c.last_job_count, c.last_error,
        COUNT(j.id) AS active_count,
        COALESCE(SUM(CASE WHEN j.role_type IN (${rolePlaceholders}) THEN 1 ELSE 0 END), 0) AS intern_count,
        COALESCE(SUM(CASE WHEN j.has_ohio = 1 THEN 1 ELSE 0 END), 0) AS ohio_count,
        COALESCE(SUM(CASE WHEN j.extraction_meta_json LIKE '%"detailPending":true%' THEN 1 ELSE 0 END), 0) AS pending_details_count
      FROM companies c
      LEFT JOIN jobs j ON j.company_slug = c.slug AND j.status = 'active'
      WHERE c.slug = ?
      GROUP BY c.slug`
    )
    .bind(...roleFilter, slug)
    .first<CompanyDirectoryRow>();
}
