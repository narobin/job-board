import { createLogger } from "../adapters/runtime.ts";
import { isD1QuotaError } from "../shared/errors.ts";
import { triggerAllScrapes } from "../workflows/trigger-scrapes.ts";
import { createTriggerDeps, type WorkerEnv } from "./deps.ts";

export function scheduled(
  controller: ScheduledController,
  env: WorkerEnv,
  ctx: ExecutionContext
): void {
  const log = createLogger({ component: "scheduled", cron: controller.cron });
  log.info("scheduled scrape started");

  ctx.waitUntil(
    triggerAllScrapes(createTriggerDeps(env), "cron", { inline: false })
      .then((res) => {
        log.info("scheduled scrape dispatched", { ...res });
        return res;
      })
      .catch((err: unknown) => {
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
      })
  );
}
