import type { ScrapeConfig } from "../../shared/config.ts";
import { normalizePostedDate } from "../../shared/dates.ts";
import { parseJsonRecord } from "../../shared/json.ts";
import { normalizeLocations } from "../../shared/locations.ts";
import type { CompanyConfig } from "../../shared/types/company.ts";
import type { AtsClient } from "../../shared/types/deps.ts";
import type {
  ExistingJobState,
  ListJobsResult,
  NormalizedLocation,
  RawJobSummary,
} from "../../shared/types/domain.ts";

const EARLY_CAREER_TITLE_RE =
  /\b(intern|internship|co-?op|fellow|fellowship|student|trainee|university\s+grad|new\s+grad|rotational|pathways)\b/i;

interface ParsedDetailMeta {
  detailPending: boolean;
  detailGone: boolean;
  detailAttempts: number;
  detailFetchedAt: string | null;
  sourceUpdatedAt: string | null;
  rawFp: string | undefined;
}

export type HydrationNeed = "unseen" | "pending" | "changed" | "stale" | "skip";

export interface ScrapeCandidate {
  summary: RawJobSummary;
  score: number;
  need: HydrationNeed;
  existing: ExistingJobState | undefined;
  existingMeta: ParsedDetailMeta;
  normalizedLocations?: NormalizedLocation[] | undefined;
}

export interface ScrapeCounters {
  seenCount: number;
  usCount: number;
  insertedCount: number;
  updatedCount: number;
  unchangedCount: number;
  rawSkippedCount: number;
  archivedCount: number;
  pendingDetailsCount: number;
  filteredNonUsCount: number;
  unknownLocationCount: number;
  detailErrorsCount: number;
  teaserFallbackCount: number;
  refreshedCount: number;
}

export function createScrapeCounters(): ScrapeCounters {
  return {
    seenCount: 0,
    usCount: 0,
    insertedCount: 0,
    updatedCount: 0,
    unchangedCount: 0,
    rawSkippedCount: 0,
    archivedCount: 0,
    pendingDetailsCount: 0,
    filteredNonUsCount: 0,
    unknownLocationCount: 0,
    detailErrorsCount: 0,
    teaserFallbackCount: 0,
    refreshedCount: 0,
  };
}

export function assertSupportedFetchMode(company: CompanyConfig): void {
  if (company.fetchMode === "browser") {
    throw new Error(`Browser rendering mode is deferred for v1 MVP (company: ${company.slug})`);
  }
}

export async function fetchCappedListing(
  ats: AtsClient,
  company: CompanyConfig,
  maxJobsPerCompany: number
): Promise<{ jobs: RawJobSummary[]; truncated: boolean; truncationReason: string | undefined }> {
  const listResult: ListJobsResult = await ats.listJobs(company);
  let truncated = Boolean(listResult.truncated);
  let truncationReason = listResult.truncationReason;
  let jobs = listResult.jobs;

  if (jobs.length > maxJobsPerCompany) {
    truncated = true;
    const capReason = `Reached maxJobsPerCompany (${maxJobsPerCompany}); received ${jobs.length}`;
    truncationReason = truncationReason ? `${truncationReason}; ${capReason}` : capReason;
    jobs = jobs.slice(0, maxJobsPerCompany);
  }

  return { jobs, truncated, truncationReason };
}

function parseDetailMeta(metaJson: string | undefined): ParsedDetailMeta {
  if (!metaJson) {
    return {
      detailPending: false,
      detailGone: false,
      detailAttempts: 0,
      detailFetchedAt: null,
      sourceUpdatedAt: null,
      rawFp: undefined,
    };
  }
  const rec = parseJsonRecord(metaJson);
  return {
    detailPending: rec["detailPending"] === true,
    detailGone: rec["detailGone"] === true,
    detailAttempts: typeof rec["detailAttempts"] === "number" ? rec["detailAttempts"] : 0,
    detailFetchedAt: typeof rec["detailFetchedAt"] === "string" ? rec["detailFetchedAt"] : null,
    sourceUpdatedAt: typeof rec["sourceUpdatedAt"] === "string" ? rec["sourceUpdatedAt"] : null,
    rawFp: typeof rec["rawFp"] === "string" ? rec["rawFp"] : undefined,
  };
}

function hasSourceTimestampChanged(
  summaryUpdatedAt: string | undefined,
  prevSourceUpdatedAt: string | null
): boolean {
  if (!summaryUpdatedAt || !prevSourceUpdatedAt) return false;
  const nextIso = normalizePostedDate(summaryUpdatedAt);
  if (!nextIso) return false;
  const nextMs = Date.parse(nextIso);
  const prevMs = Date.parse(prevSourceUpdatedAt);
  return Number.isFinite(nextMs) && Number.isFinite(prevMs) && nextMs > prevMs;
}

