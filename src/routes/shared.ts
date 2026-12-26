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
