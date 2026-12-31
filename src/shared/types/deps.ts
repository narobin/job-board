import type {
  CompanyConfig,
  CompanyDirectoryRow,
  CompanyLocationRow,
  CompanySummary,
} from "./company.ts";
import type {
  BackfillCandidateRow,
  ClearanceLevel,
  ClefEnrichmentPatch,
  EnrichmentCandidateRecord,
  ExistingJobState,
  ExportControl,
  ExtractedJob,
  JobDetailRecord,
  ListJobsResult,
  NormalizedLocation,
  RawJobDetail,
  RawJobSummary,
  ReparseCandidateRow,
  RoleType,
  SearchFacets,
  SearchFilters,
  SearchResult,
  StoredRawPayload,
  WorkMode,
} from "./domain.ts";
import type { EnrichQueueMessage, ScrapeQueueMessage } from "./queues.ts";
import type { FinishScrapeRunInput, ScrapeRunRow, ScrapeRunStatus, ScrapeTrigger } from "./runs.ts";

export interface Clock {
  nowMs(): number;
  nowIso(): string;
}

export interface Logger {
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

export interface CompanyRepo {
  getConfig(slug: string): Promise<CompanyConfig | null>;
  listEnabledConfigs(): Promise<CompanyConfig[]>;
  listDirectory(query?: {
    q?: string | undefined;
    sector?: string | undefined;
  }): Promise<CompanyDirectoryRow[]>;
  getDirectoryRow(slug: string): Promise<CompanyDirectoryRow | null>;
  getSummary(slug: string): Promise<CompanySummary | null>;
  listAllSectors(): Promise<string[]>;
  listLocations(slug: string): Promise<CompanyLocationRow[]>;
  updateScrapeStatus(
    slug: string,
    status: Exclude<ScrapeRunStatus, "running">,
    jobCount: number | null,
    errorMessage: string | null,
    nowIso: string
  ): Promise<void>;
}

export interface JobReadRepo {
  getCompanyJobsMap(slug: string): Promise<Map<string, ExistingJobState>>;
  listReparseCandidates(slug: string): Promise<ReparseCandidateRow[]>;
  listBackfillCandidates(limit: number, promptVersion: number): Promise<BackfillCandidateRow[]>;
  search(filters: SearchFilters): Promise<SearchResult>;
  getFacets(
    filters?: Pick<SearchFilters, "roleTypes" | "allRoles" | "includeArchived">,
    options?: { mode?: "all" | "ui" | undefined; includeOhioMetros?: boolean | undefined }
  ): Promise<SearchFacets>;
  getDetailById(id: number): Promise<JobDetailRecord | null>;
  getEnrichmentRecordById(id: number): Promise<EnrichmentCandidateRecord | null>;
}

export interface UpsertJobInput {
  companySlug: string;
  companyName: string;
  job: ExtractedJob;
  r2Key: string | null;
  seenAt: string;
  existingId?: number | undefined;
  locationIdCache?: Map<string, number> | undefined;
}

export interface ArchiveMissedResult {
  archivedCount: number;
  r2KeysToDelete: string[];
}

export interface EnrichmentDbPatch {
  roleType?: RoleType | undefined;
  workMode?: WorkMode | undefined;
  clearanceLevel?: ClearanceLevel | undefined;
  exportControl?: ExportControl | undefined;
  usCitizenshipRequired?: boolean | undefined;
  extractionMeta: Record<string, unknown>;
  companySlug?: string | undefined;
  updatedAt?: string | undefined;
  deferRollup?: boolean | undefined;
}

export interface UpsertJobResult {
  jobId: number;
  isNew: boolean;
  locationIds: number[];
}

export interface JobWriteRepo {
  warmLocations(locations: NormalizedLocation[], cache: Map<string, number>): Promise<void>;
  upsertExtracted(input: UpsertJobInput): Promise<UpsertJobResult>;
  upsertBatch(inputs: UpsertJobInput[], cache: Map<string, number>): Promise<UpsertJobResult[]>;
  touchUnchanged(ids: number[], seenAt: string): Promise<number>;
  touchDetailMetadata(id: number, extractionMeta: Record<string, unknown>): Promise<void>;
  markDetailFetchFailure(
    id: number,
    seenAt: string,
    extractionMeta: Record<string, unknown>
  ): Promise<void>;
  recordCompanyLocations(
    companySlug: string,
    locationIds: number[],
    seenAt: string
  ): Promise<number>;
  refreshCompanyRollups(companySlug: string, nowIso: string): Promise<{ changed: boolean }>;
  bumpDataVersion(nowIso: string): Promise<void>;
  applyMissedRuns(
    companySlug: string,
    seenExternalIds: Set<string>,
    threshold: number,
    nowIso: string,
    existingJobs?: ExistingJobState[]
  ): Promise<ArchiveMissedResult>;
  applyEnrichmentPatch(jobId: number, patch: EnrichmentDbPatch): Promise<void>;
}

export interface RunRepo {
  create(companySlug: string, trigger: ScrapeTrigger, startedAt: string): Promise<number>;
  finish(runId: number, summary: FinishScrapeRunInput, finishedAt: string): Promise<void>;
  reapStale(maxAgeMinutes: number, nowMs: number, nowIso: string): Promise<number>;
  listRecent(limit: number): Promise<ScrapeRunRow[]>;
}

export interface RawPayloadStore {
  put(payload: StoredRawPayload): Promise<string | null>;
  get(key: string): Promise<StoredRawPayload | null>;
  deleteMany(keys: string[]): Promise<void>;
}

export interface ScrapeQueueDispatch {
  body: ScrapeQueueMessage;
  delaySeconds?: number | undefined;
}

export interface QueueProducers {
  hasScrapeQueue: boolean;
  hasEnrichQueue: boolean;
  sendScrapeBatch(messages: Array<ScrapeQueueMessage | ScrapeQueueDispatch>): Promise<void>;
  sendEnrichBatch(messages: EnrichQueueMessage[]): Promise<void>;
}

export interface AtsClient {
  listJobs(company: CompanyConfig): Promise<ListJobsResult>;
  needsExternalDetail(company: CompanyConfig): boolean;
  hasDetailFetcher(company: CompanyConfig): boolean;
  fetchJobDetail(company: CompanyConfig, summary: RawJobSummary): Promise<RawJobDetail>;
  parseRawPayload(
    company: CompanyConfig,
    summary: RawJobSummary,
    rawSummary: Record<string, unknown>,
    rawDetail: Record<string, unknown>
  ): RawJobDetail;
}

export interface AiEnricher {
  isAvailable: boolean;
  enrich(job: ExtractedJob): Promise<ClefEnrichmentPatch>;
}

export type ConcurrencyRunner = <T>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<void>
) => Promise<void>;
