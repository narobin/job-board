import { COMPANIES, getEnabledCompanies } from "../config/companies/index.ts";
import { syncCompaniesToDb } from "../db/companies.ts";
import type { ScrapeTrigger } from "../db/runs.ts";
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
  results?: ScrapeCompanyResult[];
}> {
  await syncCompaniesToDb(env.DB, COMPANIES);
  const enabled = getEnabledCompanies();

  if (!options?.inline && env.SCRAPE_QUEUE) {
    const now = new Date().toISOString();
    await env.SCRAPE_QUEUE.sendBatch(
      enabled.map((company) => ({
        body: {
          kind: "scrape_company" as const,
          companySlug: company.slug,
          trigger: trigger === "reparse" ? "dev" : trigger,
          enqueuedAt: now,
        },
      }))
    );
    return { mode: "queue", companiesQueued: enabled.length };
  }

  const results: ScrapeCompanyResult[] = [];
  for (const company of enabled) {
    results.push(await scrapeCompany(env, company, trigger));
  }
  return { mode: "inline", companiesQueued: enabled.length, results };
}
