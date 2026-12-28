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
} from "./enums.ts";
import {
  CompaniesResponseSchema,
  CompanyDirectoryRowSchema,
  CompanyLocationRowSchema,
  CompanyLocationsResponseSchema,
  CONTENT_SIGNAL_POLICY,
  ErrorResponseSchema,
  JobDetailSchema,
  JobListItemSchema,
  POLICY_CONTACT_EMAIL,
  ScrapeRunRowSchema,
  SearchFacetsSchema,
  SearchJobsResponseSchema,
  StatusResponseSchema,
} from "./schemas/api.ts";

function toSchemaObject(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: "draft-2020-12" }) as Record<string, unknown>;
  delete json["$schema"];
  return json;
}

function queryParam(
  name: string,
  description: string,
  schema: Record<string, unknown>
): Record<string, unknown> {
  return { name, in: "query", required: false, description, schema };
}

export function buildOpenApiSpec(): Record<string, unknown> {
  return {
    openapi: "3.1.0",
    info: {
      title: "AeroSearch OH API",
      version: "0.1.0",
      description:
        'Read-only job search API for AeroSearch OH (Ohio-focused aerospace internship & early-career search engine). Personal job-search assistants acting on an individual\'s behalf are welcome. Bulk scraping and AI model training are disallowed. Always check `status === "active"` and direct candidates to `apply_url ?? source_url`.',
      termsOfService: "/policy",
      contact: {
        email: POLICY_CONTACT_EMAIL,
      },
      "x-content-signal": CONTENT_SIGNAL_POLICY,
      "x-mcp-endpoint": "/mcp",
      "x-llms-txt": "/llms.txt",
    },
    servers: [{ url: "/", description: "Current host" }],
    paths: {
      "/api/jobs": {
        get: {
          operationId: "searchJobs",
          summary: "Search and filter job postings",
          description:
            "Defaults to all US states and all roles (`role=all`). Use narrow filters and bounded `limit` (1..100) rather than walking the entire catalog.",
          parameters: [
            queryParam("q", "Full-text search query.", { type: "string" }),
            queryParam("role", `Comma-separated role types (${ROLE_TYPES.join(", ")}) or "all".`, {
              type: "string",
            }),
            queryParam("state", "Two-letter US state code (e.g. OH).", {
              type: "string",
              minLength: 2,
              maxLength: 2,
            }),
            queryParam("metro", "Ohio metro area filter when state=OH.", { type: "string" }),
            queryParam("company", "Company slug filter.", { type: "string" }),
            queryParam("term", "Target term season.", { type: "string", enum: [...TERM_SEASONS] }),
            queryParam("year", "Target term year.", { type: "integer" }),
            queryParam("degree", "Degree level.", { type: "string", enum: [...DEGREE_LEVELS] }),
            queryParam("major", "Academic major or discipline.", {
              type: "string",
              enum: [...MAJOR_SLUGS],
            }),
            queryParam("work_mode", "Work mode.", { type: "string", enum: [...WORK_MODES] }),
            queryParam("clearance", "Security clearance level.", {
              type: "string",
              enum: [...CLEARANCE_LEVELS],
            }),
            queryParam("citizenship", "US citizenship requirement filter.", {
              type: "string",
              enum: [...CITIZENSHIP_FILTERS],
            }),
            queryParam("export", "Export control filter.", {
              type: "string",
              enum: [...EXPORT_CONTROLS],
            }),
            queryParam("has_pay", "Set to 1 or true to require listed compensation.", {
              type: "string",
              enum: ["1", "true"],
            }),
            queryParam("days", "Only postings within the last N days.", {
              type: "integer",
              minimum: 1,
            }),
            queryParam("archived", "Set to 1 to include archived postings.", {
              type: "string",
              enum: ["1"],
            }),
            queryParam("sort", "Result sort order.", { type: "string", enum: [...SORT_OPTIONS] }),
            queryParam("page", "1-based page number.", { type: "integer", minimum: 1, default: 1 }),
            queryParam("limit", "Results per page (clamped to 1..100).", {
              type: "integer",
              minimum: 1,
              maximum: 100,
              default: 25,
            }),
          ],
          responses: {
            "200": {
              description: "Paginated search results and active filters.",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/SearchJobsResponse" },
                },
              },
            },
            "503": {
              description: "Daily database quota reached; honor Retry-After.",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
          },
        },
      },
      "/api/jobs/{id}": {
        get: {
          operationId: "getJobDetail",
          summary: "Get full details for a single job posting",
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              description: "Numeric job ID.",
              schema: { type: "integer", minimum: 1 },
            },
          ],
          responses: {
            "200": {
              description: "Full job posting record.",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/JobDetail" } },
              },
            },
            "400": {
              description: "Invalid job ID.",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
            "404": {
              description: "Job not found.",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
            "503": {
              description: "Daily database quota reached; honor Retry-After.",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
          },
        },
      },
      "/api/facets": {
        get: {
          operationId: "getFacets",
          summary: "Get aggregate filter counts",
          parameters: [
            queryParam("role", "Optional role filter scope.", { type: "string" }),
            queryParam("archived", "Set to 1 to include archived postings.", {
              type: "string",
              enum: ["1"],
            }),
          ],
          responses: {
            "200": {
              description: "Facet counts by state, Ohio metro, company, term, degree, major, role.",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/SearchFacets" } },
              },
            },
          },
        },
      },
      "/api/companies": {
        get: {
          operationId: "listCompanies",
          summary: "List curated employers",
          parameters: [
            queryParam("q", "Substring filter on company name or slug.", { type: "string" }),
            queryParam("sector", "Sector tag filter.", { type: "string", enum: [...SECTOR_TAGS] }),
          ],
          responses: {
            "200": {
              description: "Matching employer directory entries.",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/CompaniesResponse" },
                },
              },
            },
          },
        },
      },
      "/api/companies/{slug}/locations": {
        get: {
          operationId: "getCompanyLocations",
          summary: "List canonical office locations for a company",
          parameters: [
            {
              name: "slug",
              in: "path",
              required: true,
              description: "Company slug.",
              schema: { type: "string" },
            },
            queryParam("state", 'Optional state filter (currently supports "OH").', {
              type: "string",
            }),
          ],
          responses: {
            "200": {
              description: "Company office locations.",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/CompanyLocationsResponse" },
                },
              },
            },
          },
        },
      },
      "/api/status": {
        get: {
          operationId: "getSystemStatus",
          summary: "Get scraper health and recent runs",
          responses: {
            "200": {
              description: "Company scrape status and recent run history.",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/StatusResponse" } },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        JobListItem: toSchemaObject(JobListItemSchema),
        JobDetail: toSchemaObject(JobDetailSchema),
        SearchJobsResponse: toSchemaObject(SearchJobsResponseSchema),
        SearchFacets: toSchemaObject(SearchFacetsSchema),
        CompanyDirectoryRow: toSchemaObject(CompanyDirectoryRowSchema),
        CompaniesResponse: toSchemaObject(CompaniesResponseSchema),
        CompanyLocationRow: toSchemaObject(CompanyLocationRowSchema),
        CompanyLocationsResponse: toSchemaObject(CompanyLocationsResponseSchema),
        ScrapeRunRow: toSchemaObject(ScrapeRunRowSchema),
        StatusResponse: toSchemaObject(StatusResponseSchema),
        ErrorResponse: toSchemaObject(ErrorResponseSchema),
      },
    },
  };
}
