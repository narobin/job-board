import { z } from "zod";
import {
  CITIZENSHIP_FILTERS,
  CLEARANCE_LEVELS,
  DEGREE_LEVELS,
  EXPORT_CONTROLS,
  MAJOR_SLUGS,
  ROLE_TYPES,
  SECTOR_TAGS,
  SORT_OPTIONS,
  TERM_SEASONS,
  WORK_MODES,
} from "../enums.ts";

export const POLICY_CONTACT_EMAIL = "contact@narobin.com";
export const CONTENT_SIGNAL_POLICY = "search=yes, ai-input=yes, ai-train=no";
export const POLICY_LINK_HEADER =
  '</policy>; rel="terms-of-service", </llms.txt>; rel="describedby", </openapi.json>; rel="service-desc"';

export const SearchJobsQuerySchema = z.object({
  q: z.string().optional().describe("Full-text search query (titles, skills, descriptions)."),
  role: z
    .string()
    .optional()
    .describe(
      `Comma-separated role types (${ROLE_TYPES.join(", ")}) or "all" (default: all roles).`
    ),
  state: z
    .string()
    .length(2)
    .optional()
    .describe("Two-letter US state code, e.g. OH (default: all US states)."),
  metro: z.string().optional().describe("Ohio metro area filter when state=OH."),
  company: z.string().optional().describe("Company slug filter (from /api/companies)."),
  term: z.enum(TERM_SEASONS).optional().describe("Target academic/hiring term season."),
  year: z.coerce.number().int().min(2000).max(2100).optional().describe("Target term year."),
  degree: z.enum(DEGREE_LEVELS).optional().describe("Minimum or listed degree level."),
  major: z.enum(MAJOR_SLUGS).optional().describe("Academic major or engineering discipline."),
  work_mode: z.enum(WORK_MODES).optional().describe("Work mode filter."),
  clearance: z.enum(CLEARANCE_LEVELS).optional().describe("Security clearance filter."),
  citizenship: z
    .enum(CITIZENSHIP_FILTERS)
    .optional()
    .describe("US citizenship requirement filter."),
  export: z.enum(EXPORT_CONTROLS).optional().describe("ITAR/EAR export control filter."),
  has_pay: z
    .union([z.literal("1"), z.literal("true"), z.boolean()])
    .optional()
    .describe("When true/1, restrict to postings with listed compensation."),
  days: z.coerce
    .number()
    .int()
    .positive()
    .max(365)
    .optional()
    .describe("Only postings seen/posted within the last N days."),
  archived: z
    .union([z.literal("1"), z.boolean()])
    .optional()
    .describe("When 1/true, include archived postings that left employer boards."),
  sort: z.enum(SORT_OPTIONS).optional().describe("Result sort order."),
  page: z.coerce.number().int().positive().optional().describe("1-based page number (default: 1)."),
  limit: z.coerce
    .number()
    .int()
    .positive()
    .max(100)
    .optional()
    .describe("Results per page, clamped to 1..100 (default: 25)."),
});

export const GetJobInputSchema = z.object({
  id: z.coerce.number().int().positive().describe("Numeric job posting ID."),
});

export const GetFacetsInputSchema = z.object({
  role: z.string().optional().describe("Optional role filter scope."),
  archived: z
    .union([z.literal("1"), z.boolean()])
    .optional()
    .describe("When 1/true, include archived postings in facet counts."),
});

export const ListCompaniesInputSchema = z.object({
  q: z.string().optional().describe("Substring filter on company name or slug."),
  sector: z.enum(SECTOR_TAGS).optional().describe("Aerospace/robotics sector tag filter."),
});

export const GetCompanyLocationsInputSchema = z.object({
  slug: z.string().min(1).describe("Company slug (from /api/companies)."),
  state: z.string().optional().describe('Optional state filter (currently supports "OH").'),
});

export const JobListItemSchema = z.object({
  id: z.number().int(),
  company_slug: z.string(),
  company_name: z.string(),
  external_id: z.string(),
  title: z.string(),
  source_url: z.string(),
  apply_url: z.string().nullable(),
  status: z.enum(["active", "archived"]),
  role_type: z.string(),
  work_mode: z.string(),
  pay_min: z.number().nullable(),
  pay_max: z.number().nullable(),
  pay_currency: z.string().nullable(),
  pay_period: z.string().nullable(),
  us_citizenship_required: z.number().int().nullable(),
  export_control: z.string(),
  clearance_level: z.string(),
  locations_text: z.string(),
  majors_text: z.string(),
  terms_text: z.string(),
  skills_json: z.string(),
  summary_snippet: z.string(),
  posted_at: z.string().nullable(),
  first_seen_at: z.string(),
  last_seen_at: z.string(),
  archived_at: z.string().nullable(),
  has_ohio: z.number().int(),
  highlighted_snippet: z.string().nullable().optional(),
});

