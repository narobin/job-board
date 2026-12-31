import { getDataVersion } from "../d1/cache-meta.ts";

const ALLOWED_QUERY_PARAMS = new Set([
  "q",
  "role",
  "state",
  "metro",
  "company",
  "term",
  "year",
  "degree",
  "major",
  "days",
  "work_mode",
  "clearance",
  "citizenship",
  "export",
  "has_pay",
  "archived",
  "sort",
  "page",
  "limit",
  "view",
  "tab",
  "sector",
]);

export function buildCanonicalCacheUrl(requestUrl: string, dataVersion: number): string {
  const url = new URL(requestUrl);
  const kept: Array<[string, string]> = [];
  for (const [key, value] of url.searchParams.entries()) {
    if (ALLOWED_QUERY_PARAMS.has(key) && value !== "") {
      kept.push([key, value]);
    }
  }
  kept.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));

  const canonical = new URL(url.pathname, url.origin);
  for (const [key, value] of kept) {
    canonical.searchParams.append(key, value);
  }
  canonical.searchParams.set("_cv", String(dataVersion));
  return canonical.toString();
}

export function isCacheablePath(pathname: string): boolean {
  if (pathname === "/health") return false;
  if (pathname.startsWith("/__dev")) return false;
  if (pathname.startsWith("/mcp")) return false;
  return true;
}

export function isResponseCacheable(res: Response): boolean {
  if (res.headers.has("Set-Cookie")) return false;
  if (res.status === 200) {
    const cc = res.headers.get("Cache-Control") ?? "";
    return cc.includes("public") && cc.includes("s-maxage=");
  }
  return false;
}

function getEdgeCache(): Cache | null {
  if (typeof caches !== "undefined" && "default" in caches) {
    return caches.default;
  }
  return null;
}

export interface EdgeCacheLookup {
  cacheKey: Request;
  cache: Cache;
  hit: Response | undefined;
}

export async function matchEdgeCache(
  request: Request,
  db: D1Database | D1DatabaseSession,
  versionTtlMs: number
): Promise<EdgeCacheLookup | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const cache = getEdgeCache();
  if (!cache) return null;

  const url = new URL(request.url);
  if (!isCacheablePath(url.pathname)) return null;

  const version = await getDataVersion(db, versionTtlMs);
  const cacheKey = new Request(buildCanonicalCacheUrl(request.url, version), { method: "GET" });
  const hit = await cache.match(cacheKey);
  return { cacheKey, cache, hit };
}

export function prepareResponseForEdgeCache(
  res: Response,
  notFoundControl: string
): Response | null {
  if (res.status === 404 && !res.headers.has("Set-Cookie")) {
    const copy = new Response(res.body, res);
    copy.headers.set("Cache-Control", notFoundControl);
    return copy;
  }
  if (!isResponseCacheable(res)) return null;
  return new Response(res.body, res);
}
