#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const errors = [];
const warnings = [];

const read = (rel) => fs.readFileSync(path.resolve(rel), "utf8");
const exists = (rel) => fs.existsSync(path.resolve(rel));

for (const forbidden of ["wrangler.toml", "wrangler.json", "wrangler.jsonc"]) {
  if (exists(forbidden)) {
    errors.push(`Forbidden config file present: ${forbidden} (use cloudflare.config.ts + cf CLI)`);
  }
}

const appConfig = read("src/config/app.config.ts");
const cfConfig = read("cloudflare.config.ts");
const appCronMatch = appConfig.match(/scrapeCron:\s*["']([^"']+)["']/);
const cfCronMatch = cfConfig.match(/triggers\.scheduled\(\{\s*schedule:\s*["']([^"']+)["']/);
if (!appCronMatch?.[1] || !cfCronMatch?.[1]) {
  errors.push(
    "Could not parse scrapeCron in app.config.ts or triggers.scheduled in cloudflare.config.ts"
  );
} else if (appCronMatch[1] !== cfCronMatch[1]) {
  errors.push(
    `Cron mismatch: app.config.ts has "${appCronMatch[1]}" vs cloudflare.config.ts "${cfCronMatch[1]}"`
  );
}

if (/from\s+["'][^"']*app\.config/.test(cfConfig)) {
  errors.push("cloudflare.config.ts must not import src/config/app.config.ts");
}

if (exists("public/styles.css") && exists("src/views/layout.tsx")) {
  const css = read("public/styles.css");
  let hash = 2166136261;
  for (let i = 0; i < css.length; i++) {
    hash ^= css.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const expectedVersion = (hash >>> 0).toString(36);
  const layout = read("src/views/layout.tsx");
  const versionMatch = layout.match(/STYLES_VERSION\s*=\s*["']([^"']+)["']/);
  if (!versionMatch?.[1]) {
    errors.push("Could not parse STYLES_VERSION in src/views/layout.tsx");
  } else if (versionMatch[1] !== expectedVersion) {
    errors.push(
      `STYLES_VERSION mismatch: src/views/layout.tsx has "${versionMatch[1]}" vs public/styles.css hash "${expectedVersion}"`
    );
  }
}

const viewsDir = path.resolve("src/views");
if (fs.existsSync(viewsDir)) {
  for (const entry of fs.readdirSync(viewsDir)) {
    if (!entry.endsWith(".tsx") && !entry.endsWith(".ts")) continue;
    const content = fs.readFileSync(path.join(viewsDir, entry), "utf8");
    for (const match of content.matchAll(/\braw\(([^)]*)\)/g)) {
      const arg = (match[1] ?? "").trim();
      if (!arg.startsWith("sanitizeFtsSnippet(")) {
        errors.push(`Unsafe raw() call in src/views/${entry}: raw(${arg})`);
      }
    }
  }
}

const hooksPath = ".agents/hooks.json";
if (exists(hooksPath)) {
  const validEvents = new Set([
    "SessionStart",
    "PreToolUse",
    "PostToolUse",
    "PreInvocation",
    "PostInvocation",
    "Stop",
  ]);
  const rawHooks = JSON.parse(read(hooksPath));
  const hooksDir = path.resolve(".agents");

  const checkHandler = (name, event, handler) => {
    if (typeof handler?.command !== "string" || !handler.command.trim()) {
      errors.push(`Hook "${name}.${event}" missing command string`);
      return;
    }
    const relMatch = handler.command.match(/\.\/([^\s"']+)/);
    if (relMatch?.[1]) {
      const scriptPath = path.resolve(hooksDir, relMatch[1]);
      if (!fs.existsSync(scriptPath)) {
        errors.push(`Hook "${name}.${event}" references missing script: ${relMatch[1]}`);
      }
    }
  };

  for (const [name, spec] of Object.entries(rawHooks)) {
    if (!spec || typeof spec !== "object") {
      errors.push(`Hook "${name}" must be an object`);
      continue;
    }
    for (const [key, value] of Object.entries(spec)) {
      if (key === "enabled") {
        if (typeof value !== "boolean") errors.push(`Hook "${name}.enabled" must be boolean`);
        continue;
      }
      if (!validEvents.has(key)) {
        errors.push(`Hook "${name}" has unsupported event key: ${key}`);
        continue;
      }
      if (!Array.isArray(value)) {
        errors.push(`Hook "${name}.${key}" must be an array`);
        continue;
      }
      if (key === "PreToolUse" || key === "PostToolUse") {
        for (const group of value) {
          if (!Array.isArray(group?.hooks)) {
            errors.push(`Hook "${name}.${key}" group must have hooks array`);
            continue;
          }
          for (const handler of group.hooks) checkHandler(name, key, handler);
        }
      } else {
        for (const handler of value) checkHandler(name, key, handler);
      }
    }
  }
}

if (exists("data/catalog-tracker.json")) {
  errors.push("Obsolete file present: data/catalog-tracker.json (use data/research-backlog.json)");
}
if (exists("docs/catalog.md")) {
  errors.push("Obsolete file present: docs/catalog.md (source of truth is src/config/companies/)");
}

if (exists("src/config/companies")) {
  const companyDir = path.resolve("src/config/companies");
  const companySlugs = new Set();
  let enabledCount = 0;
  let pausedCount = 0;
  for (const file of fs.readdirSync(companyDir)) {
    if (!file.endsWith(".ts") || file === "index.ts" || file === "schema.ts") continue;
    const text = fs.readFileSync(path.join(companyDir, file), "utf8");
    const slugMatches = [...text.matchAll(/\bslug:\s*["']([a-z0-9-]+)["']/g)];
    for (const m of slugMatches) {
      if (m[1]) companySlugs.add(m[1]);
    }
    const disabledMatches = text.match(/\benabled:\s*false\b/g) ?? [];
    pausedCount += disabledMatches.length;
    enabledCount += slugMatches.length - disabledMatches.length;
  }
  const totalCount = enabledCount + pausedCount;

  if (exists("data/research-backlog.json")) {
    const backlog = JSON.parse(read("data/research-backlog.json"));
    const candidateSlugs = new Set();
    for (const c of backlog.candidates ?? []) {
      if (candidateSlugs.has(c.slug)) {
        errors.push(`Duplicate slug in data/research-backlog.json candidates: ${c.slug}`);
      }
      candidateSlugs.add(c.slug);
      if (companySlugs.has(c.slug)) {
        errors.push(
          `Research/production overlap: "${c.slug}" is in both src/config/companies/ and data/research-backlog.json candidates`
        );
      }
    }
    for (const slug of Object.keys(backlog.companyResearch ?? {})) {
      if (!companySlugs.has(slug)) {
        errors.push(
          `Stale research overlay: "${slug}" in data/research-backlog.json companyResearch is missing from src/config/companies/`
        );
      }
    }
  }

  const readme = read("README.md");
  const readmeMatch = readme.match(
    /\*\*(\d+)\s+curated companies\*\*\s*\(`(\d+)`\s+enabled,\s*`(\d+)`\s+paused\)/
  );
  if (readmeMatch) {
    const [, rt, re, rp] = readmeMatch;
    if (Number(rt) !== totalCount || Number(re) !== enabledCount || Number(rp) !== pausedCount) {
      errors.push(
        `README company count (${rt}: ${re} enabled, ${rp} paused) differs from config (${totalCount}: ${enabledCount} enabled, ${pausedCount} paused)`
      );
    }
  }
}

for (const w of warnings) console.warn(`WARN: ${w}`);
if (errors.length > 0) {
  for (const e of errors) console.error(`ERROR: ${e}`);
  process.exit(1);
}
console.log(`Repo invariants OK (${warnings.length} warning${warnings.length === 1 ? "" : "s"}).`);
