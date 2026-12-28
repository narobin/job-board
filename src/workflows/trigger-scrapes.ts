import type { AppConfig } from "../shared/config.ts";
import type {
  Clock,
  CompanyRepo,
  QueueProducers,
  RunRepo,
  ScrapeQueueDispatch,
} from "../shared/types/deps.ts";
import type { ScrapeTrigger } from "../shared/types/runs.ts";
import {
  scrapeCompany,
  type ScrapeCompanyDeps,
  type ScrapeCompanyResult,
} from "./scrape-company.ts";

export interface TriggerScrapesDeps extends ScrapeCompanyDeps {
  config: AppConfig;
  companies: Pick<CompanyRepo, "listEnabledConfigs" | "updateScrapeStatus">;
  runs: Pick<RunRepo, "reapStale" | "create" | "finish">;
  queues: Pick<
    QueueProducers,
    "hasScrapeQueue" | "hasEnrichQueue" | "sendScrapeBatch" | "sendEnrichBatch"
  >;
  clock: Clock;
}

export interface TriggerScrapesResult {
  mode: "queue" | "inline";
  companiesQueued: number;
  reapedStaleRuns: number;
  results?: ScrapeCompanyResult[];
}

export async function triggerAllScrapes(
  deps: TriggerScrapesDeps,
  trigger: ScrapeTrigger,
  options?: { inline?: boolean }
): Promise<TriggerScrapesResult> {
  const reapedStaleRuns = await deps.runs.reapStale(
    deps.config.ingest.staleRunMinutes,
    deps.clock.nowMs(),
    deps.clock.nowIso()
  );
  const enabled = await deps.companies.listEnabledConfigs();

  if (!options?.inline && deps.queues.hasScrapeQueue) {
    const enqueuedAt = deps.clock.nowIso();
    let workdayIndex = 0;
    let eightfoldIndex = 0;
    let otherIndex = 0;
    const messages: ScrapeQueueDispatch[] = enabled.map((company) => {
      let delaySeconds = 0;
      if (company.adapter.type === "workday") {
        delaySeconds = workdayIndex * 20;
        workdayIndex++;
      } else if (company.adapter.type === "eightfold") {
        delaySeconds = eightfoldIndex * 30;
        eightfoldIndex++;
      } else {
        delaySeconds = (otherIndex % 10) * 5;
        otherIndex++;
      }
      return {
        body: {
          kind: "scrape_company",
          companySlug: company.slug,
          trigger: trigger === "reparse" ? "dev" : trigger,
          enqueuedAt,
        },
        delaySeconds,
      };
    });
    await deps.queues.sendScrapeBatch(messages);
    return { mode: "queue", companiesQueued: enabled.length, reapedStaleRuns };
  }

  const results: ScrapeCompanyResult[] = [];
  for (const company of enabled) {
    results.push(await scrapeCompany(deps, company, trigger));
  }
  return { mode: "inline", companiesQueued: enabled.length, reapedStaleRuns, results };
}
