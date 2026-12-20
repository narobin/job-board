import { APP_CONFIG } from "../config/app.config.ts";
import { getJobDetailById } from "../db/jobs.ts";
import { runClefEnrichment } from "../extract/clef.ts";
import type { ExtractedJob } from "../types/domain.ts";
import type { AppEnv, EnrichQueueMessage } from "../types/env.ts";

/**
 * Enriches a single D1 job row using Cloudflare Workers AI Clef decision model.
 * No-ops safely unless `APP_CONFIG.ai.enabled` is true and `env.AI` is bound.
 */
export async function enrichJobById(
  env: AppEnv,
  jobId: number,
  expectedContentHash?: string
): Promise<{ updated: boolean; reason?: string; rawAnswers?: Record<string, unknown> }> {
  if (!APP_CONFIG.ai.enabled) {
    return { updated: false, reason: "ai_disabled" };
  }
  if (!env.AI) {
    return { updated: false, reason: "ai_binding_missing" };
  }

  const record = await getJobDetailById(env.DB, jobId);
  if (!record) return { updated: false, reason: "job_not_found" };
  if (expectedContentHash && record.external_id === "") {
    return { updated: false, reason: "invalid_job" };
  }

  const job: ExtractedJob = {
    externalId: record.external_id,
    title: record.title,
    department: record.department,
    sourceUrl: record.source_url,
    applyUrl: record.apply_url,
    roleType: record.role_type as ExtractedJob["roleType"],
    workMode: record.work_mode as ExtractedJob["workMode"],
    payMin: record.pay_min,
    payMax: record.pay_max,
    payCurrency: record.pay_currency,
    payPeriod: (record.pay_period ?? "unspecified") as ExtractedJob["payPeriod"],
    usCitizenshipRequired:
      record.us_citizenship_required === null
        ? null
        : record.us_citizenship_required === 1,
    exportControl: record.export_control as ExtractedJob["exportControl"],
    clearanceLevel: record.clearance_level as ExtractedJob["clearanceLevel"],
    gradYearMin: record.grad_year_min,
    gradYearMax: record.grad_year_max,
    classYears: JSON.parse(record.class_years_json || "[]"),
    degreeLevels: record.degrees as ExtractedJob["degreeLevels"],
    majors: record.majors as ExtractedJob["majors"],
    terms: record.terms as ExtractedJob["terms"],
    skills: JSON.parse(record.skills_json || "[]"),
    locations: record.locations.map((l) => ({
      canonicalKey: l.canonical_key,
      city: l.city,
      state: l.state,
      country: l.country,
      metroArea: l.metro_area,
      displayName: l.display_name,
      isUs: true,
      isRemote: l.is_remote === 1,
      raw: l.location_raw,
    })),
    isUs: true,
    descriptionText: record.description_text,
    qualificationsText: record.qualifications_text,
    summarySnippet: record.summary_snippet,
    postedAt: record.posted_at,
    expiresAt: record.expires_at,
    contentHash: expectedContentHash ?? "",
    provenance: JSON.parse(record.extraction_meta_json || "{}"),
  };

  const patch = await runClefEnrichment(env.AI, job);
  const updates: string[] = [];
  const params: unknown[] = [];
  const meta = { ...job.provenance };

  if (patch.isInternshipOrCoop && job.roleType === "other") {
    updates.push("role_type = ?");
    params.push("internship");
    meta["roleType"] = { source: "clef-flash", confidence: APP_CONFIG.ai.minConfidence };
  }
  if (patch.workMode) {
    updates.push("work_mode = ?");
    params.push(patch.workMode);
    meta["workMode"] = { source: "clef-flash", confidence: APP_CONFIG.ai.minConfidence };
  }
  if (patch.clearanceLevel) {
    updates.push("clearance_level = ?");
    params.push(patch.clearanceLevel);
    meta["clearanceLevel"] = { source: "clef-flash", confidence: APP_CONFIG.ai.minConfidence };
  }
  if (patch.exportControl) {
    updates.push("export_control = ?");
    params.push(patch.exportControl);
    meta["exportControl"] = { source: "clef-flash", confidence: APP_CONFIG.ai.minConfidence };
  }
  if (typeof patch.usCitizenshipRequired === "boolean") {
    updates.push("us_citizenship_required = ?");
    params.push(patch.usCitizenshipRequired ? 1 : 0);
    meta["usCitizenshipRequired"] = { source: "clef-flash", confidence: APP_CONFIG.ai.minConfidence };
  }

  if (updates.length === 0) {
    return { updated: false, reason: "no_high_confidence_updates", rawAnswers: patch.rawAnswers };
  }

  updates.push("extraction_meta_json = ?");
  params.push(JSON.stringify(meta));
  params.push(jobId);

  await env.DB.prepare(`UPDATE jobs SET ${updates.join(", ")} WHERE id = ?`)
    .bind(...params)
    .run();

  return { updated: true, rawAnswers: patch.rawAnswers };
}

export async function handleEnrichQueueMessage(
  env: AppEnv,
  message: EnrichQueueMessage
): Promise<void> {
  await enrichJobById(env, message.jobId, message.contentHash);
}
