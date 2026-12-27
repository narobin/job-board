#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CompanyConfigSchema, ResearchBacklogSchema } from "../src/shared/schemas.ts";
import { normalizeLocations } from "../src/shared/locations.ts";
import { getAdapter } from "../src/adapters/ats/registry.ts";

const DEFAULT_D1_DIR = ".cloudflare/state/v3/d1/miniflare-D1DatabaseObject";
const COMPANIES_PATH = path.resolve("data/companies.json");
const BACKLOG_PATH = path.resolve("data/research-backlog.json");

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  return `'${String(value).replace(/'/g, "''")}'`;
}

function resolveDetailMode(cfg) {
  if (
    "fetchDetails" in cfg.adapter &&
    !cfg.adapter.fetchDetails &&
    getAdapter(cfg.adapter.type).needsExternalDetail?.(cfg) === false
  ) {
    return "teaser";
  }
  return "full";
}

function loadAndValidateSeed() {
  const rawCompanies = JSON.parse(fs.readFileSync(COMPANIES_PATH, "utf8"));
  if (!Array.isArray(rawCompanies)) {
    throw new Error("data/companies.json must contain a JSON array");
  }
  const companies = rawCompanies.map((entry) => CompanyConfigSchema.parse(entry));
  const prodSlugs = new Set();
  for (const c of companies) {
    if (prodSlugs.has(c.slug)) {
      throw new Error(`Duplicate company slug in data/companies.json: ${c.slug}`);
    }
    prodSlugs.add(c.slug);
  }

  if (fs.existsSync(BACKLOG_PATH)) {
    const backlog = ResearchBacklogSchema.parse(JSON.parse(fs.readFileSync(BACKLOG_PATH, "utf8")));
    const candidateSlugs = new Set();
    for (const candidate of backlog.candidates) {
      if (candidateSlugs.has(candidate.slug)) {
        throw new Error(
          `Duplicate candidate slug in data/research-backlog.json: ${candidate.slug}`
        );
      }
      candidateSlugs.add(candidate.slug);
      if (prodSlugs.has(candidate.slug)) {
        throw new Error(
          `Research/production overlap: "${candidate.slug}" exists in both companies.json and research-backlog.json`
        );
      }
    }
    for (const slug of Object.keys(backlog.companyResearch)) {
      if (!prodSlugs.has(slug)) {
        throw new Error(
          `Stale research overlay: "${slug}" in research-backlog.json companyResearch is missing from companies.json`
        );
      }
    }
  }

  return companies;
}

