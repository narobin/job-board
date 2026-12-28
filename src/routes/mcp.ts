import { Hono } from "hono";
import { z } from "zod";
import { createQueryDeps, type WorkerEnv } from "../entry/deps.ts";
import { isD1QuotaError, secondsUntilNextUtcMidnight } from "../shared/errors.ts";
import {
  CONTENT_SIGNAL_POLICY,
  GetCompanyLocationsInputSchema,
  GetFacetsInputSchema,
  GetJobInputSchema,
  ListCompaniesInputSchema,
  POLICY_CONTACT_EMAIL,
  SearchJobsQuerySchema,
} from "../shared/schemas/api.ts";
import { getCompanyLocations } from "../workflows/get-company-locations.ts";
import { getJobDetail } from "../workflows/get-job-detail.ts";
import { listCompanies } from "../workflows/list-companies.ts";
import { getFacetsForUrl, searchJobsWithFilters } from "../workflows/search-jobs.ts";

const MCP_PROTOCOL_VERSION = "2025-03-26";
const MAX_REQUEST_BYTES = 64_000;
const MCP_INSTRUCTIONS = [
  "AeroSearch OH is a read-only aerospace internship and early-career job search engine.",
  `Policy (${CONTENT_SIGNAL_POLICY}): personal job-search assistants acting on an individual's behalf are welcome; bulk scraping or AI model training is disallowed.`,
  `Full policy: /policy · Contact: ${POLICY_CONTACT_EMAIL}.`,
  'Always check status === "active" vs "archived" before recommending a role, and link candidates directly to apply_url ?? source_url.',
].join(" ");

const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});

interface McpToolDef {
  name: string;
  description: string;
  schema: z.ZodType;
}

const MCP_TOOLS: readonly McpToolDef[] = [
  {
    name: "search_jobs",
    description:
      "Search and filter active US aerospace & early-career job postings (defaults to role=all, all US states). Use narrow filters and bounded limit (1..100).",
    schema: SearchJobsQuerySchema,
  },
  {
    name: "get_job",
    description:
      "Fetch full details for a single job posting by numeric ID, including description, qualifications, locations, pay, citizenship/ITAR/clearance, and apply_url.",
    schema: GetJobInputSchema,
  },
  {
    name: "list_companies",
    description:
      "List curated employers tracked by AeroSearch OH, optionally filtered by q or sector.",
    schema: ListCompaniesInputSchema,
  },
  {
    name: "get_company_locations",
    description: "List canonical office locations for a company slug, optionally filtered to OH.",
    schema: GetCompanyLocationsInputSchema,
  },
  {
    name: "get_facets",
    description:
      "Get aggregate posting counts by state, Ohio metro, company, term, degree, major, and role type.",
    schema: GetFacetsInputSchema,
  },
];

function toolInputSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: "draft-2020-12" });
  delete json["$schema"];
  return json;
}

function setMcpCorsHeaders(c: { header: (name: string, value: string) => void }): void {
  c.header("Access-Control-Allow-Origin", "*");
  c.header("Access-Control-Allow-Methods", "POST, OPTIONS");
  c.header("Access-Control-Allow-Headers", "Content-Type, Accept, MCP-Protocol-Version");
  c.header("Access-Control-Max-Age", "86400");
}

