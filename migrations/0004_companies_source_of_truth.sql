-- 0004_companies_source_of_truth.sql
-- Promotes D1 `companies` to the complete runtime source of truth (adapter config,
-- pause reason, per-company budgets, detail_mode), normalizes sectors into
-- `company_sectors`, tracks every office location ever seen in `company_locations`,
-- adds atomic rename propagation to `jobs` (-> `jobs_fts`), and indexes `detail_pending`.
--
-- Note: apply with `foreign_keys = OFF` around the transaction when rebuilding `companies`
-- (handled by apply-local-migrations.mjs, test-migrations.mjs, and D1 migrations).

CREATE TABLE IF NOT EXISTS companies_new (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  paused_reason TEXT,
  website_url TEXT NOT NULL,
  careers_url TEXT NOT NULL,
  description TEXT,
  fetch_mode TEXT NOT NULL DEFAULT 'http' CHECK (fetch_mode IN ('http', 'browser')),
  adapter_type TEXT NOT NULL,
  adapter_config_json TEXT NOT NULL DEFAULT '{}',
  detail_mode TEXT NOT NULL DEFAULT 'full' CHECK (detail_mode IN ('full', 'teaser')),
  missed_runs_to_archive INTEGER,
  max_detail_fetches INTEGER,
  timeout_ms INTEGER,
  last_scraped_at TEXT,
  last_status TEXT CHECK (last_status IN ('complete', 'failed', 'skipped_sanity') OR last_status IS NULL),
  last_job_count INTEGER,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((enabled = 1 AND paused_reason IS NULL) OR (enabled = 0 AND paused_reason IS NOT NULL))
);

INSERT INTO companies_new (
  slug, name, enabled, paused_reason, website_url, careers_url, description,
  fetch_mode, adapter_type, adapter_config_json, detail_mode,
  missed_runs_to_archive, max_detail_fetches, timeout_ms,
  last_scraped_at, last_status, last_job_count, last_error, created_at, updated_at
)
SELECT
  slug,
  name,
  enabled,
  CASE WHEN enabled = 0 THEN 'Paused prior to migration 0004 (re-seed from data/companies.json)' ELSE NULL END,
  website_url,
  careers_url,
  description,
  'http',
  adapter_type,
  '{}',
  'full',
  NULL,
  NULL,
  NULL,
  last_scraped_at,
  CASE WHEN last_status IN ('complete', 'failed', 'skipped_sanity') THEN last_status ELSE NULL END,
  last_job_count,
  last_error,
  updated_at,
  updated_at
FROM companies;

CREATE TABLE IF NOT EXISTS company_sectors (
  company_slug TEXT NOT NULL REFERENCES companies(slug) ON DELETE CASCADE,
  sector TEXT NOT NULL,
  PRIMARY KEY (company_slug, sector)
);

CREATE INDEX IF NOT EXISTS idx_company_sectors_sector
  ON company_sectors(sector, company_slug);

INSERT OR IGNORE INTO company_sectors (company_slug, sector)
SELECT c.slug, CAST(j.value AS TEXT)
FROM companies c, json_each(c.sectors_json) j
WHERE typeof(j.value) = 'text';

DROP TABLE companies;
ALTER TABLE companies_new RENAME TO companies;

CREATE TABLE IF NOT EXISTS company_locations (
  company_slug TEXT NOT NULL REFERENCES companies(slug) ON DELETE CASCADE,
  location_id INTEGER NOT NULL REFERENCES locations(id),
  source TEXT NOT NULL DEFAULT 'scraped' CHECK (source IN ('seed', 'scraped', 'both')),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (company_slug, location_id)
);

CREATE INDEX IF NOT EXISTS idx_company_locations_location
  ON company_locations(location_id, company_slug);

INSERT OR IGNORE INTO company_locations (company_slug, location_id, source, first_seen_at, last_seen_at)
SELECT
  j.company_slug,
  jl.location_id,
  'scraped',
  MIN(j.first_seen_at),
  MAX(j.last_seen_at)
FROM jobs j
JOIN job_locations jl ON jl.job_id = j.id
GROUP BY j.company_slug, jl.location_id;

DROP TRIGGER IF EXISTS companies_rename_jobs;

CREATE TRIGGER companies_rename_jobs
AFTER UPDATE OF name ON companies
WHEN old.name != new.name
BEGIN
  UPDATE jobs SET company_name = new.name WHERE company_slug = new.slug;
END;

ALTER TABLE jobs ADD COLUMN detail_pending INTEGER NOT NULL DEFAULT 0 CHECK (detail_pending IN (0, 1));

UPDATE jobs
SET detail_pending = 1
WHERE extraction_meta_json LIKE '%"detailPending":true%';

CREATE INDEX IF NOT EXISTS idx_jobs_company_pending
  ON jobs(company_slug)
  WHERE status = 'active' AND detail_pending = 1;
