import { getCompanyBySlug } from "../config/companies/index.ts";
import type { CompanyDirectoryRow } from "../db/companies.ts";
import { getAdapter } from "../scrapers/registry.ts";
import type { AppEnv } from "../types/env.ts";

export const CACHE_CONTROL_FEED = "public, max-age=60, s-maxage=300, stale-while-revalidate=600";
export const CACHE_CONTROL_DETAIL =
  "public, max-age=300, s-maxage=1800, stale-while-revalidate=3600";
export const CACHE_CONTROL_STATUS = "public, max-age=30, s-maxage=60";

export function setCacheControl(
  c: { env: AppEnv; header: (name: string, value: string) => void },
  value: string
): void {
  if (c.env.ENVIRONMENT !== "development") {
    c.header("Cache-Control", value);
  }
}

export function attachDetailMode(
  rows: CompanyDirectoryRow[]
): Array<CompanyDirectoryRow & { detail_mode: "full" | "teaser" }> {
  return rows.map((row) => {
    const cfg = getCompanyBySlug(row.slug);
    const detailMode: "full" | "teaser" =
      cfg &&
      "fetchDetails" in cfg.adapter &&
      !cfg.adapter.fetchDetails &&
      getAdapter(cfg.adapter.type).needsExternalDetail?.(cfg) === false
        ? "teaser"
        : "full";
    return Object.assign({}, row, { detail_mode: detailMode });
  });
}
