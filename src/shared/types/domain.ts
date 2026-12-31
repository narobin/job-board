import type {
  ClassYear,
  ClearanceLevel,
  DegreeLevel,
  ExportControl,
  MajorSlug,
  PayPeriod,
  RoleType,
  TermSeason,
  WorkMode,
} from "../enums.ts";

export type {
  ClassYear,
  ClearanceLevel,
  DegreeLevel,
  ExportControl,
  MajorSlug,
  PayPeriod,
  RoleType,
  TermSeason,
  WorkMode,
} from "../enums.ts";

export interface NormalizedLocation {
  canonicalKey: string;
  city: string | null;
  state: string | null;
  country: string;
  metroArea: string | null;
  displayName: string;
  isUs: boolean;
  isRemote: boolean;
  raw: string;
}

export interface ExtractedTerm {
  term: TermSeason;
  year: number; // 0 = unspecified
}

export interface ExtractionProvenance {
  source: "ats" | "jsonld" | "regex" | "clef-flash";
  confidence: number;
}

export interface ExtractedJob {
  externalId: string;
  title: string;
  department: string | null;
  sourceUrl: string;
  applyUrl: string | null;
  roleType: RoleType;
  workMode: WorkMode;
  payMin: number | null;
  payMax: number | null;
  payCurrency: string | null;
  payPeriod: PayPeriod;
  usCitizenshipRequired: boolean | null;
  exportControl: ExportControl;
  clearanceLevel: ClearanceLevel;
  gradYearMin: number | null;
  gradYearMax: number | null;
  classYears: ClassYear[];
  degreeLevels: DegreeLevel[];
  majors: MajorSlug[];
  terms: ExtractedTerm[];
  skills: string[];
  locations: NormalizedLocation[];
  isUs: boolean;
  descriptionText: string;
  qualificationsText: string;
  summarySnippet: string;
  postedAt: string | null;
  expiresAt: string | null;
  contentHash: string;
  provenance: Record<string, ExtractionProvenance>;
}

export interface RawJobSummary {
  externalId: string;
  sourceUrl: string;
  applyUrl?: string | undefined;
  title: string;
  department?: string | undefined;
  locationHints?: string[] | undefined;
  postedAt?: string | undefined;
  updatedAt?: string | undefined;
  expiresAt?: string | undefined;
  employmentType?: string | undefined;
  workModeHint?: string | undefined;
  raw: unknown;
}

export interface RawJobDetail extends RawJobSummary {
  descriptionHtml?: string | undefined;
  descriptionText?: string | undefined;
  qualificationsHtml?: string | undefined;
  qualificationsText?: string | undefined;
  payMin?: number | undefined;
  payMax?: number | undefined;
  payCurrency?: string | undefined;
  payPeriod?: PayPeriod | undefined;
  rawDetail?: unknown;
}

export interface ListJobsResult {
  jobs: RawJobSummary[];
  /** True if pagination stopped early (e.g. HTTP 429 or maxPages cap). */
  truncated?: boolean | undefined;
  truncationReason?: string | undefined;
}

