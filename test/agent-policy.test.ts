import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isCacheablePath } from "../src/adapters/cache/edge.ts";
import { fetch as workerFetch } from "../src/entry/fetch.ts";
import type { WorkerEnv } from "../src/entry/deps.ts";
import { ROLE_TYPES, SECTOR_TAGS, WORK_MODES } from "../src/shared/enums.ts";
import { buildOpenApiSpec } from "../src/shared/openapi.ts";
import { CONTENT_SIGNAL_POLICY, POLICY_CONTACT_EMAIL } from "../src/shared/schemas/api.ts";
import { parseSearchFiltersFromParams } from "../src/steps/queries/filters.ts";
import { renderJsonLd } from "../src/ui/safe-html.ts";
import { TEST_CONFIG_ENV } from "./helpers/config.ts";

const TEST_ENV = {
  ...TEST_CONFIG_ENV,
  DB: { withSession: () => ({}) },
  ENVIRONMENT: "development",
} as unknown as WorkerEnv;

describe("agent policy & discovery assets", () => {
  it("keeps public/openapi.json synced with buildOpenApiSpec() and shared enums", () => {
    const raw = fs.readFileSync(path.resolve("public/openapi.json"), "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed).toEqual(buildOpenApiSpec());

    const info = parsed["info"] as {
      termsOfService: string;
      contact: { email: string };
      "x-content-signal": string;
    };
    expect(info.termsOfService).toBe("/policy");
    expect(info.contact.email).toBe(POLICY_CONTACT_EMAIL);
    expect(info["x-content-signal"]).toBe(CONTENT_SIGNAL_POLICY);

    const serialized = JSON.stringify(parsed);
    for (const role of ROLE_TYPES) expect(serialized).toContain(role);
    for (const sector of SECTOR_TAGS) expect(serialized).toContain(sector);
    for (const mode of WORK_MODES) expect(serialized).toContain(mode);
  });

  it("includes Content-Signal, policy links, and contact email in robots.txt and llms.txt", () => {
    const robots = fs.readFileSync(path.resolve("public/robots.txt"), "utf8");
    expect(robots).toContain(`Content-Signal: ${CONTENT_SIGNAL_POLICY}`);
    expect(robots).toContain(POLICY_CONTACT_EMAIL);
    expect(robots).toContain("User-agent: GPTBot");
    expect(robots).toContain("User-agent: ClaudeBot");
    expect(robots).toContain("User-agent: ChatGPT-User");
    expect(robots).toContain("User-agent: Claude-User");

    const llms = fs.readFileSync(path.resolve("public/llms.txt"), "utf8");
    expect(llms).toContain("/api/jobs");
    expect(llms).toContain("/openapi.json");
    expect(llms).toContain("/mcp");
    expect(llms).toContain("/policy");
    expect(llms).toContain(POLICY_CONTACT_EMAIL);
  });

  it("excludes /mcp from edge cache", () => {
    expect(isCacheablePath("/mcp")).toBe(false);
    expect(isCacheablePath("/mcp/extra")).toBe(false);
    expect(isCacheablePath("/api/jobs")).toBe(true);
    expect(isCacheablePath("/policy")).toBe(true);
  });
});

describe("bounded limit parsing & JSON-LD escaping", () => {
  const cfg = { defaultPageSize: 25, maxPageSize: 100 };

  it("clamps limit only when allowLimit is enabled", () => {
    expect(
      parseSearchFiltersFromParams(new URL("https://example.com/?limit=5"), cfg).pageSize
    ).toBe(25);
    expect(
      parseSearchFiltersFromParams(new URL("https://example.com/?limit=5"), cfg, {
        allowLimit: true,
      }).pageSize
    ).toBe(5);
    expect(
      parseSearchFiltersFromParams(new URL("https://example.com/?limit=999"), cfg, {
        allowLimit: true,
      }).pageSize
    ).toBe(100);
    expect(
      parseSearchFiltersFromParams(new URL("https://example.com/?limit=0"), cfg, {
        allowLimit: true,
      }).pageSize
    ).toBe(25);
  });

  it("escapes < characters in renderJsonLd to prevent script breakout", async () => {
    const out = (await renderJsonLd({ title: "</script><script>alert(1)</script>" })).valueOf();
    expect(out).not.toContain("</script>");
    expect(out).toContain("\\u003c/script>");
  });
});

describe("policy headers, CORS, /policy, and /mcp endpoint", () => {
  it("sets Content-Signal, X-Robots-Tag, and Link headers without Set-Cookie", async () => {
    const res = await workerFetch(new Request("https://example.com/policy"), TEST_ENV);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Signal")).toBe(CONTENT_SIGNAL_POLICY);
    expect(res.headers.get("X-Robots-Tag")).toBe("noai, noimageai");
    expect(res.headers.get("Link")).toContain('rel="terms-of-service"');
    expect(res.headers.get("Link")).toContain('rel="service-desc"');
    expect(res.headers.get("Set-Cookie")).toBeNull();
    const html = await res.text();
    expect(html).toContain(POLICY_CONTACT_EMAIL);
    expect(html).toContain("Usage &amp; Agent Policy");
  });

  it("handles read-only CORS preflight on /api/*", async () => {
    const res = await workerFetch(
      new Request("https://example.com/api/jobs", { method: "OPTIONS" }),
      TEST_ENV
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("GET");
  });

  it("serves stateless read-only MCP methods and rejects GET / invalid JSON", async () => {
    const getRes = await workerFetch(new Request("https://example.com/mcp"), TEST_ENV);
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("Allow")).toContain("POST");

    const initRes = await workerFetch(
      new Request("https://example.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      }),
      TEST_ENV
    );
    expect(initRes.status).toBe(200);
    const initJson = await initRes.json<{
      result: { instructions: string; serverInfo: { name: string } };
    }>();
    expect(initJson.result.serverInfo.name).toBe("AeroSearch OH");
    expect(initJson.result.instructions).toContain(POLICY_CONTACT_EMAIL);

    const pingRes = await workerFetch(
      new Request("https://example.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
      }),
      TEST_ENV
    );
    expect(pingRes.status).toBe(200);

    const notifRes = await workerFetch(
      new Request("https://example.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      }),
      TEST_ENV
    );
    expect(notifRes.status).toBe(202);

    const toolsRes = await workerFetch(
      new Request("https://example.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
      }),
      TEST_ENV
    );
    expect(toolsRes.status).toBe(200);
    const toolsJson = await toolsRes.json<{
      result: { tools: Array<{ name: string; annotations: { readOnlyHint: boolean } }> };
    }>();
    expect(toolsJson.result.tools.map((t) => t.name)).toEqual([
      "search_jobs",
      "get_job",
      "list_companies",
      "get_company_locations",
      "get_facets",
    ]);
    for (const tool of toolsJson.result.tools) {
      expect(tool.annotations.readOnlyHint).toBe(true);
    }

    const badJsonRes = await workerFetch(
      new Request("https://example.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not-json",
      }),
      TEST_ENV
    );
    expect(badJsonRes.status).toBe(400);

    const badToolRes = await workerFetch(
      new Request("https://example.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "nonexistent_tool", arguments: {} },
        }),
      }),
      TEST_ENV
    );
    expect(badToolRes.status).toBe(400);
  });
});
