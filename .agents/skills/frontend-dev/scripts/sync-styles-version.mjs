#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const STYLES_PATH = path.resolve("public/styles.css");
const LAYOUT_PATH = path.resolve("src/views/layout.tsx");
const VERSION_RE = /(const\s+STYLES_VERSION\s*=\s*["'])([^"']+)(["'])/;

function computeStylesVersion(css) {
  let hash = 2166136261;
  for (let i = 0; i < css.length; i++) {
    hash ^= css.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

const args = new Set(process.argv.slice(2));
const mode = args.has("--write") ? "write" : args.has("--check") ? "check" : "print";

const css = fs.readFileSync(STYLES_PATH, "utf8");
const expected = computeStylesVersion(css);

if (mode === "print") {
  console.log(expected);
  process.exit(0);
}

const layout = fs.readFileSync(LAYOUT_PATH, "utf8");
const match = layout.match(VERSION_RE);
if (!match?.[2]) {
  console.error("ERROR: Could not locate STYLES_VERSION in src/views/layout.tsx");
  process.exit(1);
}

const current = match[2];
if (mode === "check") {
  if (current !== expected) {
    console.error(
      `ERROR: STYLES_VERSION mismatch (layout.tsx has "${current}", public/styles.css hash is "${expected}")`
    );
    process.exit(1);
  }
  console.log(`STYLES_VERSION OK (${expected}).`);
  process.exit(0);
}

if (current === expected) {
  console.log(`STYLES_VERSION already up to date (${expected}).`);
  process.exit(0);
}

const updated = layout.replace(VERSION_RE, `$1${expected}$3`);
fs.writeFileSync(LAYOUT_PATH, updated, "utf8");
console.log(`Updated STYLES_VERSION: ${current} -> ${expected}`);
