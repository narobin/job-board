import { APP_CONFIG } from "../config/app.config.ts";

export const CACHE_CONTROL_FEED = APP_CONFIG.cache.feedControl;
export const CACHE_CONTROL_DETAIL = APP_CONFIG.cache.detailControl;
export const CACHE_CONTROL_STATUS = APP_CONFIG.cache.statusControl;

export function setCacheControl(
  c: { env: { ENVIRONMENT: string }; header: (name: string, value: string) => void },
  value: string
): void {
  if (c.env.ENVIRONMENT !== "development") {
    c.header("Cache-Control", value);
  }
}