function isDetailStale(detailFetchedAt: string | null, nowMs: number, ttlDays: number): boolean {
  if (!detailFetchedAt) return true;
  const fetchedMs = Date.parse(detailFetchedAt);
  if (Number.isNaN(fetchedMs)) return true;
  return nowMs - fetchedMs >= ttlDays * 86_400_000;
}

function classifyHydrationNeed(
  summary: RawJobSummary,
  existing: ExistingJobState | undefined,
  existingMeta: ParsedDetailMeta,
  needsExternalDetail: boolean,
  nowMs: number,
  config: Pick<ScrapeConfig["ingest"], "maxDetailRetryAttempts" | "detailRefreshDays">
): HydrationNeed {
  if (!existing || existing.status !== "active") return "unseen";
  if (!needsExternalDetail) return "skip";
  if (existingMeta.detailGone) return "skip";
  if (hasSourceTimestampChanged(summary.updatedAt, existingMeta.sourceUpdatedAt)) return "changed";
  if (existingMeta.detailPending) {
    if (existingMeta.detailAttempts >= config.maxDetailRetryAttempts) return "skip";
    return "pending";
  }
  if (isDetailStale(existingMeta.detailFetchedAt, nowMs, config.detailRefreshDays)) {
    return "stale";
  }
  return "skip";
}

/**
 * Cheap deterministic FNV-1a fingerprint over raw summary fields so unchanged
 * postings on inline-detail boards skip HTML stripping, regexes, and R2 writes.
 */
export function computeRawFingerprint(summary: RawJobSummary): string {
  const input = JSON.stringify({
    t: summary.title,
    d: summary.department,
    l: summary.locationHints,
    e: summary.employmentType,
    w: summary.workModeHint,
    r: summary.raw,
  });
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}-${input.length.toString(36)}`;
}

export interface CandidatePlan {
  candidates: ScrapeCandidate[];
  staleCandidates: number;
  primaryCandidates: number;
}

export function prioritizeCandidates(
  summaries: RawJobSummary[],
  existingMap: Map<string, ExistingJobState>,
  needsExternalDetail: boolean,
  startedMs: number,
  counters: ScrapeCounters,
  config: Pick<ScrapeConfig["ingest"], "maxDetailRetryAttempts" | "detailRefreshDays">
): CandidatePlan {
  const candidates: ScrapeCandidate[] = [];
  let staleCandidates = 0;
  let primaryCandidates = 0;

  for (const summary of summaries) {
    let isOhio = false;
    let normalizedLocations: NormalizedLocation[] | undefined;
    if (summary.locationHints && summary.locationHints.length > 0) {
      const locs = normalizeLocations(summary.locationHints);
      if (locs.length > 0) {
        normalizedLocations = locs;
        const hasUs = locs.some((l) => l.isUs);
        const hasUnknown = locs.some((l) => l.country === "UNKNOWN");
        if (!hasUs && !hasUnknown) {
          counters.filteredNonUsCount++;
          continue;
        }
        if (!hasUs && hasUnknown) {
          counters.unknownLocationCount++;
        }
        isOhio = locs.some((l) => l.state === "OH");
      }
    }

    const existing = existingMap.get(summary.externalId);
    const existingMeta = parseDetailMeta(existing?.extraction_meta_json);
    const need = classifyHydrationNeed(
      summary,
      existing,
      existingMeta,
      needsExternalDetail,
      startedMs,
      config
    );

    if (needsExternalDetail) {
      if (need === "stale") staleCandidates++;
      else if (need === "unseen" || need === "pending" || need === "changed") primaryCandidates++;
    }

    let score = 0;
    if (need === "unseen" || need === "pending") score += 100;
    else if (need === "changed") score += 80;
    else if (need === "stale") score += 20;
    if (isOhio) score += 50;
    if (EARLY_CAREER_TITLE_RE.test(summary.title)) score += 25;

    candidates.push({ summary, score, need, existing, existingMeta, normalizedLocations });
  }

  candidates.sort((a, b) => b.score - a.score);
  return { candidates, staleCandidates, primaryCandidates };
}

export interface DetailBudget {
  refreshBudget: number;
  primaryBudget: number;
  aiEnrichBudget: number;
}

export function allocateDetailBudget(
  plan: CandidatePlan,
  company: CompanyConfig,
  config: Pick<ScrapeConfig, "ingest" | "ai">,
  maxDetailsOverride?: number
): DetailBudget {
  const maxDetails =
    maxDetailsOverride ?? company.maxDetailFetches ?? config.ingest.maxDetailFetchesPerCompany;

  const desiredRefreshQuota =
    plan.staleCandidates > 0
      ? Math.min(
          plan.staleCandidates,
          Math.max(1, Math.floor(maxDetails * config.ingest.detailRefreshQuotaFraction))
        )
      : 0;
  const refreshBudget = Math.max(desiredRefreshQuota, maxDetails - plan.primaryCandidates);
  const primaryBudget = maxDetails - refreshBudget;
  return {
    refreshBudget,
    primaryBudget,
    aiEnrichBudget: config.ai.maxJobsPerRun,
  };
}
