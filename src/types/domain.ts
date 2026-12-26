export type RoleType =
  | "internship"
  | "coop"
  | "fellowship"
  | "rotational"
  | "new_grad"
  | "full_time"
  | "part_time"
  | "contract"
  | "other";

export type WorkMode = "onsite" | "hybrid" | "remote" | "unspecified";

export type PayPeriod = "hourly" | "monthly" | "annual" | "unspecified";

export type ExportControl = "none" | "itar" | "ear" | "us_person" | "unspecified";

export type ClearanceLevel =
  | "none"
  | "public_trust"
  | "secret"
  | "top_secret"
  | "ts_sci"
  | "eligible"
  | "unspecified";

export type TermSeason = "summer" | "fall" | "spring" | "winter" | "year_round";

export type DegreeLevel = "associate" | "bachelors" | "masters" | "phd";

export type MajorSlug =
  | "aerospace"
  | "mechanical"
  | "electrical"
  | "computer_science"
  | "software"
  | "systems"
  | "materials"
  | "manufacturing"
  | "industrial"
  | "chemical"
  | "physics"
  | "math"
  | "robotics"
  | "civil"
  | "other";

export type ClassYear = "freshman" | "sophomore" | "junior" | "senior" | "grad";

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
