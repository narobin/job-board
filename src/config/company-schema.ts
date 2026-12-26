import { z } from "zod";
import { SECTOR_TAGS } from "../types/enums.ts";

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
  host: z.string().min(1),
  tenant: z.string().min(1),
  site: z.string().min(1),
  pageSize: z.number().int().min(1).max(20).default(20),
  fetchDetails: z.boolean().default(true),
  maxPages: z.number().int().min(1).max(250).default(50),
  appliedFacets: z.record(z.string(), z.array(z.string())).optional(),
});

const OracleHcmAdapterConfigSchema = z.object({
  type: z.literal("oracle_hcm"),
  host: z.string().min(1),
  siteNumber: z.string().min(1),
  lang: z.string().default("en"),
  pageSize: z.number().int().min(1).max(200).default(50),
  maxPages: z.number().int().min(1).max(100).default(25),
  locationId: z.string().optional(),
  fetchDetails: z.boolean().default(false),
});

const PhenomAdapterConfigSchema = z.object({
  type: z.literal("phenom"),
  origin: z.url(),
  widgetsPath: z.string().default("/widgets"),
  lang: z.string().default("en_global"),
  country: z.string().default("global"),
  pageName: z.string().default("search-results"),
  pageId: z.string().default("page11"),
  siteType: z.string().default("external"),
  pageSize: z.number().int().min(1).max(100).default(50),
  maxPages: z.number().int().min(1).max(100).default(30),
  pageDelayMs: z.number().int().min(0).max(5000).optional(),
  selectedFields: z.record(z.string(), z.array(z.string())).default({}),
  jobPathPrefix: z.string().default("/global/en/job/"),
  fetchDetails: z.boolean().default(false),
});

const EightfoldAdapterConfigSchema = z.object({
  type: z.literal("eightfold"),
  origin: z.url(),
  domain: z.string().min(1),
  location: z.string().default("United States"),
  pageSize: z.number().int().min(1).max(10).default(10),
  maxPages: z.number().int().min(1).max(200).default(40),
  pageDelayMs: z.number().int().min(0).max(10_000).default(1200),
  fetchDetails: z.boolean().default(false),
});

const UsaJobsAdapterConfigSchema = z.object({
  type: z.literal("usajobs"),
  organizationCodes: z.array(z.string()).default([]),
  keywords: z.array(z.string()).default([]),
  locationName: z.string().optional(),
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
  origin: z.url(),
  searchPath: z.string().default("/search/"),
  query: z.string().default(""),
  pageSize: z.number().int().min(10).max(100).default(25),
  maxPages: z.number().int().min(1).max(60).default(20),
  pageDelayMs: z.number().int().min(0).max(5000).default(300),
});

const RadancyAdapterConfigSchema = z.object({
  type: z.literal("radancy"),
  origin: z.url(),
  searchPath: z.string().default("/en/search-jobs"),
  resultsPath: z.string().optional(),
  recordsPerPage: z.number().int().min(10).max(100).optional(),
  location: z.string().optional(),
  jobLinkPattern: z.string().refine(isValidRegex, "Invalid regex pattern").default("/job/"),
  maxPages: z.number().int().min(1).max(200).default(15),
  pageDelayMs: z.number().int().min(0).max(5000).default(300),
});

const IcimsAdapterConfigSchema = z.object({
  type: z.literal("icims"),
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
    maxDetailFetches: z.number().int().min(1).max(1000).optional(),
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

export const ResearchBacklogSchema = z.object({
  schemaVersion: z.literal(1),
  updatedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  candidates: z.array(
    z.object({
      slug: z.string().regex(/^[a-z0-9-]+$/),
      name: z.string().min(1),
      status: z.enum([
        "ready",
        "needs_adapter",
        "blocked",
        "dns_unreachable",
        "unprobed",
        "disqualified",
        "deduplicated",
      ]),
      suspectedAts: z.string().min(1).optional(),
      ohioLocations: z.array(z.string().min(1)).optional(),
      careersUrl: z.url().optional(),
      notes: z.string().min(1).optional(),
    })
  ),
  companyResearch: z.record(
    z.string().regex(/^[a-z0-9-]+$/),
    z.object({
      parent: z.string().min(1).optional(),
      internProgramUrl: z.url().optional(),
      lastProbeCount: z.number().int().nonnegative().optional(),
      ohioHits: z.number().int().nonnegative().optional(),
      notes: z.string().min(1).optional(),
    })
  ),
});
