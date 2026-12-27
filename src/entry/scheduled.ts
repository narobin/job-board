import { createLogger } from "../adapters/runtime.ts";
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
    triggerAllScrapes(createTriggerDeps(env), "cron", { inline: false }).then((res) => {
      log.info("scheduled scrape dispatched", { ...res });
      return res;
    })
  );
}
