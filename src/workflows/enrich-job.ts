import type { AppConfig } from "../shared/config.ts";
import type { RoleType } from "../shared/enums.ts";
import type { AiEnricher, Clock, JobReadRepo, JobWriteRepo } from "../shared/types/deps.ts";
import {
  buildEnrichmentDbPatch,
  isClefAttemptedForVersion,
  needsClefEnrichment,
  reconstructExtractedJob,
} from "../steps/enrich/job.ts";

export interface EnrichJobDeps {
  config: Pick<AppConfig["ai"], "enabled" | "minConfidence" | "promptVersion"> & {
    readonly studentRoleTypes: readonly RoleType[];
  };
  jobsRead: Pick<JobReadRepo, "getDetailById">;
  jobsWrite: Pick<JobWriteRepo, "applyEnrichmentPatch">;
  ai: AiEnricher;
  clock: Clock;
}

export interface EnrichJobResult {
  updated: boolean;
  updatedFields: string[];
  reason?: string;
  rawAnswers?: Record<string, unknown>;
}

export async function enrichJobById(
  deps: EnrichJobDeps,
  jobId: number,
  expectedContentHash?: string,
  options?: { force?: boolean | undefined }
): Promise<EnrichJobResult> {
  if (!deps.config.enabled) {
    return { updated: false, updatedFields: [], reason: "ai_disabled" };
  }
  if (!deps.ai.isAvailable) {
    return { updated: false, updatedFields: [], reason: "ai_binding_missing" };
  }

  const record = await deps.jobsRead.getDetailById(jobId);
  if (!record) {
    return { updated: false, updatedFields: [], reason: "job_not_found" };
  }
  if (expectedContentHash && record.content_hash !== expectedContentHash) {
    return { updated: false, updatedFields: [], reason: "content_hash_mismatch" };
  }
  if (
    !options?.force &&
    isClefAttemptedForVersion(
      record.extraction_meta_json,
      record.content_hash,
      deps.config.promptVersion
    )
  ) {
    return { updated: false, updatedFields: [], reason: "already_attempted" };
  }

  const job = reconstructExtractedJob(record);
  if (!needsClefEnrichment(job, deps.config.studentRoleTypes)) {
    return { updated: false, updatedFields: [], reason: "no_ambiguous_fields" };
  }

  const patch = await deps.ai.enrich(job);
  const { dbPatch, updatedFields } = buildEnrichmentDbPatch(
    job,
    record.extraction_meta_json,
    patch,
    {
      minConfidence: deps.config.minConfidence,
      promptVersion: deps.config.promptVersion,
      companySlug: record.company_slug,
      updatedAt: deps.clock.nowIso(),
    }
  );

  await deps.jobsWrite.applyEnrichmentPatch(jobId, dbPatch);

  if (updatedFields.length === 0) {
    return {
      updated: false,
      updatedFields,
      reason: "no_high_confidence_updates",
      rawAnswers: patch.rawAnswers,
    };
  }

  return { updated: true, updatedFields, rawAnswers: patch.rawAnswers };
}
