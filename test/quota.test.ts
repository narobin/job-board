import { describe, expect, it, vi } from "vitest";
import { getDataVersion } from "../src/adapters/d1/cache-meta.ts";
import { isD1QuotaError, secondsUntilNextUtcMidnight } from "../src/shared/errors.ts";
import { recordFailedRun } from "../src/steps/scrape/outcome.ts";
import { createScrapeCounters } from "../src/steps/scrape/candidates.ts";

describe("D1 quota error handling", () => {
  it("classifies official Cloudflare D1 free-tier read and write limit errors", () => {
    expect(
      isD1QuotaError(
        new Error(
          "Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue."
        )
      )
    ).toBe("read");
    expect(
      isD1QuotaError(
        new Error(
          "Your account has exceeded D1's free tier daily row write limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue."
        )
      )
    ).toBe("write");
    expect(isD1QuotaError(new Error("no such table: jobs"))).toBeNull();
    expect(isD1QuotaError(new Error("HTTP 429 Too Many Requests"))).toBeNull();
  });

  it("computes seconds until next 00:00 UTC with a minimum floor", () => {
    const noonUtc = Date.parse("2026-12-27T12:00:00.000Z");
    expect(secondsUntilNextUtcMidnight(noonUtc)).toBe(43_200);

    const nearMidnightUtc = Date.parse("2026-12-27T23:59:50.000Z");
    expect(secondsUntilNextUtcMidnight(nearMidnightUtc)).toBe(60);
  });

  it("falls back to the last-known cached data_version when D1 errors after TTL expiry", async () => {
    let shouldFail = false;
    const db = {
      prepare() {
        return {
          first() {
            if (shouldFail) {
              return Promise.reject(
                new Error("Your account has exceeded D1's free tier daily row read limit.")
              );
            }
            return Promise.resolve({ data_version: 7 });
          },
        };
      },
    } as unknown as D1Database;

    const first = await getDataVersion(db, 60_000, 1_000_000);
    expect(first).toBe(7);

    shouldFail = true;
    const staleFallback = await getDataVersion(db, 60_000, 1_070_000);
    expect(staleFallback).toBe(7);
  });

  it("preserves the original scrape error even if recording failure state in D1 also fails", async () => {
    const warn = vi.fn<(msg: string, meta?: Record<string, unknown>) => void>();
    const error = vi.fn<(msg: string, meta?: Record<string, unknown>) => void>();
    const result = await recordFailedRun(
      {
        companies: {
          updateScrapeStatus: () =>
            Promise.reject(
              new Error("Your account has exceeded D1's free tier daily row write limit.")
            ),
        },
        runs: {
          finish: () =>
            Promise.reject(
              new Error("Your account has exceeded D1's free tier daily row write limit.")
            ),
        },
        clock: {
          nowMs: () => 0,
          nowIso: () => "2026-12-27T05:00:00.000Z",
        },
        log: {
          info: () => undefined,
          warn,
          error,
        },
      },
      {
        slug: "test-co",
        name: "Test Co",
        enabled: true,
        websiteUrl: "https://example.com",
        careersUrl: "https://example.com/careers",
        ohioLocations: [],
        sectors: ["defense"],
        fetchMode: "http",
        adapter: { type: "greenhouse", boardToken: "test", includeContent: true },
      },
      1,
      createScrapeCounters(),
      { truncated: false, truncationReason: undefined },
      new Error("Your account has exceeded D1's free tier daily row write limit."),
      250
    );

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toContain("daily row write limit");
    expect(warn).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledOnce();
  });
});