function rpcResult(id: string | number | null, result: unknown): Record<string, unknown> {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(
  id: string | number | null,
  code: number,
  message: string
): Record<string, unknown> {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function toToolResult(payload: unknown, isError = false): Record<string, unknown> {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
    ...(isError ? { isError: true } : {}),
  };
}

function buildUrlFromParams(origin: string, path: string, params: Record<string, unknown>): URL {
  const url = new URL(path, origin);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    if (typeof value === "boolean") {
      if (value) url.searchParams.set(key, "1");
    } else if (typeof value === "string" || typeof value === "number") {
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

export const mcpRoutes = new Hono<{ Bindings: WorkerEnv }>();

mcpRoutes.options("*", (c) => {
  setMcpCorsHeaders(c);
  return c.body(null, 204);
});

mcpRoutes.get("/", (c) => {
  setMcpCorsHeaders(c);
  c.header("Allow", "POST, OPTIONS");
  return c.json({ error: "Method Not Allowed. Use POST for stateless MCP requests." }, 405);
});

mcpRoutes.post("/", async (c) => {
  setMcpCorsHeaders(c);

  const rawBody = await c.req.text();
  if (rawBody.length > MAX_REQUEST_BYTES) {
    return c.json(rpcError(null, -32600, "Request body too large"), 413);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return c.json(rpcError(null, -32700, "Parse error: invalid JSON"), 400);
  }

  const reqCheck = JsonRpcRequestSchema.safeParse(parsed);
  if (!reqCheck.success) {
    return c.json(rpcError(null, -32600, "Invalid JSON-RPC 2.0 request"), 400);
  }

  const req = reqCheck.data;
  const id = req.id ?? null;

  if (req.method === "notifications/initialized") {
    return c.body(null, 202);
  }

  if (req.method === "ping") {
    return c.json(rpcResult(id, {}));
  }

  if (req.method === "initialize") {
    return c.json(
      rpcResult(id, {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: {
          name: c.env.APP_NAME,
          version: "0.1.0",
        },
        instructions: MCP_INSTRUCTIONS,
      })
    );
  }

  if (req.method === "tools/list") {
    return c.json(
      rpcResult(id, {
        tools: MCP_TOOLS.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: toolInputSchema(tool.schema),
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        })),
      })
    );
  }

  if (req.method !== "tools/call") {
    return c.json(rpcError(id, -32601, `Method not found: ${req.method}`), 404);
  }

  const toolName = req.params?.["name"];
  const rawArgs = req.params?.["arguments"] ?? {};
  if (typeof toolName !== "string") {
    return c.json(rpcError(id, -32602, "Invalid params: tool name is required"), 400);
  }

  const deps = createQueryDeps(c.env);
  const origin = new URL(c.req.url).origin;

  try {
    if (toolName === "search_jobs") {
      const check = SearchJobsQuerySchema.safeParse(rawArgs);
      if (!check.success) {
        return c.json(rpcError(id, -32602, `Invalid arguments: ${check.error.message}`), 400);
      }
      const url = buildUrlFromParams(origin, "/api/jobs", check.data);
      const { result, filters } = await searchJobsWithFilters(deps, url);
      return c.json(rpcResult(id, toToolResult({ ...result, filters })));
    }

    if (toolName === "get_job") {
      const check = GetJobInputSchema.safeParse(rawArgs);
      if (!check.success) {
        return c.json(rpcError(id, -32602, `Invalid arguments: ${check.error.message}`), 400);
      }
      const outcome = await getJobDetail(deps, String(check.data.id));
      if (!outcome.ok) {
        return c.json(
          rpcResult(
            id,
            toToolResult(
              { error: outcome.error === "invalid_id" ? "Invalid job ID" : "Job not found" },
              true
            )
          )
        );
      }
      return c.json(rpcResult(id, toToolResult(outcome.value)));
    }

    if (toolName === "list_companies") {
      const check = ListCompaniesInputSchema.safeParse(rawArgs);
      if (!check.success) {
        return c.json(rpcError(id, -32602, `Invalid arguments: ${check.error.message}`), 400);
      }
      const companies = await listCompanies(deps, check.data);
      return c.json(rpcResult(id, toToolResult({ companies })));
    }

    if (toolName === "get_company_locations") {
      const check = GetCompanyLocationsInputSchema.safeParse(rawArgs);
      if (!check.success) {
        return c.json(rpcError(id, -32602, `Invalid arguments: ${check.error.message}`), 400);
      }
      const locations = await getCompanyLocations(deps, check.data.slug, check.data.state);
      return c.json(rpcResult(id, toToolResult({ slug: check.data.slug, locations })));
    }

    if (toolName === "get_facets") {
      const check = GetFacetsInputSchema.safeParse(rawArgs);
      if (!check.success) {
        return c.json(rpcError(id, -32602, `Invalid arguments: ${check.error.message}`), 400);
      }
      const url = buildUrlFromParams(origin, "/api/facets", check.data);
      const facets = await getFacetsForUrl(deps, url);
      return c.json(rpcResult(id, toToolResult(facets)));
    }

    return c.json(rpcError(id, -32602, `Unknown tool: ${toolName}`), 400);
  } catch (err) {
    if (isD1QuotaError(err)) {
      const retryAfterSeconds = secondsUntilNextUtcMidnight();
      c.header("Retry-After", String(retryAfterSeconds));
      return c.json(
        rpcError(id, -32000, `Database daily quota reached. Retry after ${retryAfterSeconds}s.`),
        503
      );
    }
    throw err;
  }
});
