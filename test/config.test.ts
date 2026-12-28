import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveAppConfig } from "../src/shared/config.ts";
import { TEST_CONFIG_ENV } from "./helpers/config.ts";

function readPngDimensions(relPath: string): { width: number; height: number } {
  const buf = fs.readFileSync(path.resolve(relPath));
  // PNG signature (8 bytes) + IHDR length/type (8 bytes) + width/height (uint32 BE)
  expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe("config & asset parity", () => {
  it("reuses SCRAPE_CRON and SCRAPE_DLQ_NAME constants across triggers and env in cloudflare.config.ts", () => {
    const cfConfig = fs.readFileSync(path.resolve("cloudflare.config.ts"), "utf8");
    expect(cfConfig).toMatch(/const SCRAPE_CRON\s*=\s*["'][^"']+["']/);
    expect(cfConfig).toContain("triggers.scheduled({ schedule: SCRAPE_CRON })");
    expect(cfConfig).toContain("SCRAPE_CRON: bindings.text(SCRAPE_CRON)");

    expect(cfConfig).toMatch(/const SCRAPE_DLQ_NAME\s*=\s*["'][^"']+["']/);
    expect(cfConfig).toContain("deadLetterQueue: SCRAPE_DLQ_NAME");
    expect(cfConfig).toContain("name: SCRAPE_DLQ_NAME");
    expect(cfConfig).toContain("scrapeDlqName: SCRAPE_DLQ_NAME");
    expect(cfConfig).toContain("SCRAPE_DLQ_NAME: bindings.text(profile.scrapeDlqName)");
  });

  it("validates env bindings in resolveAppConfig and rejects invalid overrides", () => {
    const parsed = resolveAppConfig(TEST_CONFIG_ENV);
    expect(parsed.appName).toBe("AeroSearch OH");
    expect(parsed.db.inClauseChunkSize).toBe(90);
    expect(parsed.ingest.defaultUiRoleFilter).toEqual(["internship", "coop", "fellowship"]);

    const coerced = resolveAppConfig({
      ...TEST_CONFIG_ENV,
      AI_ENABLED: "true",
      DB_DEFAULT_PAGE_SIZE: "30",
      INGEST_DEFAULT_UI_ROLE_FILTER: '["internship","coop"]',
    });
    expect(coerced.ai.enabled).toBe(true);
    expect(coerced.db.defaultPageSize).toBe(30);
    expect(coerced.ingest.defaultUiRoleFilter).toEqual(["internship", "coop"]);

    expect(() =>
      resolveAppConfig({
        ...TEST_CONFIG_ENV,
        DB_IN_CLAUSE_CHUNK_SIZE: 100,
      })
    ).toThrow(/DB_IN_CLAUSE_CHUNK_SIZE/);

    expect(() =>
      resolveAppConfig({
        ...TEST_CONFIG_ENV,
        INGEST_DEFAULT_UI_ROLE_FILTER: ["not_a_role"],
      })
    ).toThrow(/INGEST_DEFAULT_UI_ROLE_FILTER|Invalid option/);
  });

  it("keeps STYLES_VERSION in src/ui/layout.tsx synced with public/styles.css FNV-1a hash", () => {
    const css = fs.readFileSync(path.resolve("public/styles.css"), "utf8");
    let hash = 2166136261;
    for (let i = 0; i < css.length; i++) {
      hash ^= css.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const expectedVersion = (hash >>> 0).toString(36);
    const layout = fs.readFileSync(path.resolve("src/ui/layout.tsx"), "utf8");
    const match = layout.match(/STYLES_VERSION\s*=\s*["']([^"']+)["']/);
    expect(match?.[1]).toBe(expectedVersion);
  });

  it("ships valid PNG dimensions for social preview and Apple touch icon assets", () => {
    expect(readPngDimensions("public/og-default.png")).toEqual({ width: 1200, height: 630 });
    expect(readPngDimensions("public/apple-touch-icon.png")).toEqual({ width: 180, height: 180 });
  });
});
