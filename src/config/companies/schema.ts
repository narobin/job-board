import { z } from "zod";
import { SECTOR_TAGS } from "../../types/enums.ts";

function isValidRegex(pattern: string): boolean {
  try {
    return new RegExp(pattern, "i") instanceof RegExp;
  } catch {
    return false;
  }
}

const SectorTagSchema = z.enum(SECTOR_TAGS);

const GreenhouseAdapterConfigSchema = z.object({
  type: z.literal("greenhouse"),
  boardToken: z.string().min(1),
  includeContent: z.boolean().default(true),
});

const AshbyAdapterConfigSchema = z.object({
  type: z.literal("ashby"),
  boardName: z.string().min(1),
  includeCompensation: z.boolean().default(true),
});

const LeverAdapterConfigSchema = z.object({
  type: z.literal("lever"),
  site: z.string().min(1),
});

const WorkdayAdapterConfigSchema = z.object({
  type: z.literal("workday"),
  /** e.g. "snc.wd1.myworkdayjobs.com" */
  host: z.string().min(1),
  /** e.g. "snc" */
  tenant: z.string().min(1),
  /** e.g. "SNC_External_Career_Site" */
  site: z.string().min(1),
  /** Page size (Workday typically caps at 20). */
  pageSize: z.number().int().min(1).max(20).default(20),
  /** Fetch individual job detail JSON (slower on huge boards). */
  fetchDetails: z.boolean().default(true),
  maxPages: z.number().int().min(1).max(250).default(50),
  /** Optional Workday CXS facet filters (e.g. country / US scoping). */
  appliedFacets: z.record(z.string(), z.array(z.string())).optional(),
});

const OracleHcmAdapterConfigSchema = z.object({
  type: z.literal("oracle_hcm"),
  /** e.g. "icfcjb.fa.ocs.oraclecloud.com" */
  host: z.string().min(1),
  /** e.g. "CX_1" */
  siteNumber: z.string().min(1),
  /** e.g. "en" */
  lang: z.string().default("en"),
  pageSize: z.number().int().min(1).max(200).default(50),
  maxPages: z.number().int().min(1).max(100).default(25),
  /** Optional location search hint to keep enterprise pulls focused on US. */
  locationId: z.string().optional(),
  fetchDetails: z.boolean().default(false),
});

const PhenomAdapterConfigSchema = z.object({
  type: z.literal("phenom"),
  /** e.g. "https://careers.geaerospace.com" */
  origin: z.url(),
  /** e.g. "/widgets" */
  widgetsPath: z.string().default("/widgets"),
  lang: z.string().default("en_global"),
  country: z.string().default("global"),
  pageName: z.string().default("search-results"),
  pageId: z.string().default("page11"),
  siteType: z.string().default("external"),
  pageSize: z.number().int().min(1).max(100).default(50),
  maxPages: z.number().int().min(1).max(100).default(30),
  pageDelayMs: z.number().int().min(0).max(5000).optional(),
  /** Filter facet passed to Phenom `selected_fields`. */
  selectedFields: z.record(z.string(), z.array(z.string())).default({}),
  /** Base URL for job detail links when job.jobUrl is relative. */
  jobPathPrefix: z.string().default("/global/en/job/"),
  /** Fetch full job detail HTML pages to extract JSON-LD JobPosting descriptions. */
  fetchDetails: z.boolean().default(false),
});

const EightfoldAdapterConfigSchema = z.object({
  type: z.literal("eightfold"),
  /** e.g. "https://eaton.eightfold.ai" */
  origin: z.url(),
  /** e.g. "eaton.com" */
  domain: z.string().min(1),
  /** Optional location query, e.g. "United States". */
  location: z.string().default("United States"),
  pageSize: z.number().int().min(1).max(10).default(10),
  maxPages: z.number().int().min(1).max(200).default(40),
  /** Courtesy delay between paginated requests (Eightfold rate-limits aggressively). */
  pageDelayMs: z.number().int().min(0).max(10_000).default(1200),
  fetchDetails: z.boolean().default(false),
});

const UsaJobsAdapterConfigSchema = z.object({
  type: z.literal("usajobs"),
  /** Optional agency / sub-agency codes (e.g. AFRL, NASA). */
  organizationCodes: z.array(z.string()).default([]),
  keywords: z.array(z.string()).default([]),
  /** Optional explicit location filter (defaults to US). */
  locationName: z.string().optional(),
  /** Optional USAJobs HiringPath filter (e.g. "student"). */
  hiringPath: z.string().optional(),
  resultsPerPage: z.number().int().min(1).max(500).default(250),
  maxPages: z.number().int().min(1).max(20).default(5),
});

