#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_D1_DIR = ".cloudflare/state/v3/d1/miniflare-D1DatabaseObject";
const MIGRATIONS_DIR = "migrations";

function resolveSqlitePath(overridePath) {
  if (overridePath) {
    if (!fs.existsSync(overridePath)) {
      throw new Error(`SQLite database not found: ${overridePath}`);
    }
    return overridePath;
  }

  if (!fs.existsSync(DEFAULT_D1_DIR)) {
    throw new Error(
      `Local D1 directory not found (${DEFAULT_D1_DIR}). Start \`npm run dev\` once in an interactive terminal first.`
    );
  }

  const candidates = fs
    .readdirSync(DEFAULT_D1_DIR)
    .filter((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite")
    .sort();

  if (candidates.length === 0) {
    throw new Error(
      `No D1 .sqlite file found in ${DEFAULT_D1_DIR}. Start \`npm run dev\` once to initialize it.`
    );
  }

  if (candidates.length > 1) {
    throw new Error(
      `Multiple D1 .sqlite files found in ${DEFAULT_D1_DIR}: ${candidates.join(", ")}. Pass the target path as an argument.`
    );
  }

  return path.join(DEFAULT_D1_DIR, candidates[0]);
}

function main() {
  const dbPath = resolveSqlitePath(process.argv[2]);
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    throw new Error(`Migrations directory not found: ${MIGRATIONS_DIR}`);
  }

  const migrationFiles = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const db = new DatabaseSync(dbPath);
  try {
    db.exec(
      "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);"
    );

    const appliedRows = db.prepare("SELECT name FROM d1_migrations").all();
    const applied = new Set(appliedRows.map((row) => String(row.name)));

    let newlyApplied = 0;
    for (const file of migrationFiles) {
      if (applied.has(file)) {
        continue;
      }
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      db.exec("PRAGMA foreign_keys = OFF;");
      db.exec("BEGIN;");
      try {
        db.exec(sql);
        db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(file);
        db.exec("COMMIT;");
        newlyApplied++;
        console.log(`Applied: ${file}`);
      } catch (err) {
        db.exec("ROLLBACK;");
        throw new Error(
          `Failed applying ${file}: ${err instanceof Error ? err.message : String(err)}`
        );
      } finally {
        db.exec("PRAGMA foreign_keys = ON;");
      }
    }

    const skipped = migrationFiles.length - newlyApplied;
    console.log(
      `D1 migrations complete (${dbPath}): ${newlyApplied} applied, ${skipped} already applied.`
    );
  } finally {
    db.close();
  }
}

main();
