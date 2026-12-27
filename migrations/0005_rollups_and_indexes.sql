-- 0005_rollups_and_indexes.sql
-- Adds per-company rollup tables (company_stats, company_facet_counts),
-- a single-row cache_meta version counter for edge caching, an Ohio partial
-- sort index backed by jobs.has_ohio, and prunes low-value secondary indexes.

CREATE TABLE IF NOT EXISTS company_stats (
  company_slug TEXT PRIMARY KEY REFERENCES companies(slug) ON DELETE CASCADE,
  active_count INTEGER NOT NULL DEFAULT 0,
  intern_count INTEGER NOT NULL DEFAULT 0,
  ohio_count INTEGER NOT NULL DEFAULT 0,
  pending_details_count INTEGER NOT NULL DEFAULT 0,
  office_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS company_facet_counts (
  company_slug TEXT NOT NULL REFERENCES companies(slug) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('all', 'student')),
  dimension TEXT NOT NULL CHECK (dimension IN ('state', 'ohio_metro', 'term', 'degree', 'major', 'role_type')),
  key TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (company_slug, scope, dimension, key)
);

CREATE INDEX IF NOT EXISTS idx_company_facet_counts_lookup
  ON company_facet_counts(scope, dimension, key, count);

CREATE TABLE IF NOT EXISTS cache_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data_version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO cache_meta (id, data_version, updated_at)
VALUES (1, 1, '1970-01-01T00:00:00.000Z');

CREATE INDEX IF NOT EXISTS idx_jobs_active_ohio_sort
  ON jobs(COALESCE(posted_at, first_seen_at) DESC, id DESC)
  WHERE status = 'active' AND has_ohio = 1;

DROP INDEX IF EXISTS idx_locations_country;
DROP INDEX IF EXISTS idx_jobs_work_mode;
DROP INDEX IF EXISTS idx_jobs_clearance;

-- Backfill company_stats
INSERT OR REPLACE INTO company_stats (
  company_slug, active_count, intern_count, ohio_count, pending_details_count, office_count, updated_at
)
SELECT
  c.slug,
  COUNT(j.id),
  COALESCE(SUM(CASE WHEN j.role_type IN ('internship', 'coop', 'fellowship') THEN 1 ELSE 0 END), 0),
  COALESCE(SUM(CASE WHEN j.has_ohio = 1 THEN 1 ELSE 0 END), 0),
  COALESCE(SUM(CASE WHEN j.detail_pending = 1 THEN 1 ELSE 0 END), 0),
  (SELECT COUNT(*) FROM company_locations cl WHERE cl.company_slug = c.slug),
  c.updated_at
FROM companies c
LEFT JOIN jobs j ON j.company_slug = c.slug AND j.status = 'active'
GROUP BY c.slug;

-- Backfill company_facet_counts (all + student scopes)
INSERT OR REPLACE INTO company_facet_counts (company_slug, scope, dimension, key, count)
SELECT j.company_slug, 'all', 'state', l.state, COUNT(DISTINCT jl.job_id)
FROM job_locations jl
JOIN locations l ON l.id = jl.location_id
JOIN jobs j ON j.id = jl.job_id
WHERE j.status = 'active' AND l.state IS NOT NULL
GROUP BY j.company_slug, l.state;

INSERT OR REPLACE INTO company_facet_counts (company_slug, scope, dimension, key, count)
SELECT j.company_slug, 'student', 'state', l.state, COUNT(DISTINCT jl.job_id)
FROM job_locations jl
JOIN locations l ON l.id = jl.location_id
JOIN jobs j ON j.id = jl.job_id
WHERE j.status = 'active'
  AND l.state IS NOT NULL
  AND j.role_type IN ('internship', 'coop', 'fellowship')
GROUP BY j.company_slug, l.state;

INSERT OR REPLACE INTO company_facet_counts (company_slug, scope, dimension, key, count)
SELECT j.company_slug, 'all', 'ohio_metro', l.metro_area, COUNT(DISTINCT jl.job_id)
FROM job_locations jl
JOIN locations l ON l.id = jl.location_id
JOIN jobs j ON j.id = jl.job_id
WHERE j.status = 'active' AND l.state = 'OH' AND l.metro_area IS NOT NULL
GROUP BY j.company_slug, l.metro_area;

INSERT OR REPLACE INTO company_facet_counts (company_slug, scope, dimension, key, count)
SELECT j.company_slug, 'student', 'ohio_metro', l.metro_area, COUNT(DISTINCT jl.job_id)
FROM job_locations jl
JOIN locations l ON l.id = jl.location_id
JOIN jobs j ON j.id = jl.job_id
WHERE j.status = 'active'
  AND l.state = 'OH'
  AND l.metro_area IS NOT NULL
  AND j.role_type IN ('internship', 'coop', 'fellowship')
GROUP BY j.company_slug, l.metro_area;

INSERT OR REPLACE INTO company_facet_counts (company_slug, scope, dimension, key, count)
SELECT j.company_slug, 'all', 'term', jt.term, COUNT(DISTINCT jt.job_id)
FROM job_terms jt
JOIN jobs j ON j.id = jt.job_id
WHERE j.status = 'active'
GROUP BY j.company_slug, jt.term;

INSERT OR REPLACE INTO company_facet_counts (company_slug, scope, dimension, key, count)
SELECT j.company_slug, 'student', 'term', jt.term, COUNT(DISTINCT jt.job_id)
FROM job_terms jt
JOIN jobs j ON j.id = jt.job_id
WHERE j.status = 'active' AND j.role_type IN ('internship', 'coop', 'fellowship')
GROUP BY j.company_slug, jt.term;

INSERT OR REPLACE INTO company_facet_counts (company_slug, scope, dimension, key, count)
SELECT j.company_slug, 'all', 'degree', jd.degree_level, COUNT(DISTINCT jd.job_id)
FROM job_degree_levels jd
JOIN jobs j ON j.id = jd.job_id
WHERE j.status = 'active'
GROUP BY j.company_slug, jd.degree_level;

INSERT OR REPLACE INTO company_facet_counts (company_slug, scope, dimension, key, count)
SELECT j.company_slug, 'student', 'degree', jd.degree_level, COUNT(DISTINCT jd.job_id)
FROM job_degree_levels jd
JOIN jobs j ON j.id = jd.job_id
WHERE j.status = 'active' AND j.role_type IN ('internship', 'coop', 'fellowship')
GROUP BY j.company_slug, jd.degree_level;

INSERT OR REPLACE INTO company_facet_counts (company_slug, scope, dimension, key, count)
SELECT j.company_slug, 'all', 'major', jm.major, COUNT(DISTINCT jm.job_id)
FROM job_majors jm
JOIN jobs j ON j.id = jm.job_id
WHERE j.status = 'active'
GROUP BY j.company_slug, jm.major;

INSERT OR REPLACE INTO company_facet_counts (company_slug, scope, dimension, key, count)
SELECT j.company_slug, 'student', 'major', jm.major, COUNT(DISTINCT jm.job_id)
FROM job_majors jm
JOIN jobs j ON j.id = jm.job_id
WHERE j.status = 'active' AND j.role_type IN ('internship', 'coop', 'fellowship')
GROUP BY j.company_slug, jm.major;

INSERT OR REPLACE INTO company_facet_counts (company_slug, scope, dimension, key, count)
SELECT j.company_slug, 'all', 'role_type', j.role_type, COUNT(*)
FROM jobs j
WHERE j.status = 'active'
GROUP BY j.company_slug, j.role_type;
