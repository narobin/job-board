import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "job-board",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "./src/index.ts",
    previewUrls: true,

    observability: {
      enabled: true,
    },

    triggers: [
      triggers.scheduled({ schedule: "0 6 * * *" }),
      triggers.queue({
        name: "ohio-aero-scrape-queue",
        deadLetterQueue: "ohio-aero-scrape-dlq",
        maxBatchSize: 1,
        maxBatchTimeout: 5,
        maxRetries: 2,
      }),
      triggers.queue({
        name: "ohio-aero-scrape-dlq",
        maxBatchSize: 1,
        maxBatchTimeout: 10,
        maxRetries: 1,
      }),
      triggers.queue({
        name: "ohio-aero-enrich-queue",
        maxBatchSize: 5,
        maxBatchTimeout: 10,
        maxRetries: 2,
      }),
    ],

    env: {
      ENVIRONMENT: bindings.text(mode === "development" ? "development" : "production"),

      DB: bindings.d1({
        name: "ohio-aero-jobs-db",
      }),

      RAW_BUCKET: bindings.r2({
        name: "ohio-aero-jobs-raw",
      }),

      SCRAPE_QUEUE: bindings.queue({
        name: "ohio-aero-scrape-queue",
      }),

      ENRICH_QUEUE: bindings.queue({
        name: "ohio-aero-enrich-queue",
      }),

      // Enable Workers AI binding when APP_CONFIG.ai.enabled is flipped to true
      // AI: bindings.ai(),

      // Optional secrets for federal USAJobs adapter (configured via .dev.vars or Worker secrets)
      ...(mode === "development"
        ? {}
        : {
            USAJOBS_API_KEY: bindings.secret(),
            USAJOBS_USER_AGENT: bindings.secret(),
          }),
    },
  },
}));
