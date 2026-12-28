import { CLEARANCE_LEVELS, EXPORT_CONTROLS, ROLE_TYPES, WORK_MODES } from "../../shared/enums.ts";
import { asRecord, isOneOf, isRecord, parseJsonRecord } from "../../shared/json.ts";
import type { CompanyConfig } from "../../shared/types/company.ts";
import type { AtsClient } from "../../shared/types/deps.ts";
import type {
  ExtractedJob,
  RawJobDetail,
  RawJobSummary,
  ReparseCandidateRow,
  StoredRawPayload,
} from "../../shared/types/domain.ts";

const PRESERVED_META_KEYS = [
  "detailGone",
  "detailAttempts",
  "detailFetchedAt",
  "sourceUpdatedAt",
  "rawFp",
] as const;

export function buildDetailFromStoredPayload(
  ats: AtsClient,
  company: CompanyConfig,
  row: ReparseCandidateRow,
  payload: StoredRawPayload
): RawJobDetail | null {
  const rawSummary = asRecord(payload.summary);
  const rawDetail = asRecord(payload.detail);
  if (rawSummary["truncated"] === true || rawDetail["truncated"] === true) {
    return null;
  }

  const baseSummary: RawJobSummary = {
    externalId: row.external_id,
    title: row.title,
    department: row.department ?? undefined,
    sourceUrl: row.source_url,
    applyUrl: row.apply_url ?? row.source_url,
    locationHints: row.locations_text ? row.locations_text.split(" • ") : [],
    postedAt: row.posted_at ?? undefined,
    expiresAt: row.expires_at ?? undefined,
    raw: rawSummary,
  };

  return ats.parseRawPayload(company, baseSummary, rawSummary, rawDetail);
}

function isClefProvenance(value: unknown): boolean {
  return isRecord(value) && value["source"] === "clef-flash";
}

export function mergePreservedProvenance(
  extracted: ExtractedJob,
  previousMetaJson: string,
  previousRow?: Pick<
    ReparseCandidateRow,
    "role_type" | "work_mode" | "clearance_level" | "export_control" | "us_citizenship_required"
  >
): void {
  const meta = parseJsonRecord(previousMetaJson);
  const outMeta = extracted.provenance as Record<string, unknown>;
  if (meta["detailPending"] === true) outMeta["detailPending"] = true;
  for (const key of PRESERVED_META_KEYS) {
    if (meta[key] !== undefined) outMeta[key] = meta[key];
  }
  if (meta["clefAttemptedHash"] === extracted.contentHash) {
    outMeta["clefAttemptedHash"] = meta["clefAttemptedHash"];
    if (meta["clefVersion"] !== undefined) outMeta["clefVersion"] = meta["clefVersion"];
  }

  if (!previousRow) return;

  if (
    extracted.roleType === "other" &&
    isClefProvenance(meta["roleType"]) &&
    isOneOf(ROLE_TYPES, previousRow.role_type) &&
    previousRow.role_type !== "other"
  ) {
    extracted.roleType = previousRow.role_type;
    outMeta["roleType"] = meta["roleType"];
  }
  if (
    extracted.workMode === "unspecified" &&
    isClefProvenance(meta["workMode"]) &&
    isOneOf(WORK_MODES, previousRow.work_mode) &&
    previousRow.work_mode !== "unspecified"
  ) {
    extracted.workMode = previousRow.work_mode;
    outMeta["workMode"] = meta["workMode"];
  }
  if (
    extracted.clearanceLevel === "unspecified" &&
    isClefProvenance(meta["clearanceLevel"]) &&
    isOneOf(CLEARANCE_LEVELS, previousRow.clearance_level) &&
    previousRow.clearance_level !== "unspecified"
  ) {
    extracted.clearanceLevel = previousRow.clearance_level;
    outMeta["clearanceLevel"] = meta["clearanceLevel"];
  }
  if (
    extracted.exportControl === "unspecified" &&
    isClefProvenance(meta["exportControl"]) &&
    isOneOf(EXPORT_CONTROLS, previousRow.export_control) &&
    previousRow.export_control !== "unspecified"
  ) {
    extracted.exportControl = previousRow.export_control;
    outMeta["exportControl"] = meta["exportControl"];
  }
  if (
    extracted.usCitizenshipRequired === null &&
    isClefProvenance(meta["usCitizenshipRequired"]) &&
    previousRow.us_citizenship_required !== null
  ) {
    extracted.usCitizenshipRequired = previousRow.us_citizenship_required === 1;
    outMeta["usCitizenshipRequired"] = meta["usCitizenshipRequired"];
  }
}
