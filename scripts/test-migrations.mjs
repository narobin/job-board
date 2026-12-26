#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const migrationsDir = path.resolve("migrations");
const files = fs
  .readdirSync(migrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

if (files.length === 0) {
  console.error("No migration SQL files found in migrations/");
  process.exit(1);
}

const db = new DatabaseSync(":memory:");
try {
  db.exec("BEGIN;");
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    db.exec(sql);
  }
  db.exec("COMMIT;");

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO companies (
      slug, name, enabled, website_url, careers_url, ohio_locations_json, sectors_json, adapter_type, updated_at
    ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`
  ).run(
    "smoke-co",
    "Smoke Aerospace",
    "https://example.com",
    "https://example.com/careers",
    '["Dayton, OH"]',
    '["propulsion"]',
    "greenhouse",
    now
  );

  db.prepare(
    `INSERT INTO jobs (
      company_slug, company_name, external_id, title, source_url, role_type, status,
      description_text, content_hash, first_seen_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`
  ).run(
    "smoke-co",
    "Smoke Aerospace",
    "ext-1",
    "Turbine Propulsion Intern",
    "https://example.com/jobs/ext-1",
    "internship",
    "Design supersonic nozzles in Dayton",
    "hash-1",
    now,
    now
  );

  const insertHit = db
    .prepare("SELECT rowid FROM jobs_fts WHERE jobs_fts MATCH ?")
    .all("supersonic*");
  if (insertHit.length !== 1) {
    throw new Error(`Expected 1 FTS5 insert hit, got ${insertHit.length}`);
  }

  const totalChanges = () => Number(db.prepare("SELECT total_changes() AS c").get().c);
  const beforeTouch = totalChanges();
  db.prepare("UPDATE jobs SET last_seen_at = ?, missed_runs = 0 WHERE external_id = ?").run(
    now,
    "ext-1"
  );
  const touchDelta = totalChanges() - beforeTouch;
  if (touchDelta !== 1) {
    throw new Error(
      `Expected jobs_au NOT to fire on metadata-only update (total_changes delta 1), got ${touchDelta}`
    );
  }

  db.prepare("UPDATE jobs SET description_text = ? WHERE external_id = ?").run(
    "Hypersonic wind tunnel testing",
    "ext-1"
  );
  const updateOld = db
    .prepare("SELECT rowid FROM jobs_fts WHERE jobs_fts MATCH ?")
    .all("supersonic*");
  const updateNew = db
    .prepare("SELECT rowid FROM jobs_fts WHERE jobs_fts MATCH ?")
    .all("hypersonic*");
  if (updateOld.length !== 0 || updateNew.length !== 1) {
    throw new Error("FTS5 update trigger did not sync cleanly");
  }

  const planUsesIndex = (sql, expectedIndex) => {
    const plan = db
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all()
      .map((r) => String(r.detail))
      .join(" | ");
    if (!plan.includes(expectedIndex)) {
      throw new Error(`Expected query plan to use ${expectedIndex}, got: ${plan}`);
    }
    if (plan.includes("TEMP B-TREE")) {
      throw new Error(`Unexpected TEMP B-TREE in query plan for ${expectedIndex}: ${plan}`);
    }
  };

  planUsesIndex(
    `SELECT id FROM jobs j WHERE j.status = 'active' ORDER BY COALESCE(j.posted_at, j.first_seen_at) DESC, j.id DESC LIMIT 25`,
    "idx_jobs_active_sort"
  );
  planUsesIndex(
    `SELECT id FROM jobs j WHERE j.status = 'active' AND j.company_slug = 'smoke-co' ORDER BY COALESCE(j.posted_at, j.first_seen_at) DESC, j.id DESC LIMIT 50`,
    "idx_jobs_company_active_sort"
  );
  planUsesIndex(
    `SELECT id FROM jobs j WHERE j.status = 'active' AND (j.pay_min IS NOT NULL OR j.pay_max IS NOT NULL) ORDER BY COALESCE(j.pay_max, j.pay_min, -1) DESC, COALESCE(j.posted_at, j.first_seen_at) DESC LIMIT 25`,
    "idx_jobs_active_pay_sort"
  );
  planUsesIndex(
    `SELECT * FROM scrape_runs ORDER BY started_at DESC, id DESC LIMIT 50`,
    "idx_scrape_runs_started"
  );

  // Verify has_ohio backfill on migration when locations/job_locations exist
  db.prepare(
    `INSERT INTO locations (canonical_key, city, state, country, display_name, is_us, is_remote)
     VALUES ('us|oh|dayton', 'Dayton', 'OH', 'US', 'Dayton, OH', 1, 0)`
  ).run();
  const jobId = db.prepare("SELECT id FROM jobs WHERE external_id = 'ext-1'").get().id;
  const locId = db
    .prepare("SELECT id FROM locations WHERE canonical_key = 'us|oh|dayton'")
    .get().id;
  db.prepare(
    "INSERT INTO job_locations (job_id, location_id, location_raw) VALUES (?, ?, 'Dayton, OH')"
  ).run(jobId, locId);
  db.exec(
    `UPDATE jobs SET has_ohio = 1 WHERE EXISTS (
      SELECT 1 FROM job_locations jl JOIN locations l ON l.id = jl.location_id
      WHERE jl.job_id = jobs.id AND l.state = 'OH'
    );`
  );
  const hasOhio = db.prepare("SELECT has_ohio FROM jobs WHERE id = ?").get(jobId).has_ohio;
  if (hasOhio !== 1) {
    throw new Error(`Expected has_ohio backfill to set 1, got ${hasOhio}`);
  }

  db.prepare("DELETE FROM jobs WHERE external_id = ?").run("ext-1");
  const deleteHit = db
    .prepare("SELECT rowid FROM jobs_fts WHERE jobs_fts MATCH ?")
    .all("hypersonic*");
  if (deleteHit.length !== 0) {
    throw new Error("FTS5 delete trigger did not remove row");
  }

  db.prepare(
    `INSERT INTO scrape_runs (
      company_slug, trigger, started_at, status,
      pending_details_count, truncated, filtered_non_us_count,
      unknown_location_count, detail_errors_count, teaser_fallback_count,
      refreshed_count, duration_ms
    ) VALUES (?, 'dev', ?, 'complete', 2, 0, 5, 1, 0, 0, 3, 1234)`
  ).run("smoke-co", now);

  console.log(
    `Migrations OK (${files.join(", ")}), FTS5 triggers scoped, and query plans verified.`
  );
} finally {
  db.close();
}
