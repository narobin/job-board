import { APP_CONFIG } from "../config/app.config.ts";
import { COMPANIES, getEnabledCompanies } from "../config/companies/index.ts";
import { syncCompaniesToDb } from "../db/companies.ts";
import { reapStaleScrapeRuns, type ScrapeTrigger } from "../db/runs.ts";
import type { AppEnv } from "../types/env.ts";
import { scrapeCompany, type ScrapeCompanyResult } from "./scrape-company.ts";

/**
 * Syncs the TypeScript company catalog into D1, then fans out scrapes via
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
  await syncCompaniesToDb(env.DB, COMPANIES);
  const reapedStaleRuns = await reapStaleScrapeRuns(env.DB, APP_CONFIG.ingest.staleRunMinutes);
  const enabled = getEnabledCompanies();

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
    // Cloudflare Queues sendBatch accepts at most 100 messages per call.
    for (let i = 0; i < messages.length; i += 100) {
      await env.SCRAPE_QUEUE.sendBatch(messages.slice(i, i + 100));
    }
    return { mode: "queue", companiesQueued: enabled.length, reapedStaleRuns };
  }

  const results: ScrapeCompanyResult[] = [];
  for (const company of enabled) {
    results.push(await scrapeCompany(env, company, trigger));
  }
  return { mode: "inline", companiesQueued: enabled.length, reapedStaleRuns, results };
}
