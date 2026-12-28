import { createLogger } from "../adapters/runtime.ts";
import { isD1QuotaError } from "../shared/errors.ts";
import { enqueueClefBackfill } from "../workflows/backfill-enrich.ts";
import { triggerAllScrapes } from "../workflows/trigger-scrapes.ts";
import { createBackfillDeps, createTriggerDeps, type WorkerEnv } from "./deps.ts";

export function scheduled(
  controller: ScheduledController,
  env: WorkerEnv,
  ctx: ExecutionContext
): void {
  const log = createLogger({ component: "scheduled", cron: controller.cron });
  log.info("scheduled scrape started");

  ctx.waitUntil(
    (async () => {
      try {
        const res = await triggerAllScrapes(createTriggerDeps(env), "cron", { inline: false });
        log.info("scheduled scrape dispatched", { ...res });
      } catch (err: unknown) {
        const quotaKind = isD1QuotaError(err);
        if (quotaKind) {
          log.error("D1 daily quota exceeded; skipping scheduled dispatch", {
            quotaKind,
            error: err instanceof Error ? err.message : String(err),
          });
          return;
        }
        log.error("scheduled scrape dispatch failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      }

      try {
        const backfill = await enqueueClefBackfill(createBackfillDeps(env));
        log.info("scheduled clef backfill finished", { ...backfill });
      } catch (err: unknown) {
        const quotaKind = isD1QuotaError(err);
        if (quotaKind) {
          log.error("D1 daily quota exceeded; skipping clef backfill", {
            quotaKind,
            error: err instanceof Error ? err.message : String(err),
          });
          return;
        }
        log.error("scheduled clef backfill failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })()
  );
}
