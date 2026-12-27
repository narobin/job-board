import type { AppConfig } from "../shared/config.ts";
import type { AiEnricher, JobReadRepo, JobWriteRepo } from "../shared/types/deps.ts";
import { buildEnrichmentDbPatch, reconstructExtractedJob } from "../steps/enrich/job.ts";

export interface EnrichJobDeps {
  config: Pick<AppConfig["ai"], "enabled" | "minConfidence">;
  jobsRead: Pick<JobReadRepo, "getDetailById">;
  jobsWrite: Pick<JobWriteRepo, "applyEnrichmentPatch">;
  ai: AiEnricher;
}

export interface EnrichJobResult {
  updated: boolean;
  reason?: string;
  rawAnswers?: Record<string, unknown>;
}

export async function enrichJobById(
  deps: EnrichJobDeps,
  jobId: number,
  expectedContentHash?: string
): Promise<EnrichJobResult> {
  if (!deps.config.enabled) {
    return { updated: false, reason: "ai_disabled" };
  }
  if (!deps.ai.isAvailable) {
    return { updated: false, reason: "ai_binding_missing" };
  }

  const record = await deps.jobsRead.getDetailById(jobId);
  if (!record) return { updated: false, reason: "job_not_found" };
  if (expectedContentHash && record.external_id === "") {
    return { updated: false, reason: "invalid_job" };
  }

  const job = reconstructExtractedJob(record, expectedContentHash);
  const patch = await deps.ai.enrich(job);
  const dbPatch = buildEnrichmentDbPatch(job, patch, deps.config.minConfidence);

  if (!dbPatch) {
    return { updated: false, reason: "no_high_confidence_updates", rawAnswers: patch.rawAnswers };
  }

  await deps.jobsWrite.applyEnrichmentPatch(jobId, dbPatch);
  return { updated: true, rawAnswers: patch.rawAnswers };
}
