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
  errors.push(
    "Obsolete file present: docs/catalog.md (source of truth is data/companies.json -> D1)"
  );
}
if (exists("src/config/companies")) {
  errors.push(
    "Obsolete directory present: src/config/companies/ (use data/companies.json + npm run db:seed)"
  );
}

function walkFiles(dir, predicate) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, predicate));
    else if (predicate(full)) out.push(full);
  }
  return out;
}

if (exists("src/types/enums.ts")) {
  const enumsSrc = read("src/types/enums.ts");
  const enumSymbols = new Set(
    [...enumsSrc.matchAll(/^export\s+const\s+([A-Z][A-Z0-9_]*)\s*[:=]/gm)].map((m) => m[1])
  );
  for (const file of walkFiles(
    path.resolve("src"),
    (f) => f.endsWith(".ts") || f.endsWith(".tsx")
  )) {
    if (file === path.resolve("src/types/enums.ts")) continue;
    const content = fs.readFileSync(file, "utf8");
    const rel = path.relative(process.cwd(), file);
    for (const m of content.matchAll(/^(?:export\s+)?const\s+([A-Z][A-Z0-9_]*)\s*[:=]/gm)) {
      if (m[1] && enumSymbols.has(m[1])) {
        errors.push(`Duplicate enum constant "${m[1]}" in ${rel} (import from src/types/enums.ts)`);
      }
    }
  }
}

const mdFiles = [
  ...["README.md", "AGENTS.md"].filter(exists).map((f) => path.resolve(f)),
  ...walkFiles(path.resolve("docs"), (f) => f.endsWith(".md")),
  ...walkFiles(path.resolve(".agents/skills"), (f) => f.endsWith(".md")),
];
for (const mdFile of mdFiles) {
  const raw = fs.readFileSync(mdFile, "utf8");
  const stripped = raw.replace(/```[\s\S]*?```/g, "");
  const dir = path.dirname(mdFile);
  const relFile = path.relative(process.cwd(), mdFile);
  for (const m of stripped.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = m[1];
    if (
      !target ||
      /^(?:https?:|mailto:|#)/.test(target) ||
      target.includes("{") ||
      target.includes("<")
    ) {
      continue;
    }
    const clean = target.split("#")[0];
    if (!clean) continue;
    const resolved = path.resolve(dir, clean);
    if (!fs.existsSync(resolved)) {
      errors.push(`Broken relative link in ${relFile}: "${target}"`);
    }
  }
}

for (const w of warnings) console.warn(`WARN: ${w}`);
if (errors.length > 0) {
  for (const e of errors) console.error(`ERROR: ${e}`);
  process.exit(1);
}
console.log(`Repo invariants OK (${warnings.length} warning${warnings.length === 1 ? "" : "s"}).`);
