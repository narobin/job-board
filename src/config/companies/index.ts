import { CompanyConfigSchema, type CompanyConfig } from "./schema.ts";

/**
 * Curated catalog of aerospace / adjacent engineering employers with at least
 * one Ohio location. To add, pause, or remove a company, edit this list.
 *
 * v1 intentionally spans 8 distinct ATS / scraping workflows so all core
 * ingestion paths are exercised before scaling up the full Ohio catalog.
 */
const RAW_COMPANIES: CompanyConfig[] = [
  {
    slug: "anduril",
    name: "Anduril Industries",
    enabled: true,
    websiteUrl: "https://www.anduril.com",
    careersUrl: "https://www.anduril.com/open-roles",
    ohioLocations: ["Pickaway County, OH", "Columbus, OH"],
    sectors: ["defense", "autonomy", "uas", "manufacturing", "systems"],
    description:
      "Defense technology company building Arsenal-1 hyperspectral autonomous manufacturing facility in Central Ohio.",
    fetchMode: "http",
    adapter: {
      type: "greenhouse",
      boardToken: "andurilindustries",
      includeContent: false, // Large board (>12MB with content=true); fetch per-job details instead
    },
  },
  {
    slug: "pivot-robotics",
    name: "Pivot Robotics",
    enabled: true,
    websiteUrl: "https://www.pivotrobotics.com",
    careersUrl: "https://jobs.ashbyhq.com/pivotrobotics",
    ohioLocations: ["New Boston, OH"],
    sectors: ["robotics", "autonomy", "manufacturing"],
    description:
      "AI-powered robotics and industrial automation startup operating robotic production cells in Southern Ohio.",
    fetchMode: "http",
    adapter: {
      type: "ashby",
      boardName: "pivotrobotics",
      includeCompensation: true,
    },
  },
  {
    slug: "snc",
    name: "Sierra Nevada Corporation (SNC)",
    enabled: true,
    websiteUrl: "https://www.sncorp.com",
    careersUrl: "https://snc.wd1.myworkdayjobs.com/SNC_External_Career_Site",
    ohioLocations: ["Dayton, OH", "Vandalia, OH", "Beavercreek, OH"],
    sectors: ["defense", "avionics", "space", "systems", "structures"],
    description:
      "Aerospace and national security contractor with major aircraft integration and engineering operations near Dayton.",
    fetchMode: "http",
    adapter: {
      type: "workday",
      host: "snc.wd1.myworkdayjobs.com",
      tenant: "snc",
      site: "SNC_External_Career_Site",
      pageSize: 20,
      fetchDetails: true,
      maxPages: 30,
    },
  },
  {
    slug: "honeywell",
    name: "Honeywell Aerospace",
    enabled: true,
    websiteUrl: "https://aerospace.honeywell.com",
    careersUrl: "https://careers.honeywell.com",
    ohioLocations: ["Urbana, OH", "Heath, OH", "Independence, OH"],
    sectors: ["avionics", "propulsion", "systems", "manufacturing"],
    description:
      "Global aerospace supplier with avionics, mechanical systems, and manufacturing sites across Ohio.",
    fetchMode: "http",
    adapter: {
      type: "oracle_hcm",
      host: "icfcjb.fa.ocs.oraclecloud.com",
      siteNumber: "CX_1",
      lang: "en",
      pageSize: 50,
      maxPages: 25,
      fetchDetails: false,
    },
  },
  {
    slug: "ge-aerospace",
    name: "GE Aerospace",
    enabled: true,
    websiteUrl: "https://www.geaerospace.com",
    careersUrl: "https://careers.geaerospace.com/global/en/search-results",
    ohioLocations: ["Evendale, OH", "Cincinnati, OH", "Dayton, OH", "Peebles, OH"],
    sectors: ["propulsion", "defense", "manufacturing", "materials", "research"],
    description:
      "Jet engine and aerospace propulsion leader headquartered in Evendale (Greater Cincinnati) with test sites in Ohio.",
    fetchMode: "http",
    adapter: {
      type: "phenom",
      origin: "https://careers.geaerospace.com",
      widgetsPath: "/widgets",
      lang: "en_global",
      country: "global",
      pageName: "search-results",
      pageId: "page11",
      siteType: "external",
      pageSize: 50,
      maxPages: 25,
      selectedFields: { country: ["United States of America"] },
      jobPathPrefix: "/global/en/job/",
    },
  },
  {
    slug: "eaton",
    name: "Eaton Corporation",
    enabled: true,
    websiteUrl: "https://www.eaton.com",
    careersUrl: "https://eaton.eightfold.ai/careers",
    ohioLocations: ["Beachwood, OH", "Cleveland, OH", "Euclid, OH"],
    sectors: ["systems", "avionics", "manufacturing", "materials"],
    description:
      "Power management and aerospace hydraulics/fuel/motion systems company with US HQ in Beachwood, OH.",
    fetchMode: "http",
    adapter: {
      type: "eightfold",
      origin: "https://eaton.eightfold.ai",
      domain: "eaton.com",
      location: "United States",
      pageSize: 10,
      maxPages: 30,
      pageDelayMs: 1200,
      fetchDetails: false,
    },
  },
  {
    slug: "afrl-usajobs",
    name: "Air Force Research Laboratory (USAJobs)",
    enabled: false, // Enable once USAJOBS_API_KEY secret is configured
    websiteUrl: "https://www.afrl.af.mil",
    careersUrl: "https://www.usajobs.gov",
    ohioLocations: ["Wright-Patterson AFB, OH", "Dayton, OH"],
    sectors: ["research", "defense", "propulsion", "materials", "autonomy", "space"],
    description:
      "Federal aerospace research lab headquartered at Wright-Patterson AFB. Requires free USAJOBS_API_KEY secret.",
    fetchMode: "http",
    adapter: {
      type: "usajobs",
      organizationCodes: ["AF1M", "AF"],
      keywords: ["aerospace", "engineer", "intern"],
      resultsPerPage: 250,
      maxPages: 3,
    },
  },
  {
    slug: "battelle",
    name: "Battelle Memorial Institute",
    enabled: true,
    websiteUrl: "https://www.battelle.org",
    careersUrl: "https://jobs.battelle.org/us/en/search-results",
    ohioLocations: ["Columbus, OH", "West Jefferson, OH"],
    sectors: ["research", "defense", "materials", "systems"],
    description:
      "Nonprofit applied science & technology R&D institute headquartered in Columbus, OH (major aerospace/defense programs).",
    fetchMode: "http",
    adapter: {
      type: "phenom",
      origin: "https://jobs.battelle.org",
      widgetsPath: "/widgets",
      lang: "en_us",
      country: "us",
      pageName: "search-results",
      pageId: "page11",
      siteType: "external",
      pageSize: 50,
      maxPages: 20,
      selectedFields: {},
      jobPathPrefix: "/us/en/job/",
    },
  },
];

export const COMPANIES: readonly CompanyConfig[] = RAW_COMPANIES.map((c) =>
  CompanyConfigSchema.parse(c)
);

export function getEnabledCompanies(): CompanyConfig[] {
  return COMPANIES.filter((c) => c.enabled);
}

export function getCompanyBySlug(slug: string): CompanyConfig | undefined {
  return COMPANIES.find((c) => c.slug === slug);
}

export { CompanyConfigSchema, type CompanyConfig, type AdapterConfig, type AdapterType } from "./schema.ts";
