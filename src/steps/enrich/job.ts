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
  EnrichmentCandidateRecord,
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
    job.exportControl === "unspecified" ||
    job.usCitizenshipRequired === null ||
    job.roleType === "other"
  );
}

export function isClefAttemptedForVersion(
  metaJson: string,
  contentHash: string,
  promptVersion: number
): boolean {
  if (!contentHash) return false;
  const meta = parseJsonRecord(metaJson);
  return meta["clefAttemptedHash"] === contentHash && meta["clefVersion"] === promptVersion;
}

export function reconstructExtractedJob(record: JobDetailRecord): ExtractedJob {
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
    contentHash: record.content_hash,
    provenance: parseProvenance(record.extraction_meta_json),
  };
}

export interface BuiltEnrichmentPatch {
  dbPatch: EnrichmentDbPatch;
  updatedFields: string[];
}

export function reconstructEnrichmentJob(record: EnrichmentCandidateRecord): ExtractedJob {
  const displayNames = record.locations_text
    ? record.locations_text
        .split(" • ")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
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
    gradYearMin: null,
    gradYearMax: null,
    classYears: [],
    degreeLevels: [],
    majors: [],
    terms: [],
    skills: [],
    locations: displayNames.map((displayName) => ({
      canonicalKey: displayName.toLowerCase(),
      city: null,
      state: null,
      country: "US",
      metroArea: null,
      displayName,
      isUs: true,
      isRemote: false,
      raw: displayName,
    })),
    isUs: true,
    descriptionText: record.description_text,
    qualificationsText: record.qualifications_text,
    summarySnippet: record.summary_snippet,
    postedAt: record.posted_at,
    expiresAt: record.expires_at,
    contentHash: record.content_hash,
    provenance: parseProvenance(record.extraction_meta_json),
  };
}

export function buildEnrichmentDbPatch(
  job: ExtractedJob,
  previousMetaJson: string,
  patch: ClefEnrichmentPatch,
  options: {
    minConfidence: number;
    promptVersion: number;
    companySlug: string;
    updatedAt: string;
    deferRollup?: boolean | undefined;
  }
): BuiltEnrichmentPatch {
  const extractionMeta: Record<string, unknown> = {
    ...parseJsonRecord(previousMetaJson),
    clefAttemptedHash: job.contentHash,
    clefVersion: options.promptVersion,
  };
  const dbPatch: EnrichmentDbPatch = {
    extractionMeta,
    companySlug: options.companySlug,
    updatedAt: options.updatedAt,
    ...(options.deferRollup ? { deferRollup: true } : {}),
  };
  const updatedFields: string[] = [];

  if (patch.roleType && job.roleType === "other") {
    dbPatch.roleType = patch.roleType;
    extractionMeta["roleType"] = {
      source: "clef-flash",
      confidence: patch.confidence?.roleType ?? options.minConfidence,
    };
    updatedFields.push("roleType");
  }
  if (patch.workMode && job.workMode === "unspecified") {
    dbPatch.workMode = patch.workMode;
    extractionMeta["workMode"] = {
      source: "clef-flash",
      confidence: patch.confidence?.workMode ?? options.minConfidence,
    };
    updatedFields.push("workMode");
  }
  if (patch.clearanceLevel && job.clearanceLevel === "unspecified") {
    dbPatch.clearanceLevel = patch.clearanceLevel;
    extractionMeta["clearanceLevel"] = {
      source: "clef-flash",
      confidence: patch.confidence?.clearanceLevel ?? options.minConfidence,
    };
    updatedFields.push("clearanceLevel");
  }
  if (patch.exportControl && job.exportControl === "unspecified") {
    dbPatch.exportControl = patch.exportControl;
    extractionMeta["exportControl"] = {
      source: "clef-flash",
      confidence: patch.confidence?.exportControl ?? options.minConfidence,
    };
    updatedFields.push("exportControl");
  }
  if (typeof patch.usCitizenshipRequired === "boolean" && job.usCitizenshipRequired === null) {
    dbPatch.usCitizenshipRequired = patch.usCitizenshipRequired;
    extractionMeta["usCitizenshipRequired"] = {
      source: "clef-flash",
      confidence: patch.confidence?.usCitizenshipRequired ?? options.minConfidence,
    };
    updatedFields.push("usCitizenshipRequired");
  }

  return { dbPatch, updatedFields };
}
