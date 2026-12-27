import { APP_CONFIG } from "../../config/app.config.ts";
import {
  CLASS_YEARS,
  CLEARANCE_LEVELS,
  DEGREE_LEVELS,
  EXPORT_CONTROLS,
  MAJOR_SLUGS,
  PAY_PERIODS,
  ROLE_TYPES,
  TERM_SEASONS,
  WORK_MODES,
} from "../../shared/enums.ts";
import { isOneOf, isRecord, parseJsonRecord, parseJsonStringArray } from "../../shared/json.ts";
import type { EnrichmentDbPatch } from "../../shared/types/deps.ts";
import type {
  ClassYear,
  ClefEnrichmentPatch,
  DegreeLevel,
  ExtractedJob,
  ExtractionProvenance,
  JobDetailRecord,
  MajorSlug,
  TermSeason,
} from "../../shared/types/domain.ts";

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
 * Determines whether a posting would benefit from Clef decision-model
 * enrichment (i.e., deterministic extraction left key fields ambiguous).
 */
export function needsClefEnrichment(job: ExtractedJob): boolean {
  return (
    job.workMode === "unspecified" ||
    job.clearanceLevel === "unspecified" ||
    job.usCitizenshipRequired === null ||
    job.roleType === "other"
  );
}

export function reconstructExtractedJob(
  record: JobDetailRecord,
  expectedContentHash?: string
): ExtractedJob {
  return {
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
}

export function buildEnrichmentDbPatch(
  job: ExtractedJob,
  patch: ClefEnrichmentPatch
): EnrichmentDbPatch | null {
  const provenance = { ...job.provenance };
  const result: EnrichmentDbPatch = { provenance };
  let changed = false;

  if (patch.isInternshipOrCoop && job.roleType === "other") {
    result.roleType = "internship";
    provenance["roleType"] = { source: "clef-flash", confidence: APP_CONFIG.ai.minConfidence };
    changed = true;
  }
  if (patch.workMode) {
    result.workMode = patch.workMode;
    provenance["workMode"] = { source: "clef-flash", confidence: APP_CONFIG.ai.minConfidence };
    changed = true;
  }
  if (patch.clearanceLevel) {
    result.clearanceLevel = patch.clearanceLevel;
    provenance["clearanceLevel"] = {
      source: "clef-flash",
      confidence: APP_CONFIG.ai.minConfidence,
    };
    changed = true;
  }
  if (patch.exportControl) {
    result.exportControl = patch.exportControl;
    provenance["exportControl"] = { source: "clef-flash", confidence: APP_CONFIG.ai.minConfidence };
    changed = true;
  }
  if (typeof patch.usCitizenshipRequired === "boolean") {
    result.usCitizenshipRequired = patch.usCitizenshipRequired;
    provenance["usCitizenshipRequired"] = {
      source: "clef-flash",
      confidence: APP_CONFIG.ai.minConfidence,
    };
    changed = true;
  }

  return changed ? result : null;
}