export interface SearchFilters {
  q?: string | undefined;
  state?: string | undefined;
  metro?: string | undefined;
  company?: string | undefined;
  term?: TermSeason | undefined;
  termYear?: number | undefined;
  degree?: DegreeLevel | undefined;
  major?: MajorSlug | undefined;
  roleTypes?: RoleType[] | undefined;
  allRoles?: boolean | undefined;
  workMode?: WorkMode | undefined;
  clearance?: ClearanceLevel | undefined;
  citizenship?: "required" | "not_required" | "unspecified" | undefined;
  exportControl?: ExportControl | undefined;
  hasPay?: boolean | undefined;
  postedDays?: number | undefined;
  includeArchived?: boolean | undefined;
  sort?: "relevance" | "newest" | "pay" | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

export interface ExistingJobState {
  id: number;
  external_id: string;
  content_hash: string;
  status: "active" | "archived";
  r2_key: string | null;
  missed_runs: number;
  extraction_meta_json: string;
}

export interface JobListItem {
  id: number;
  company_slug: string;
  company_name: string;
  external_id: string;
  title: string;
  source_url: string;
  apply_url: string | null;
  status: "active" | "archived";
  role_type: string;
  work_mode: string;
  pay_min: number | null;
  pay_max: number | null;
  pay_currency: string | null;
  pay_period: string | null;
  us_citizenship_required: number | null;
  export_control: string;
  clearance_level: string;
  locations_text: string;
  majors_text: string;
  terms_text: string;
  skills_json: string;
  summary_snippet: string;
  posted_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
  archived_at: string | null;
  has_ohio: number;
  highlighted_snippet?: string | null;
}

export interface JobDetailRecord extends JobListItem {
  department: string | null;
  grad_year_min: number | null;
  grad_year_max: number | null;
  class_years_json: string;
  description_text: string;
  qualifications_text: string;
  content_hash: string;
  expires_at: string | null;
  first_seen_at: string;
  r2_key: string | null;
  missed_runs: number;
  company_last_scraped_at: string | null;
  extraction_meta_json: string;
  locations: Array<{
    id: number;
    canonical_key: string;
    city: string | null;
    state: string | null;
    country: string;
    metro_area: string | null;
    display_name: string;
    is_remote: number;
    location_raw: string;
  }>;
  terms: Array<{ term: string; year: number }>;
  degrees: string[];
  majors: string[];
}

export interface SearchFacets {
  states: Array<{ state: string; count: number }>;
  ohioMetros: Array<{ metro_area: string; count: number }>;
  companies: Array<{ slug: string; name: string; count: number }>;
  terms: Array<{ term: string; count: number }>;
  degrees: Array<{ degree_level: string; count: number }>;
  majors: Array<{ major: string; count: number }>;
  roleTypes: Array<{ role_type: string; count: number }>;
}

export interface SearchResult {
  items: JobListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ReparseCandidateRow {
  id: number;
  external_id: string;
  title: string;
  department: string | null;
  source_url: string;
  apply_url: string | null;
  locations_text: string;
  role_type: string;
  work_mode: string;
  clearance_level: string;
  export_control: string;
  us_citizenship_required: number | null;
  r2_key: string;
  posted_at: string | null;
  expires_at: string | null;
  extraction_meta_json: string;
}

export interface StoredRawPayload {
  companySlug: string;
  externalId: string;
  fetchedAt: string;
  sourceUrl: string;
  summary: unknown;
  detail?: unknown;
}

export interface BackfillCandidateRow {
  id: number;
  company_slug: string;
  content_hash: string;
}

export interface EnrichmentCandidateRecord {
  id: number;
  company_slug: string;
  external_id: string;
  title: string;
  department: string | null;
  source_url: string;
  apply_url: string | null;
  role_type: string;
  work_mode: string;
  pay_min: number | null;
  pay_max: number | null;
  pay_currency: string | null;
  pay_period: string | null;
  us_citizenship_required: number | null;
  export_control: string;
  clearance_level: string;
  locations_text: string;
  description_text: string;
  qualifications_text: string;
  summary_snippet: string;
  content_hash: string;
  posted_at: string | null;
  expires_at: string | null;
  extraction_meta_json: string;
}

export interface ClefFieldConfidence {
  roleType?: number | undefined;
  workMode?: number | undefined;
  clearanceLevel?: number | undefined;
  exportControl?: number | undefined;
  usCitizenshipRequired?: number | undefined;
}

export interface ClefEnrichmentPatch {
  roleType?: RoleType | undefined;
  workMode?: WorkMode | undefined;
  clearanceLevel?: ClearanceLevel | undefined;
  exportControl?: ExportControl | undefined;
  usCitizenshipRequired?: boolean | undefined;
  confidence?: ClefFieldConfidence | undefined;
  rawAnswers: Record<string, unknown>;
}
