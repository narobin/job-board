import { APP_CONFIG } from "../config/app.config.ts";
import { listEnabledCompanyConfigsFromDb } from "../db/companies.ts";
import { reapStaleScrapeRuns, type ScrapeTrigger } from "../db/runs.ts";
import type { AppEnv } from "../types/env.ts";
import { scrapeCompany, type ScrapeCompanyResult } from "./scrape-company.ts";

/**
 * Reaps stale runs, reads enabled companies from D1, and fans out scrapes via
 * `SCRAPE_QUEUE` when bound (or runs inline in local dev / queue-free mode).
 */
export async function triggerAllScrapes(
  env: AppEnv,
  trigger: ScrapeTrigger,
  options?: { inline?: boolean }
): Promise<{
  mode: "queue" | "inline";
  companiesQueued: number;
  reapedStaleRuns: number;
  results?: ScrapeCompanyResult[];
}> {
  const reapedStaleRuns = await reapStaleScrapeRuns(env.DB, APP_CONFIG.ingest.staleRunMinutes);
  const enabled = await listEnabledCompanyConfigsFromDb(env.DB);

  if (!options?.inline && env.SCRAPE_QUEUE) {
    const now = new Date().toISOString();
    const messages = enabled.map((company) => ({
      body: {
        kind: "scrape_company" as const,
        companySlug: company.slug,
        trigger: trigger === "reparse" ? "dev" : trigger,
        enqueuedAt: now,
      },
    }));
    for (let i = 0; i < messages.length; i += APP_CONFIG.queues.maxBatchSend) {
      await env.SCRAPE_QUEUE.sendBatch(messages.slice(i, i + APP_CONFIG.queues.maxBatchSend));
    }
    return { mode: "queue", companiesQueued: enabled.length, reapedStaleRuns };
  }

  const results: ScrapeCompanyResult[] = [];
  for (const company of enabled) {
    results.push(await scrapeCompany(env, company, trigger));
  }
  return { mode: "inline", companiesQueued: enabled.length, reapedStaleRuns, results };
}
