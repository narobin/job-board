#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { ADAPTER_TYPES } from "../src/shared/enums.ts";

const COMPANIES_PATH = path.resolve("data/companies.json");
const README_PATH = path.resolve("README.md");

const companies = JSON.parse(fs.readFileSync(COMPANIES_PATH, "utf8"));
if (!Array.isArray(companies)) {
  throw new Error("data/companies.json must contain a JSON array");
}

const total = companies.length;
const enabled = companies.filter((c) => c && c.enabled === true).length;
const paused = total - enabled;
const adapterCount = ADAPTER_TYPES.length;

const readme = fs.readFileSync(README_PATH, "utf8");
const updated = readme
  .replace(
    /\*\*\d+\s+curated companies\*\*\s*\(`\d+`\s+enabled,\s*`\d+`\s+paused\)/,
    `**${total} curated companies** (\`${enabled}\` enabled, \`${paused}\` paused)`
  )
  .replace(/\*\*\d+\s+ATS adapters:\*\*/, `**${adapterCount} ATS adapters:**`);

if (updated === readme) {
  console.log(
    `README.md already up to date (${total} companies: ${enabled} enabled, ${paused} paused; ${adapterCount} adapters).`
  );
} else {
  fs.writeFileSync(README_PATH, updated);
  console.log(
    `Updated README.md (${total} companies: ${enabled} enabled, ${paused} paused; ${adapterCount} adapters).`
  );
}
