import type { AppConfig } from "../../shared/config.ts";
import type { QueueProducers, ScrapeQueueDispatch } from "../../shared/types/deps.ts";
import type { EnrichQueueMessage, ScrapeQueueMessage } from "../../shared/types/queues.ts";

export function createQueueProducers(
  scrapeQueue: Queue<ScrapeQueueMessage> | undefined,
  enrichQueue: Queue<EnrichQueueMessage> | undefined,
  config: AppConfig["queues"]
): QueueProducers {
  return {
    hasScrapeQueue: Boolean(scrapeQueue),
    hasEnrichQueue: Boolean(enrichQueue),
    async sendScrapeBatch(
      messages: Array<ScrapeQueueMessage | ScrapeQueueDispatch>
    ): Promise<void> {
      if (!scrapeQueue) return;
      const wrapped: MessageSendRequest<ScrapeQueueMessage>[] = messages.map((msg) => {
        if ("body" in msg) {
          return msg.delaySeconds !== undefined && msg.delaySeconds > 0
            ? { body: msg.body, delaySeconds: msg.delaySeconds }
            : { body: msg.body };
        }
        return { body: msg };
      });
      for (let i = 0; i < wrapped.length; i += config.maxBatchSend) {
        await scrapeQueue.sendBatch(wrapped.slice(i, i + config.maxBatchSend));
      }
    },
    async sendEnrichBatch(messages: EnrichQueueMessage[]): Promise<void> {
      if (!enrichQueue || messages.length === 0) return;
      const wrapped: MessageSendRequest<EnrichQueueMessage>[] = messages.map((body) => ({ body }));
      for (let i = 0; i < wrapped.length; i += config.maxBatchSend) {
        await enrichQueue.sendBatch(wrapped.slice(i, i + config.maxBatchSend));
      }
    },
  };
}