function resolveLocalSqlitePath(overridePath) {
  if (overridePath) {
    if (!fs.existsSync(overridePath)) throw new Error(`SQLite database not found: ${overridePath}`);
    return overridePath;
  }
  if (!fs.existsSync(DEFAULT_D1_DIR)) {
    throw new Error(
      `Local D1 directory not found (${DEFAULT_D1_DIR}). Run \`npm run dev\` once first.`
    );
  }
  const candidates = fs
    .readdirSync(DEFAULT_D1_DIR)
    .filter((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite")
    .sort();
  if (candidates.length !== 1) {
    throw new Error(
      `Expected 1 local D1 .sqlite file in ${DEFAULT_D1_DIR}, found ${candidates.length}. Pass explicit path.`
    );
  }
  return path.join(DEFAULT_D1_DIR, candidates[0]);
}

function buildSqlStatements(companies, now) {
  const stmts = [];
  for (const c of companies) {
    const detailMode = resolveDetailMode(c);
    const adapterJson = JSON.stringify(c.adapter);
    stmts.push(
      `INSERT INTO companies (
        slug, name, enabled, paused_reason, website_url, careers_url, description,
        fetch_mode, adapter_type, adapter_config_json, detail_mode,
        missed_runs_to_archive, max_detail_fetches, timeout_ms,
        created_at, updated_at
      ) VALUES (
        ${sqlLiteral(c.slug)}, ${sqlLiteral(c.name)}, ${c.enabled ? 1 : 0}, ${sqlLiteral(c.pausedReason ?? null)},
        ${sqlLiteral(c.websiteUrl)}, ${sqlLiteral(c.careersUrl)}, ${sqlLiteral(c.description ?? null)},
        ${sqlLiteral(c.fetchMode)}, ${sqlLiteral(c.adapter.type)}, ${sqlLiteral(adapterJson)}, ${sqlLiteral(detailMode)},
        ${sqlLiteral(c.missedRunsToArchive ?? null)}, ${sqlLiteral(c.maxDetailFetches ?? null)}, ${sqlLiteral(c.timeoutMs ?? null)},
        ${sqlLiteral(now)}, ${sqlLiteral(now)}
      )
      ON CONFLICT(slug) DO UPDATE SET
        name = excluded.name,
        enabled = excluded.enabled,
        paused_reason = excluded.paused_reason,
        website_url = excluded.website_url,
        careers_url = excluded.careers_url,
        description = excluded.description,
        fetch_mode = excluded.fetch_mode,
        adapter_type = excluded.adapter_type,
        adapter_config_json = excluded.adapter_config_json,
        detail_mode = excluded.detail_mode,
        missed_runs_to_archive = excluded.missed_runs_to_archive,
        max_detail_fetches = excluded.max_detail_fetches,
        timeout_ms = excluded.timeout_ms,
        updated_at = excluded.updated_at;`
    );

    stmts.push(`DELETE FROM company_sectors WHERE company_slug = ${sqlLiteral(c.slug)};`);
    for (const sector of new Set(c.sectors)) {
      stmts.push(
        `INSERT OR IGNORE INTO company_sectors (company_slug, sector) VALUES (${sqlLiteral(c.slug)}, ${sqlLiteral(sector)});`
      );
    }

    const locs = normalizeLocations(c.ohioLocations);
    for (const loc of locs) {
      stmts.push(
        `INSERT INTO locations (canonical_key, city, state, country, metro_area, display_name, is_us, is_remote)
         VALUES (${sqlLiteral(loc.canonicalKey)}, ${sqlLiteral(loc.city)}, ${sqlLiteral(loc.state)}, ${sqlLiteral(loc.country)}, ${sqlLiteral(loc.metroArea)}, ${sqlLiteral(loc.displayName)}, ${loc.isUs ? 1 : 0}, ${loc.isRemote ? 1 : 0})
         ON CONFLICT(canonical_key) DO UPDATE SET
           city = COALESCE(excluded.city, locations.city),
           state = COALESCE(excluded.state, locations.state),
           metro_area = COALESCE(excluded.metro_area, locations.metro_area),
           display_name = excluded.display_name,
           is_us = excluded.is_us,
           is_remote = excluded.is_remote;`
      );
      stmts.push(
        `INSERT INTO company_locations (company_slug, location_id, source, first_seen_at, last_seen_at)
         SELECT ${sqlLiteral(c.slug)}, id, 'seed', ${sqlLiteral(now)}, ${sqlLiteral(now)}
         FROM locations WHERE canonical_key = ${sqlLiteral(loc.canonicalKey)}
         ON CONFLICT(company_slug, location_id) DO UPDATE SET
           source = CASE WHEN company_locations.source = 'scraped' THEN 'both' ELSE company_locations.source END,
           last_seen_at = excluded.last_seen_at;`
      );
    }

    stmts.push(
      `INSERT INTO company_stats (company_slug, active_count, intern_count, ohio_count, pending_details_count, office_count, updated_at)
       VALUES (${sqlLiteral(c.slug)}, 0, 0, 0, 0, (SELECT COUNT(*) FROM company_locations WHERE company_slug = ${sqlLiteral(c.slug)}), ${sqlLiteral(now)})
       ON CONFLICT(company_slug) DO UPDATE SET
         office_count = (SELECT COUNT(*) FROM company_locations WHERE company_slug = ${sqlLiteral(c.slug)}),
         updated_at = excluded.updated_at;`
    );
  }

  if (companies.length > 0) {
    const slugList = companies.map((c) => sqlLiteral(c.slug)).join(", ");
    stmts.push(
      `UPDATE companies
       SET enabled = 0,
           paused_reason = COALESCE(paused_reason, 'Removed from seed catalog'),
           updated_at = ${sqlLiteral(now)}
       WHERE slug NOT IN (${slugList}) AND enabled = 1;`
    );
  }
  stmts.push(
    `INSERT INTO cache_meta (id, data_version, updated_at)
     VALUES (1, 2, ${sqlLiteral(now)})
     ON CONFLICT(id) DO UPDATE SET
       data_version = cache_meta.data_version + 1,
       updated_at = excluded.updated_at;`
  );
  return stmts;
}

function applyLocal(dbPath, companies, now) {
  const db = new DatabaseSync(dbPath);
  try {
    const existingRows = db
      .prepare("SELECT slug, name, enabled, adapter_type FROM companies")
      .all();
    const existingBySlug = new Map(existingRows.map((r) => [String(r.slug), r]));
    const seedSlugs = new Set(companies.map((c) => c.slug));

    let added = 0;
    let updated = 0;
    let disabled = 0;
    for (const c of companies) {
      if (!existingBySlug.has(c.slug)) added++;
      else updated++;
    }
    for (const row of existingRows) {
      if (!seedSlugs.has(String(row.slug)) && Number(row.enabled) === 1) disabled++;
    }

    const stmts = buildSqlStatements(companies, now);
    db.exec("BEGIN;");
    try {
      for (const sql of stmts) db.exec(sql);
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
    console.log(
      `Seeded local D1 (${dbPath}): ${companies.length} companies (${added} added, ${updated} upserted, ${disabled} soft-disabled).`
    );
  } finally {
    db.close();
  }
}

function main() {
  const args = process.argv.slice(2);
  const mode = args.includes("--local") ? "local" : args.includes("--sql") ? "sql" : "dry-run";
  const pathArg = args.find((a) => !a.startsWith("--"));

  const companies = loadAndValidateSeed();
  const enabledCount = companies.filter((c) => c.enabled).length;
  const pausedCount = companies.length - enabledCount;
  const now = new Date().toISOString();

  if (mode === "sql") {
    const stmts = buildSqlStatements(companies, now);
    process.stdout.write(`BEGIN;\n${stmts.join("\n")}\nCOMMIT;\n`);
    return;
  }

  if (mode === "local") {
    const dbPath = resolveLocalSqlitePath(pathArg);
    applyLocal(dbPath, companies, now);
    return;
  }

  console.log(
    `Seed validation OK: ${companies.length} companies (${enabledCount} enabled, ${pausedCount} paused) — disjoint from data/research-backlog.json.`
  );
  console.log("Pass --local [sqlite-path] to apply to local D1, or --sql to emit SQL.");
}

main();
