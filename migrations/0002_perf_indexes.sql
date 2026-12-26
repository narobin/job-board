-- 0002_perf_indexes.sql
-- Scope FTS5 update trigger, add denormalized has_ohio flag, and add
-- partial/expression indexes matching hot read & sort paths.

ALTER TABLE jobs ADD COLUMN has_ohio INTEGER NOT NULL DEFAULT 0;

UPDATE jobs
SET has_ohio = 1
WHERE EXISTS (
  SELECT 1 FROM job_locations jl
  JOIN locations l ON l.id = jl.location_id
  WHERE jl.job_id = jobs.id AND l.state = 'OH'
);

DROP TRIGGER IF EXISTS jobs_au;

CREATE TRIGGER jobs_au AFTER UPDATE OF
  title,
  company_name,
  locations_text,
  majors_text,
  terms_text,
  skills_json,
  description_text,
  qualifications_text
ON jobs BEGIN
  INSERT INTO jobs_fts(jobs_fts, rowid, title, company_name, locations_text, majors_text, terms_text, skills_json, description_text, qualifications_text)
  VALUES ('delete', old.id, old.title, old.company_name, old.locations_text, old.majors_text, old.terms_text, old.skills_json, old.description_text, old.qualifications_text);
  INSERT INTO jobs_fts(rowid, title, company_name, locations_text, majors_text, terms_text, skills_json, description_text, qualifications_text)
  VALUES (new.id, new.title, new.company_name, new.locations_text, new.majors_text, new.terms_text, new.skills_json, new.description_text, new.qualifications_text);
END;

DROP INDEX IF EXISTS idx_jobs_status_posted;
DROP INDEX IF EXISTS idx_jobs_pay_max;

CREATE INDEX IF NOT EXISTS idx_jobs_active_sort
  ON jobs(COALESCE(posted_at, first_seen_at) DESC, id DESC)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_jobs_company_active_sort
  ON jobs(company_slug, COALESCE(posted_at, first_seen_at) DESC, id DESC)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_jobs_active_pay_sort
  ON jobs(COALESCE(pay_max, pay_min, -1) DESC, COALESCE(posted_at, first_seen_at) DESC)
  WHERE status = 'active' AND (pay_min IS NOT NULL OR pay_max IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_jobs_active_ohio
  ON jobs(company_slug, has_ohio)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_scrape_runs_started
  ON scrape_runs(started_at DESC, id DESC);
