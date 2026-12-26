-- 0003_scrape_observability.sql
-- Adds run-level observability metrics to scrape_runs.

ALTER TABLE scrape_runs ADD COLUMN pending_details_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scrape_runs ADD COLUMN truncated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scrape_runs ADD COLUMN truncation_reason TEXT;
ALTER TABLE scrape_runs ADD COLUMN filtered_non_us_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scrape_runs ADD COLUMN unknown_location_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scrape_runs ADD COLUMN detail_errors_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scrape_runs ADD COLUMN teaser_fallback_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scrape_runs ADD COLUMN refreshed_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scrape_runs ADD COLUMN duration_ms INTEGER;
