import { APP_CONFIG } from "../config/app.config.ts";
import { getJobDetailById } from "../db/jobs.ts";
import { runClefEnrichment } from "../extract/clef.ts";
import type {
  ClassYear,
  DegreeLevel,
  ExtractedJob,
  ExtractionProvenance,
  MajorSlug,
  TermSeason,
} from "../types/domain.ts";
import type { AppEnv, EnrichQueueMessage } from "../types/env.ts";
import { isOneOf, isRecord, parseJsonRecord, parseJsonStringArray } from "../utils/json.ts";

const CLASS_YEARS: readonly ClassYear[] = ["freshman", "sophomore", "junior", "senior", "grad"];
const ROLE_TYPES: readonly ExtractedJob["roleType"][] = [
  "internship",
  "coop",
  "fellowship",
  "rotational",
  "new_grad",
  "full_time",
  "part_time",
  "contract",
  "other",
];
const WORK_MODES: readonly ExtractedJob["workMode"][] = [
  "onsite",
  "hybrid",
  "remote",
  "unspecified",
];
const PAY_PERIODS: readonly ExtractedJob["payPeriod"][] = [
  "hourly",
  "monthly",
  "annual",
  "unspecified",
];
const EXPORT_CONTROLS: readonly ExtractedJob["exportControl"][] = [
  "none",
  "itar",
  "ear",
  "us_person",
  "unspecified",
];
const CLEARANCE_LEVELS: readonly ExtractedJob["clearanceLevel"][] = [
  "none",
  "public_trust",
  "secret",
  "top_secret",
  "ts_sci",
  "eligible",
  "unspecified",
];
const DEGREE_LEVELS: readonly DegreeLevel[] = ["associate", "bachelors", "masters", "phd"];
const MAJOR_SLUGS: readonly MajorSlug[] = [
  "aerospace",
  "mechanical",
  "electrical",
  "computer_science",
  "software",
  "systems",
  "materials",
  "manufacturing",
  "industrial",
  "chemical",
  "physics",
  "math",
  "robotics",
  "civil",
  "other",
];
const TERM_SEASONS: readonly TermSeason[] = ["summer", "fall", "spring", "winter", "year_round"];
const PROV_SOURCES: readonly ExtractionProvenance["source"][] = [
  "ats",
  "jsonld",
  "regex",
  "clef-flash",
];

function parseProvenance(raw: string): Record<string, ExtractionProvenance> {
  const parsed = parseJsonRecord(raw);
  const out: Record<string, ExtractionProvenance> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!isRecord(value)) continue;
    const source = typeof value["source"] === "string" ? value["source"] : undefined;
    const confidence = typeof value["confidence"] === "number" ? value["confidence"] : undefined;
    if (isOneOf(PROV_SOURCES, source) && confidence !== undefined) {
      out[key] = { source, confidence };
    }
  }
  return out;
}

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
    roleType: isOneOf(ROLE_TYPES, record.role_type) ? record.role_type : "other",
    workMode: isOneOf(WORK_MODES, record.work_mode) ? record.work_mode : "unspecified",
    payMin: record.pay_min,
    payMax: record.pay_max,
    payCurrency: record.pay_currency,
    payPeriod: isOneOf(PAY_PERIODS, record.pay_period) ? record.pay_period : "unspecified",
    usCitizenshipRequired:
      record.us_citizenship_required === null ? null : record.us_citizenship_required === 1,
    exportControl: isOneOf(EXPORT_CONTROLS, record.export_control)
      ? record.export_control
      : "unspecified",
    clearanceLevel: isOneOf(CLEARANCE_LEVELS, record.clearance_level)
      ? record.clearance_level
      : "unspecified",
    gradYearMin: record.grad_year_min,
    gradYearMax: record.grad_year_max,
    classYears: parseJsonStringArray(record.class_years_json).filter((y): y is ClassYear =>
      isOneOf(CLASS_YEARS, y)
    ),
    degreeLevels: record.degrees.filter((d): d is DegreeLevel => isOneOf(DEGREE_LEVELS, d)),
    majors: record.majors.filter((m): m is MajorSlug => isOneOf(MAJOR_SLUGS, m)),
    terms: record.terms.filter((t): t is { term: TermSeason; year: number } =>
      isOneOf(TERM_SEASONS, t.term)
    ),
    skills: parseJsonStringArray(record.skills_json),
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
    provenance: parseProvenance(record.extraction_meta_json),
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
    meta["usCitizenshipRequired"] = {
      source: "clef-flash",
      confidence: APP_CONFIG.ai.minConfidence,
    };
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