const JsonLdHtmlAdapterConfigSchema = z.object({
  type: z.literal("json_ld_html"),
  listingUrls: z.array(z.url()).min(1),
  linkPattern: z.string().refine(isValidRegex, "Invalid regex pattern").optional(),
  maxDetailPages: z.number().int().min(1).max(500).default(100),
});

const SuccessFactorsAdapterConfigSchema = z.object({
  type: z.literal("successfactors"),
  /** e.g. "https://jobs.lubrizol.com" */
  origin: z.url(),
  /** Optional search path (defaults to "/search/"). */
  searchPath: z.string().default("/search/"),
  /** Optional query string passed as `q`. */
  query: z.string().default(""),
  /** Results per page (RMK defaults to 25). */
  pageSize: z.number().int().min(10).max(100).default(25),
  maxPages: z.number().int().min(1).max(60).default(20),
  /** Courtesy delay between paginated pages. */
  pageDelayMs: z.number().int().min(0).max(5000).default(300),
});

const RadancyAdapterConfigSchema = z.object({
  type: z.literal("radancy"),
  origin: z.url(),
  searchPath: z.string().default("/en/search-jobs"),
  /** Optional TalentBrew AJAX results endpoint (returns `{ results: "<html>" }`). */
  resultsPath: z.string().optional(),
  /** Page size passed as `RecordsPerPage` when `resultsPath` is configured. */
  recordsPerPage: z.number().int().min(10).max(100).optional(),
  /** Optional `Location` query param passed when `resultsPath` is configured. */
  location: z.string().optional(),
  jobLinkPattern: z.string().refine(isValidRegex, "Invalid regex pattern").default("/job/"),
  maxPages: z.number().int().min(1).max(200).default(15),
  pageDelayMs: z.number().int().min(0).max(5000).default(300),
});

const IcimsAdapterConfigSchema = z.object({
  type: z.literal("icims"),
  /** e.g. "https://careers-example.icims.com" */
  origin: z.url(),
  searchPath: z.string().default("/jobs/search"),
  maxPages: z.number().int().min(1).max(50).default(15),
  pageDelayMs: z.number().int().min(0).max(5000).default(400),
});

const AdapterConfigSchema = z.discriminatedUnion("type", [
  GreenhouseAdapterConfigSchema,
  AshbyAdapterConfigSchema,
  LeverAdapterConfigSchema,
  WorkdayAdapterConfigSchema,
  OracleHcmAdapterConfigSchema,
  PhenomAdapterConfigSchema,
  EightfoldAdapterConfigSchema,
  UsaJobsAdapterConfigSchema,
  SuccessFactorsAdapterConfigSchema,
  RadancyAdapterConfigSchema,
  IcimsAdapterConfigSchema,
  JsonLdHtmlAdapterConfigSchema,
]);

type AdapterConfig = z.infer<typeof AdapterConfigSchema>;
export type AdapterType = AdapterConfig["type"];

export const CompanyConfigSchema = z
  .object({
    slug: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    enabled: z.boolean().default(true),
    pausedReason: z.string().min(1).optional(),
    websiteUrl: z.url(),
    careersUrl: z.url(),
    ohioLocations: z.array(z.string().min(1)).min(1),
    sectors: z.array(SectorTagSchema).min(1),
    description: z.string().optional(),
    missedRunsToArchive: z.number().int().min(1).max(30).optional(),
    /** Optional per-company override for detail-page fetches per scrape run. */
    maxDetailFetches: z.number().int().min(1).max(1000).optional(),
    /** Optional per-company outbound HTTP timeout override (ms). */
    timeoutMs: z.number().int().min(5000).max(60_000).optional(),
    fetchMode: z.enum(["http", "browser"]).default("http"),
    adapter: AdapterConfigSchema,
  })
  .superRefine((cfg, ctx) => {
    if (!cfg.enabled && !cfg.pausedReason) {
      ctx.addIssue({
        code: "custom",
        path: ["pausedReason"],
        message: "pausedReason is required when enabled is false",
      });
    }
    if (cfg.enabled && cfg.pausedReason) {
      ctx.addIssue({
        code: "custom",
        path: ["pausedReason"],
        message: "Remove stale pausedReason when enabled is true",
      });
    }
    if (cfg.adapter.type === "workday" && !cfg.adapter.host.startsWith(`${cfg.adapter.tenant}.`)) {
      ctx.addIssue({
        code: "custom",
        path: ["adapter", "tenant"],
        message: `Workday tenant "${cfg.adapter.tenant}" must match host prefix of "${cfg.adapter.host}"`,
      });
    }
  });

export type CompanyConfig = z.infer<typeof CompanyConfigSchema>;
