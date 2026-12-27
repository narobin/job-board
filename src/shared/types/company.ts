import type { SECTOR_TAGS } from "../enums.ts";

export type { AdapterType } from "../enums.ts";
export type SectorTag = (typeof SECTOR_TAGS)[number];

export type AdapterConfig =
  | {
      type: "greenhouse";
      boardToken: string;
      includeContent: boolean;
    }
  | {
      type: "ashby";
      boardName: string;
      includeCompensation: boolean;
    }
  | {
      type: "lever";
      site: string;
    }
  | {
      type: "workday";
      host: string;
      tenant: string;
      site: string;
      pageSize: number;
      fetchDetails: boolean;
      maxPages: number;
      appliedFacets?: Record<string, string[]> | undefined;
    }
  | {
      type: "oracle_hcm";
      host: string;
      siteNumber: string;
      lang: string;
      pageSize: number;
      maxPages: number;
      locationId?: string | undefined;
      fetchDetails: boolean;
    }
  | {
      type: "phenom";
      origin: string;
      widgetsPath: string;
      lang: string;
      country: string;
      pageName: string;
      pageId: string;
      siteType: string;
      pageSize: number;
      maxPages: number;
      pageDelayMs?: number | undefined;
      selectedFields: Record<string, string[]>;
      jobPathPrefix: string;
      fetchDetails: boolean;
    }
  | {
      type: "eightfold";
      origin: string;
      domain: string;
      location: string;
      pageSize: number;
      maxPages: number;
      pageDelayMs: number;
      fetchDetails: boolean;
    }
  | {
      type: "usajobs";
      organizationCodes: string[];
      keywords: string[];
      locationName?: string | undefined;
      hiringPath?: string | undefined;
      resultsPerPage: number;
      maxPages: number;
    }
  | {
      type: "successfactors";
      origin: string;
      searchPath: string;
      query: string;
      pageSize: number;
      maxPages: number;
      pageDelayMs: number;
    }
  | {
      type: "radancy";
      origin: string;
      searchPath: string;
      resultsPath?: string | undefined;
      recordsPerPage?: number | undefined;
      location?: string | undefined;
      jobLinkPattern: string;
      maxPages: number;
      pageDelayMs: number;
    }
  | {
      type: "icims";
      origin: string;
      searchPath: string;
      maxPages: number;
      pageDelayMs: number;
    }
  | {
      type: "json_ld_html";
      listingUrls: string[];
      linkPattern?: string | undefined;
      maxDetailPages: number;
    };

export interface CompanyConfig {
  slug: string;
  name: string;
  enabled: boolean;
  pausedReason?: string | undefined;
  websiteUrl: string;
  careersUrl: string;
  ohioLocations: string[];
  sectors: SectorTag[];
  description?: string | undefined;
  missedRunsToArchive?: number | undefined;
  maxDetailFetches?: number | undefined;
  timeoutMs?: number | undefined;
  fetchMode: "http" | "browser";
  detailMode?: "full" | "teaser" | undefined;
  adapter: AdapterConfig;
}

export interface CompanySummary {
  slug: string;
  name: string;
  enabled: number;
  careers_url: string;
}

export interface CompanyDirectoryRow {
  slug: string;
  name: string;
  enabled: number;
  paused_reason: string | null;
  website_url: string;
  careers_url: string;
  adapter_type: string;
  detail_mode: "full" | "teaser";
  description: string | null;
  last_scraped_at: string | null;
  last_status: string | null;
  last_job_count: number | null;
  last_error: string | null;
  active_count: number;
  intern_count: number;
  ohio_count: number;
  pending_details_count: number;
  office_count: number;
  sectors: string[];
  ohio_locations: string[];
}

export interface CompanyLocationRow {
  location_id: number;
  canonical_key: string;
  city: string | null;
  state: string | null;
  country: string;
  metro_area: string | null;
  display_name: string;
  is_us: number;
  is_remote: number;
  source: "seed" | "scraped" | "both";
  first_seen_at: string;
  last_seen_at: string;
}
