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

  console.log(`Migrations OK (${files.join(", ")}) and FTS5 triggers verified.`);
} finally {
  db.close();
}
