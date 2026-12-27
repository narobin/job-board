import { asRecord, parseJsonRecord } from "../../shared/json.ts";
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

export function mergePreservedProvenance(extracted: ExtractedJob, previousMetaJson: string): void {
  const meta = parseJsonRecord(previousMetaJson);
  const outMeta = extracted.provenance as Record<string, unknown>;
  if (meta["detailPending"] === true) outMeta["detailPending"] = true;
  for (const key of PRESERVED_META_KEYS) {
    if (meta[key] !== undefined) outMeta[key] = meta[key];
  }
}
