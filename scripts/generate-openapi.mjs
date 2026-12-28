import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { buildOpenApiSpec } from "../src/shared/openapi.ts";

const OUTPUT_PATH = resolve(process.cwd(), "public/openapi.json");
const expected = `${JSON.stringify(buildOpenApiSpec(), null, 2)}\n`;
const isCheck = process.argv.includes("--check");

if (isCheck) {
  let actual = "";
  try {
    actual = await readFile(OUTPUT_PATH, "utf8");
  } catch {
    console.error("public/openapi.json is missing. Run: npm run openapi:generate");
    process.exit(1);
  }
  if (actual !== expected) {
    console.error("public/openapi.json is out of date. Run: npm run openapi:generate");
    process.exit(1);
  }
  console.log("public/openapi.json is up to date.");
} else {
  await writeFile(OUTPUT_PATH, expected, "utf8");
  console.log("Generated public/openapi.json");
}
