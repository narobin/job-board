import type { CompanyConfig } from "./schema.ts";

export const AUTONOMY_ADJACENT_COMPANIES: CompanyConfig[] = [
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
    slug: "path-robotics",
    name: "Path Robotics",
    enabled: true,
    websiteUrl: "https://www.path-robotics.com",
    careersUrl: "https://www.path-robotics.com/careers",
    ohioLocations: ["Columbus, OH"],
    sectors: ["robotics", "autonomy", "manufacturing"],
    description:
      "AI-enabled autonomous robotic welding company in Columbus hiring robotics, perception, and CAD hardware interns.",
    fetchMode: "http",
    adapter: {
      type: "greenhouse",
      boardToken: "pathrobotics",
      includeContent: true,
    },
  },
  {
    slug: "honda-america",
    name: "Honda Development & Manufacturing of America",
    enabled: true,
    websiteUrl: "https://ohio.honda.com",
    careersUrl: "https://careers.honda.com",
    ohioLocations: ["Raymond, OH", "Marysville, OH", "Troy, OH"],
    sectors: ["manufacturing", "research", "systems", "materials"],
    description:
      "Major Ohio R&D and manufacturing hub performing aerodynamics, wind-tunnel testing, CAE/FEA, and materials engineering.",
    maxDetailFetches: 100,
    fetchMode: "http",
    adapter: {
      type: "phenom",
      origin: "https://careers.honda.com",
      widgetsPath: "/widgets",
      lang: "en_us",
      country: "us",
      pageName: "search-results",
      pageId: "page11",
      siteType: "external",
      pageSize: 50,
      maxPages: 25,
      selectedFields: {},
      jobPathPrefix: "/us/en/job/",
      fetchDetails: true,
    },
  },
  {
    slug: "nasa-glenn-pathways",
    name: "NASA Glenn Research Center (Pathways)",
    enabled: false, // Enable once USAJOBS_API_KEY secret is configured
    websiteUrl: "https://www.nasa.gov/glenn/",
    careersUrl: "https://www.usajobs.gov/",
    ohioLocations: ["Cleveland, OH", "Sandusky, OH"],
    sectors: ["propulsion", "space", "materials", "research", "systems", "avionics"],
    description:
      "Federal NASA research center Pathways internships in Cleveland and Sandusky posted on USAJOBS.",
    fetchMode: "http",
    adapter: {
      type: "usajobs",
      organizationCodes: ["NN"],
      keywords: ["glenn", "intern", "student"],
      resultsPerPage: 250,
      maxPages: 3,
    },
  },
];
