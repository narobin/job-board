import type { SECTOR_TAGS } from "./enums.ts";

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

export type AdapterType = AdapterConfig["type"];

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
