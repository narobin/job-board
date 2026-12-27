import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_CONFIG } from "../src/config/app.config.ts";

describe("config & asset parity", () => {
  it("keeps APP_CONFIG.scrapeCron in sync with cloudflare.config.ts", () => {
    const cfConfig = fs.readFileSync(path.resolve("cloudflare.config.ts"), "utf8");
    const match = cfConfig.match(/triggers\.scheduled\(\{\s*schedule:\s*["']([^"']+)["']/);
    expect(match?.[1]).toBe(APP_CONFIG.scrapeCron);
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
});
