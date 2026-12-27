import { describe, expect, it } from "vitest";
import { TEST_APP_CONFIG } from "./helpers/config.ts";
import {
  buildCanonicalCacheUrl,
  isCacheablePath,
  isResponseCacheable,
  prepareResponseForEdgeCache,
} from "../src/adapters/cache/edge.ts";

describe("edge cache helpers", () => {
  it("canonicalizes query params by sorting, dropping blanks/tracking params, and versioning", () => {
    const a = buildCanonicalCacheUrl(
      "https://aero.example.com/?state=OH&utm_source=x&q=cfd&empty=",
      7
    );
    const b = buildCanonicalCacheUrl("https://aero.example.com/?q=cfd&ref=nav&state=OH", 7);
    expect(a).toBe("https://aero.example.com/?q=cfd&state=OH&_cv=7");
    expect(b).toBe(a);
    expect(buildCanonicalCacheUrl("https://aero.example.com/?q=cfd&state=OH", 8)).not.toBe(a);
  });

  it("excludes health and dev paths from edge caching", () => {
    expect(isCacheablePath("/")).toBe(true);
    expect(isCacheablePath("/jobs/42")).toBe(true);
    expect(isCacheablePath("/api/facets")).toBe(true);
    expect(isCacheablePath("/health")).toBe(false);
    expect(isCacheablePath("/__dev/scrape")).toBe(false);
  });

  it("caches public s-maxage 200s and short-lived 404s, skipping Set-Cookie and 5xx", () => {
    const ok = new Response("ok", {
      status: 200,
      headers: { "Cache-Control": "public, max-age=60, s-maxage=900" },
    });
    expect(isResponseCacheable(ok)).toBe(true);
    expect(prepareResponseForEdgeCache(ok, TEST_APP_CONFIG.cache.notFoundControl)).not.toBeNull();

    const withCookie = new Response("ok", {
      status: 200,
      headers: {
        "Cache-Control": "public, max-age=60, s-maxage=900",
        "Set-Cookie": "sid=abc",
      },
    });
    expect(isResponseCacheable(withCookie)).toBe(false);
    expect(
      prepareResponseForEdgeCache(withCookie, TEST_APP_CONFIG.cache.notFoundControl)
    ).toBeNull();

    const notFound = new Response("missing", { status: 404 });
    const cached404 = prepareResponseForEdgeCache(notFound, TEST_APP_CONFIG.cache.notFoundControl);
    expect(cached404?.headers.get("Cache-Control")).toContain("s-maxage=60");

    const err = new Response("boom", { status: 500 });
    expect(prepareResponseForEdgeCache(err, TEST_APP_CONFIG.cache.notFoundControl)).toBeNull();
  });
});
