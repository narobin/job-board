import type { AppConfig } from "../../shared/config.ts";
import type { QueueProducers } from "../../shared/types/deps.ts";
import type { EnrichQueueMessage, ScrapeQueueMessage } from "../../shared/types/queues.ts";

export function createQueueProducers(
  scrapeQueue: Queue<ScrapeQueueMessage> | undefined,
  enrichQueue: Queue<EnrichQueueMessage> | undefined,
  config: AppConfig["queues"]
): QueueProducers {
  return {
    hasScrapeQueue: Boolean(scrapeQueue),
    hasEnrichQueue: Boolean(enrichQueue),
    async sendScrapeBatch(messages: ScrapeQueueMessage[]): Promise<void> {
      if (!scrapeQueue) return;
      const wrapped = messages.map((body) => ({ body }));
      for (let i = 0; i < wrapped.length; i += config.maxBatchSend) {
        await scrapeQueue.sendBatch(wrapped.slice(i, i + config.maxBatchSend));
      }
    },
    async sendEnrich(message: EnrichQueueMessage): Promise<void> {
      if (!enrichQueue) return;
      await enrichQueue.send(message);
    },
  };
}