const JobLocationDetailSchema = z.object({
  id: z.number().int(),
  canonical_key: z.string(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  country: z.string(),
  metro_area: z.string().nullable(),
  display_name: z.string(),
  is_remote: z.number().int(),
  location_raw: z.string(),
});

export const JobDetailSchema = JobListItemSchema.extend({
  department: z.string().nullable(),
  grad_year_min: z.number().int().nullable(),
  grad_year_max: z.number().int().nullable(),
  class_years_json: z.string(),
  description_text: z.string(),
  qualifications_text: z.string(),
  expires_at: z.string().nullable(),
  r2_key: z.string().nullable(),
  missed_runs: z.number().int(),
  company_last_scraped_at: z.string().nullable(),
  extraction_meta_json: z.string(),
  locations: z.array(JobLocationDetailSchema),
  terms: z.array(z.object({ term: z.string(), year: z.number().int() })),
  degrees: z.array(z.string()),
  majors: z.array(z.string()),
});

export const SearchJobsResponseSchema = z.object({
  items: z.array(JobListItemSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  filters: z.record(z.string(), z.unknown()),
});

export const SearchFacetsSchema = z.object({
  states: z.array(z.object({ state: z.string(), count: z.number().int() })),
  ohioMetros: z.array(z.object({ metro_area: z.string(), count: z.number().int() })),
  companies: z.array(z.object({ slug: z.string(), name: z.string(), count: z.number().int() })),
  terms: z.array(z.object({ term: z.string(), count: z.number().int() })),
  degrees: z.array(z.object({ degree_level: z.string(), count: z.number().int() })),
  majors: z.array(z.object({ major: z.string(), count: z.number().int() })),
  roleTypes: z.array(z.object({ role_type: z.string(), count: z.number().int() })),
});

export const CompanyDirectoryRowSchema = z.object({
  slug: z.string(),
  name: z.string(),
  enabled: z.number().int(),
  paused_reason: z.string().nullable(),
  website_url: z.string(),
  careers_url: z.string(),
  adapter_type: z.string(),
  detail_mode: z.enum(["full", "teaser"]),
  description: z.string().nullable(),
  last_scraped_at: z.string().nullable(),
  last_status: z.string().nullable(),
  last_job_count: z.number().int().nullable(),
  last_error: z.string().nullable(),
  active_count: z.number().int(),
  intern_count: z.number().int(),
  ohio_count: z.number().int(),
  pending_details_count: z.number().int(),
  office_count: z.number().int(),
  sectors: z.array(z.string()),
  locations: z.array(z.string()),
});

export const CompaniesResponseSchema = z.object({
  companies: z.array(CompanyDirectoryRowSchema),
});

export const CompanyLocationRowSchema = z.object({
  location_id: z.number().int(),
  canonical_key: z.string(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  country: z.string(),
  metro_area: z.string().nullable(),
  display_name: z.string(),
  is_us: z.number().int(),
  is_remote: z.number().int(),
  source: z.enum(["seed", "scraped", "both"]),
  first_seen_at: z.string(),
  last_seen_at: z.string(),
});

export const CompanyLocationsResponseSchema = z.object({
  slug: z.string(),
  locations: z.array(CompanyLocationRowSchema),
});

export const ScrapeRunRowSchema = z.object({
  id: z.number().int(),
  company_slug: z.string(),
  trigger: z.enum(["cron", "queue", "dev", "reparse"]),
  started_at: z.string(),
  finished_at: z.string().nullable(),
  status: z.enum(["running", "complete", "failed", "skipped_sanity"]),
  seen_count: z.number().int(),
  us_count: z.number().int(),
  inserted_count: z.number().int(),
  updated_count: z.number().int(),
  unchanged_count: z.number().int(),
  archived_count: z.number().int(),
  pending_details_count: z.number().int(),
  truncated: z.number().int(),
  truncation_reason: z.string().nullable(),
  filtered_non_us_count: z.number().int(),
  unknown_location_count: z.number().int(),
  detail_errors_count: z.number().int(),
  teaser_fallback_count: z.number().int(),
  refreshed_count: z.number().int(),
  duration_ms: z.number().nullable(),
  error_message: z.string().nullable(),
});

export const StatusResponseSchema = z.object({
  companies: z.array(CompanyDirectoryRowSchema),
  runs: z.array(ScrapeRunRowSchema),
});

export const ErrorResponseSchema = z.object({
  error: z.string(),
  quotaKind: z.string().optional(),
  retryAfterSeconds: z.number().int().optional(),
});
