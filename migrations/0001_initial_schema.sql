-- 0001_initial_schema.sql
-- D1 (SQLite) schema for Ohio Aerospace Internship Search Engine

CREATE TABLE IF NOT EXISTS companies (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  website_url TEXT NOT NULL,
  careers_url TEXT NOT NULL,
  ohio_locations_json TEXT NOT NULL DEFAULT '[]',
  sectors_json TEXT NOT NULL DEFAULT '[]',
  adapter_type TEXT NOT NULL,
  description TEXT,
  last_scraped_at TEXT,
  last_status TEXT,
  last_job_count INTEGER,
  last_error TEXT,
  updated_at TEXT NOT NULL
);

-- Canonical location registry for consistent facets and fast state/city/metro queries
CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  canonical_key TEXT NOT NULL UNIQUE,
  city TEXT,
  state TEXT,
  country TEXT NOT NULL DEFAULT 'US',
  metro_area TEXT,
  display_name TEXT NOT NULL,
  is_us INTEGER NOT NULL DEFAULT 1,
  is_remote INTEGER NOT NULL DEFAULT 0,
  lat REAL,
  lng REAL
);

CREATE INDEX IF NOT EXISTS idx_locations_state ON locations(state);
CREATE INDEX IF NOT EXISTS idx_locations_metro ON locations(metro_area);
CREATE INDEX IF NOT EXISTS idx_locations_country ON locations(country);

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_slug TEXT NOT NULL REFERENCES companies(slug),
  company_name TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  department TEXT,
  source_url TEXT NOT NULL,
  apply_url TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  role_type TEXT NOT NULL DEFAULT 'other',
  work_mode TEXT NOT NULL DEFAULT 'unspecified',
  pay_min REAL,
  pay_max REAL,
  pay_currency TEXT,
  pay_period TEXT,
  us_citizenship_required INTEGER,
  export_control TEXT NOT NULL DEFAULT 'unspecified',
  clearance_level TEXT NOT NULL DEFAULT 'unspecified',
  grad_year_min INTEGER,
  grad_year_max INTEGER,
  class_years_json TEXT NOT NULL DEFAULT '[]',
  skills_json TEXT NOT NULL DEFAULT '[]',
  description_text TEXT NOT NULL DEFAULT '',
  qualifications_text TEXT NOT NULL DEFAULT '',
  summary_snippet TEXT NOT NULL DEFAULT '',
  locations_text TEXT NOT NULL DEFAULT '',
  majors_text TEXT NOT NULL DEFAULT '',
  terms_text TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL,
  r2_key TEXT,
  posted_at TEXT,
  expires_at TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  archived_at TEXT,
  missed_runs INTEGER NOT NULL DEFAULT 0,
  extraction_meta_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE (company_slug, external_id)
);

CREATE INDEX IF NOT EXISTS idx_jobs_status_posted ON jobs(status, posted_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_company_status ON jobs(company_slug, status);
CREATE INDEX IF NOT EXISTS idx_jobs_role_type ON jobs(role_type, status);
CREATE INDEX IF NOT EXISTS idx_jobs_work_mode ON jobs(work_mode);
CREATE INDEX IF NOT EXISTS idx_jobs_clearance ON jobs(clearance_level);
CREATE INDEX IF NOT EXISTS idx_jobs_pay_max ON jobs(pay_max);

-- Join table linking jobs to canonical locations while preserving raw ATS text
CREATE TABLE IF NOT EXISTS job_locations (
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  location_id INTEGER NOT NULL REFERENCES locations(id),
  location_raw TEXT NOT NULL,
  PRIMARY KEY (job_id, location_id)
);

CREATE INDEX IF NOT EXISTS idx_job_locations_location ON job_locations(location_id, job_id);

CREATE TABLE IF NOT EXISTS job_terms (
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  term TEXT NOT NULL,
  year INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (job_id, term, year)
);

CREATE INDEX IF NOT EXISTS idx_job_terms_term ON job_terms(term, year, job_id);

CREATE TABLE IF NOT EXISTS job_degree_levels (
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  degree_level TEXT NOT NULL,
  PRIMARY KEY (job_id, degree_level)
);

CREATE INDEX IF NOT EXISTS idx_job_degrees_level ON job_degree_levels(degree_level, job_id);

CREATE TABLE IF NOT EXISTS job_majors (
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  major TEXT NOT NULL,
  PRIMARY KEY (job_id, major)
);

CREATE INDEX IF NOT EXISTS idx_job_majors_major ON job_majors(major, job_id);

CREATE TABLE IF NOT EXISTS scrape_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_slug TEXT NOT NULL REFERENCES companies(slug),
  trigger TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('running', 'complete', 'failed', 'skipped_sanity')),
  seen_count INTEGER NOT NULL DEFAULT 0,
  us_count INTEGER NOT NULL DEFAULT 0,
  inserted_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  unchanged_count INTEGER NOT NULL DEFAULT 0,
  archived_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_scrape_runs_company ON scrape_runs(company_slug, started_at DESC);

-- Full-text search index backed by `jobs`
CREATE VIRTUAL TABLE IF NOT EXISTS jobs_fts USING fts5(
  title,
  company_name,
  locations_text,
  majors_text,
  terms_text,
  skills_json,
  description_text,
  qualifications_text,
  content='jobs',
  content_rowid='id',
  tokenize='porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS jobs_ai AFTER INSERT ON jobs BEGIN
  INSERT INTO jobs_fts(rowid, title, company_name, locations_text, majors_text, terms_text, skills_json, description_text, qualifications_text)
  VALUES (new.id, new.title, new.company_name, new.locations_text, new.majors_text, new.terms_text, new.skills_json, new.description_text, new.qualifications_text);
END;

CREATE TRIGGER IF NOT EXISTS jobs_ad AFTER DELETE ON jobs BEGIN
  INSERT INTO jobs_fts(jobs_fts, rowid, title, company_name, locations_text, majors_text, terms_text, skills_json, description_text, qualifications_text)
  VALUES ('delete', old.id, old.title, old.company_name, old.locations_text, old.majors_text, old.terms_text, old.skills_json, old.description_text, old.qualifications_text);
END;

CREATE TRIGGER IF NOT EXISTS jobs_au AFTER UPDATE ON jobs BEGIN
  INSERT INTO jobs_fts(jobs_fts, rowid, title, company_name, locations_text, majors_text, terms_text, skills_json, description_text, qualifications_text)
  VALUES ('delete', old.id, old.title, old.company_name, old.locations_text, old.majors_text, old.terms_text, old.skills_json, old.description_text, old.qualifications_text);
  INSERT INTO jobs_fts(rowid, title, company_name, locations_text, majors_text, terms_text, skills_json, description_text, qualifications_text)
  VALUES (new.id, new.title, new.company_name, new.locations_text, new.majors_text, new.terms_text, new.skills_json, new.description_text, new.qualifications_text);
END;
