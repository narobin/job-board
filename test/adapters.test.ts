import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { COMPANIES } from "../src/config/companies/index.ts";
import { CompanyConfigSchema, type CompanyConfig } from "../src/config/companies/schema.ts";
import { ashbyAdapter } from "../src/scrapers/adapters/ashby.ts";
import { eightfoldAdapter } from "../src/scrapers/adapters/eightfold.ts";
import { greenhouseAdapter } from "../src/scrapers/adapters/greenhouse.ts";
import { icimsAdapter, parseIcimsListHtml } from "../src/scrapers/adapters/icims.ts";
import { jsonLdHtmlAdapter } from "../src/scrapers/adapters/json-ld-html.ts";
import { leverAdapter } from "../src/scrapers/adapters/lever.ts";
import { oracleHcmAdapter } from "../src/scrapers/adapters/oracle-hcm.ts";
import { phenomAdapter } from "../src/scrapers/adapters/phenom.ts";
import { parseRadancyListHtml, radancyAdapter } from "../src/scrapers/adapters/radancy.ts";
import {
  parseSuccessFactorsListHtml,
  successFactorsAdapter,
} from "../src/scrapers/adapters/successfactors.ts";
import { usajobsAdapter } from "../src/scrapers/adapters/usajobs.ts";
import { workdayAdapter } from "../src/scrapers/adapters/workday.ts";
import { HttpError } from "../src/scrapers/http.ts";
import type { JobBoardAdapter, ListJobsResult, ScrapeContext } from "../src/scrapers/types.ts";
import type { RawJobDetail, RawJobSummary } from "../src/types/domain.ts";
import type { AppEnv } from "../src/types/env.ts";

function makeCtx(overrides: Partial<ScrapeContext> = {}): ScrapeContext {
  return {
    env: { ENVIRONMENT: "development" } as AppEnv,
    fetchJson: () => Promise.reject(new Error("Unexpected fetchJson")),
    fetchText: () => Promise.reject(new Error("Unexpected fetchText")),
    sleep: () => Promise.resolve(),
    log: () => undefined,
    ...overrides,
  };
}

function makeCompany(adapter: CompanyConfig["adapter"]): CompanyConfig {
  return {
    slug: "test-co",
    name: "Test Aero",
    enabled: true,
    websiteUrl: "https://example.com",
    careersUrl: "https://example.com/careers",
    ohioLocations: ["Dayton, OH"],
    sectors: ["defense"],
    fetchMode: "http",
    adapter,
  };
}

function asListResult(raw: RawJobSummary[] | ListJobsResult): ListJobsResult {
  if (Array.isArray(raw)) return { jobs: raw, truncated: false };
  return raw;
}

function requireFirstJob(jobs: RawJobSummary[]): RawJobSummary {
  const first = jobs[0];
  if (!first) throw new Error("Expected at least one job summary");
  return first;
}

function callDetail(
  adapter: JobBoardAdapter,
  ctx: ScrapeContext,
  company: CompanyConfig,
  summary: RawJobSummary
): Promise<RawJobDetail> {
  if (!adapter.fetchJobDetail) {
    throw new Error(`Adapter ${adapter.type} missing fetchJobDetail`);
  }
  return adapter.fetchJobDetail(ctx, company, summary);
}

const ResearchBacklogSchema = z.object({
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

describe("company catalog integrity", () => {
  it("contains unique slugs and valid configs", () => {
    const slugs = COMPANIES.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(COMPANIES.length).toBeGreaterThanOrEqual(30);
    for (const company of COMPANIES) {
      expect(() => CompanyConfigSchema.parse(company)).not.toThrow();
    }
  });

  it("keeps data/research-backlog.json valid and disjoint from production companies", () => {
    const raw = JSON.parse(
      fs.readFileSync(path.resolve("data/research-backlog.json"), "utf8")
    ) as unknown;
    const backlog = ResearchBacklogSchema.parse(raw);
    const prodSlugs = new Set(COMPANIES.map((c) => c.slug));
    const candidateSlugs = new Set<string>();

    for (const candidate of backlog.candidates) {
      expect(candidateSlugs.has(candidate.slug)).toBe(false);
      candidateSlugs.add(candidate.slug);
      expect(prodSlugs.has(candidate.slug)).toBe(false);
    }

    for (const slug of Object.keys(backlog.companyResearch)) {
      expect(prodSlugs.has(slug)).toBe(true);
    }
  });

  it("keeps README headline company counts aligned with COMPANIES", () => {
    const readme = fs.readFileSync(path.resolve("README.md"), "utf8");
    const match = readme.match(
      /\*\*(\d+)\s+curated companies\*\*\s*\(`(\d+)`\s+enabled,\s*`(\d+)`\s+paused\)/
    );
    expect(match).not.toBeNull();
    const enabledCount = COMPANIES.filter((c) => c.enabled).length;
    const pausedCount = COMPANIES.length - enabledCount;
    expect(Number(match?.[1])).toBe(COMPANIES.length);
    expect(Number(match?.[2])).toBe(enabledCount);
    expect(Number(match?.[3])).toBe(pausedCount);
  });

  it("enforces pausedReason parity and Workday tenant/host prefix in schema", () => {
    const base = {
      slug: "demo-co",
      name: "Demo Co",
      websiteUrl: "https://example.com",
      careersUrl: "https://example.com/careers",
      ohioLocations: ["Dayton, OH"],
      sectors: ["defense"],
      fetchMode: "http" as const,
      adapter: { type: "greenhouse" as const, boardToken: "demo", includeContent: true },
    };

    expect(CompanyConfigSchema.safeParse({ ...base, enabled: false }).success).toBe(false);
    expect(
      CompanyConfigSchema.safeParse({ ...base, enabled: true, pausedReason: "stale" }).success
    ).toBe(false);
    expect(
      CompanyConfigSchema.safeParse({ ...base, enabled: false, pausedReason: "HTTP 403" }).success
    ).toBe(true);
    expect(
      CompanyConfigSchema.safeParse({
        ...base,
        enabled: true,
        adapter: {
          type: "workday",
          host: "other.wd1.myworkdayjobs.com",
          tenant: "demo",
          site: "External",
        },
      }).success
    ).toBe(false);
  });
});

describe("adapter parseRawPayload round-trip parity", () => {
  it("preserves key fields across Ashby, Lever, Workday, Oracle HCM, and USAJobs", async () => {
    const ashbyRaw = {
      location: "Dayton, OH",
      descriptionHtml: "<p>Ashby desc</p>",
      compensation: {
        summaryComponents: [
          {
            compensationType: "Salary",
            minValue: 32,
            maxValue: 42,
            currencyCode: "USD",
            interval: "HOUR",
          },
        ],
      },
    };
    const ashbySum: RawJobSummary = {
      externalId: "a1",
      title: "Ashby Intern",
      sourceUrl: "https://jobs.ashbyhq.com/ex/a1",
      raw: ashbyRaw,
    };
    const ashbyLive = await callDetail(
      ashbyAdapter,
      makeCtx(),
      makeCompany({ type: "ashby", boardName: "ex", includeCompensation: true }),
      ashbySum
    );
    const ashbyReparsed = ashbyAdapter.parseRawPayload(ashbySum, ashbyRaw, {});
    expect(ashbyReparsed.payMin).toBe(ashbyLive.payMin);
    expect(ashbyReparsed.payMax).toBe(ashbyLive.payMax);
    expect(ashbyReparsed.payPeriod).toBe(ashbyLive.payPeriod);
    expect(ashbyReparsed.descriptionHtml).toBe(ashbyLive.descriptionHtml);

    const leverRaw = {
      description: "<p>Lever desc</p>",
      lists: [{ text: "Reqs", content: "<ul><li>BS</li></ul>" }],
      salaryRange: { min: 28, max: 36, currency: "USD", interval: "per-hour-wage" },
    };
    const leverSum: RawJobSummary = {
      externalId: "l1",
      title: "Lever Intern",
      sourceUrl: "https://jobs.lever.co/ex/l1",
      raw: leverRaw,
    };
    const leverLive = await callDetail(
      leverAdapter,
      makeCtx(),
      makeCompany({ type: "lever", site: "ex" }),
      leverSum
    );
    const leverReparsed = leverAdapter.parseRawPayload(leverSum, leverRaw, {});
    expect(leverReparsed.payMin).toBe(leverLive.payMin);
    expect(leverReparsed.payPeriod).toBe(leverLive.payPeriod);
    expect(leverReparsed.descriptionHtml).toBe(leverLive.descriptionHtml);

    const wdRaw = { locationsText: "2 Locations", externalPath: "/job/R1" };
    const wdDetail = {
      jobPostingInfo: {
        location: "Dayton, OH",
        additionalLocations: ["Evendale, OH"],
        remoteType: "Hybrid",
        jobDescription: "<p>WD desc</p>",
      },
    };
    const wdSum: RawJobSummary = {
      externalId: "R1",
      title: "WD Intern",
      sourceUrl: "https://ex.wd1.myworkdayjobs.com/Ext/job/R1",
      locationHints: ["2 Locations"],
      raw: wdRaw,
    };
    const wdLive = await callDetail(
      workdayAdapter,
      makeCtx({ fetchJson: <T>() => Promise.resolve(wdDetail as T) }),
      makeCompany({
        type: "workday",
        host: "ex.wd1.myworkdayjobs.com",
        tenant: "ex",
        site: "Ext",
        pageSize: 20,
        fetchDetails: true,
        maxPages: 1,
      }),
      wdSum
    );
    const wdReparsed = workdayAdapter.parseRawPayload(wdSum, wdRaw, wdDetail);
    expect(wdReparsed.locationHints).toEqual(wdLive.locationHints);
    expect(wdReparsed.workModeHint).toBe(wdLive.workModeHint);
    expect(wdReparsed.descriptionHtml).toBe(wdLive.descriptionHtml);

    const oraRaw = { Id: "99", PrimaryLocation: "Urbana, OH" };
    const oraDetail = {
      PrimaryLocation: "Urbana, OH",
      secondaryLocations: [{ Name: "Heath, OH" }],
      WorkplaceType: "Onsite",
      ExternalDescriptionStr: "<p>Oracle desc</p>",
    };
    const oraSum: RawJobSummary = {
      externalId: "99",
      title: "Oracle Intern",
      sourceUrl: "https://fa.example.oraclecloud.com/99",
      locationHints: ["Urbana, OH"],
      raw: oraRaw,
    };
    const oraLive = await callDetail(
      oracleHcmAdapter,
      makeCtx({ fetchJson: <T>() => Promise.resolve({ items: [oraDetail] } as T) }),
      makeCompany({
        type: "oracle_hcm",
        host: "fa.example.oraclecloud.com",
        siteNumber: "CX_1",
        lang: "en",
        pageSize: 50,
        maxPages: 1,
        fetchDetails: true,
      }),
      oraSum
    );
    const oraReparsed = oracleHcmAdapter.parseRawPayload(oraSum, oraRaw, oraDetail);
    expect(oraReparsed.locationHints).toEqual(oraLive.locationHints);
    expect(oraReparsed.workModeHint).toBe(oraLive.workModeHint);
    expect(oraReparsed.descriptionHtml).toBe(oraLive.descriptionHtml);

    const usaRaw = {
      QualificationSummary: "Enrolled in BS",
      PositionRemuneration: [{ MinimumRange: "25", MaximumRange: "35", RateIntervalCode: "PH" }],
      UserArea: {
        Details: { JobSummary: "AFRL intern", MajorDuties: ["Test"], TeleworkEligible: true },
      },
    };
    const usaSum: RawJobSummary = {
      externalId: "AF-1",
      title: "Student Trainee",
      sourceUrl: "https://www.usajobs.gov/job/1",
      raw: usaRaw,
    };
    const usaLive = await callDetail(
      usajobsAdapter,
      makeCtx(),
      makeCompany({
        type: "usajobs",
        organizationCodes: ["AF1M"],
        keywords: [],
        resultsPerPage: 25,
        maxPages: 1,
      }),
      usaSum
    );
    const usaReparsed = usajobsAdapter.parseRawPayload(usaSum, usaRaw, {});
    expect(usaReparsed.payMin).toBe(usaLive.payMin);
    expect(usaReparsed.payMax).toBe(usaLive.payMax);
    expect(usaReparsed.qualificationsText).toBe(usaLive.qualificationsText);
    expect(usaReparsed.descriptionText).toBe(usaLive.descriptionText);
    expect(usaReparsed.workModeHint).toBe(usaLive.workModeHint);
  });
});

describe("SuccessFactors RMK adapter", () => {
  it("extracts title, id, location, date, and pagination startrows", () => {
    const html = `
      <table>
        <tr class="data-row">
          <td class="colTitle">
            <a href="/job/Brecksville-Mechanical-Intern-OH-44141/1443270500/" class="jobTitle-link">Mechanical Intern</a>
            <span class="jobLocation">Brecksville, OH, US, 44141</span>
            <span class="jobDate">Dec 20, 2026</span>
          </td>
        </tr>
      </table>
      <a href="?startrow=25">2</a><a href="?startrow=50">3</a>
    `;
    const parsed = parseSuccessFactorsListHtml(html, "https://jobs.lubrizol.com");
    expect(parsed.jobs).toHaveLength(1);
    expect(parsed.jobs[0]).toMatchObject({
      externalId: "1443270500",
      title: "Mechanical Intern",
      sourceUrl: "https://jobs.lubrizol.com/job/Brecksville-Mechanical-Intern-OH-44141/1443270500/",
      locationHints: ["Brecksville, OH, US, 44141"],
      postedAt: "Dec 20, 2026",
    });
    expect(parsed.nextStartRows).toEqual([25, 50]);
  });

  it("extracts nested jobdescription divs and JSON-LD pay/location fields", async () => {
    const company = makeCompany({
      type: "successfactors",
      origin: "https://jobs.example.com",
      searchPath: "/search/",
      query: "",
      pageSize: 25,
      maxPages: 5,
      pageDelayMs: 0,
    });
    const summary: RawJobSummary = {
      externalId: "123",
      title: "Controls Intern",
      sourceUrl: "https://jobs.example.com/job/123/",
      locationHints: ["Cleveland, OH"],
      raw: {},
    };
    const nestedHtml = `<div class="jobdescription"><div><p>First block</p></div><div><p>Second block</p></div></div>`;
    const detail = await callDetail(
      successFactorsAdapter,
      makeCtx({ fetchText: () => Promise.resolve(nestedHtml) }),
      company,
      summary
    );
    expect(detail.descriptionHtml).toContain("First block");
    expect(detail.descriptionHtml).toContain("Second block");

    const jsonLdHtml = `<script type="application/ld+json">${JSON.stringify({
      "@type": "JobPosting",
      title: "Controls Intern",
      description: "<p>Full role</p>",
      employmentType: "INTERN",
      jobLocationType: "TELECOMMUTE",
      jobLocation: [
        { address: { addressLocality: "Dayton", addressRegion: "OH", addressCountry: "US" } },
      ],
      baseSalary: {
        currency: "USD",
        value: { minValue: 26, maxValue: 34, unitText: "HOUR" },
      },
    })}</script>`;
    const ldDetail = await callDetail(
      successFactorsAdapter,
      makeCtx({ fetchText: () => Promise.resolve(jsonLdHtml) }),
      company,
      summary
    );
    expect(ldDetail.employmentType).toBe("INTERN");
    expect(ldDetail.workModeHint).toBe("remote");
    expect(ldDetail.payMin).toBe(26);
    expect(ldDetail.payMax).toBe(34);
    expect(ldDetail.payPeriod).toBe("hourly");
    expect(ldDetail.locationHints).toEqual(
      expect.arrayContaining(["Cleveland, OH", "Dayton, OH, US"])
    );
  });
});

describe("Radancy / TalentBrew adapter", () => {
  it("extracts card-level locations outside anchors and total pages", () => {
    const html = `
      <section data-total-pages="4">
        <ul>
          <li>
            <a href="/en/job/mason/systems-engineer-intern/4832/102333894352">
              <h2>Systems Engineer Intern</h2>
            </a>
            <span class="job-location">Mason, OH</span>
            <span class="job-date-posted">12/18/2026</span>
          </li>
        </ul>
      </section>
    `;
    const parsed = parseRadancyListHtml(html, "https://careers.l3harris.com", "/en/job/");
    expect(parsed.jobs).toHaveLength(1);
    expect(parsed.jobs[0]).toMatchObject({
      externalId: "102333894352",
      title: "Systems Engineer Intern",
      locationHints: ["Mason, OH"],
      postedAt: "12/18/2026",
    });
    expect(parsed.totalPages).toBe(4);
  });

  it("supports AJAX resultsPath pagination and nested ats-description divs", async () => {
    const urls: string[] = [];
    const company = makeCompany({
      type: "radancy",
      origin: "https://careers.l3harris.com",
      searchPath: "/en/search-jobs",
      resultsPath: "/en/search-jobs/results",
      recordsPerPage: 100,
      jobLinkPattern: "/en/job/",
      maxPages: 5,
      pageDelayMs: 0,
    });
    const listRes = asListResult(
      await radancyAdapter.listJobs(
        makeCtx({
          fetchJson: <T>(url: string) => {
            urls.push(url);
            return Promise.resolve({
              hasJobs: true,
              results: `<section data-total-pages="1"><a href="/en/job/mason/aero/4832/999"><h2>Aero Intern</h2></a></section>`,
            } as T);
          },
        }),
        company
      )
    );
    expect(urls[0]).toContain("RecordsPerPage=100");
    expect(listRes.jobs).toHaveLength(1);

    const detail = await callDetail(
      radancyAdapter,
      makeCtx({
        fetchText: () =>
          Promise.resolve(
            `<div class="ats-description"><div><p>Inner A</p></div><div><p>Inner B</p></div></div>`
          ),
      }),
      company,
      requireFirstJob(listRes.jobs)
    );
    expect(detail.descriptionHtml).toContain("Inner A");
    expect(detail.descriptionHtml).toContain("Inner B");
  });
});

describe("iCIMS adapter", () => {
  it("extracts row locations and matches strictly next pr page", () => {
    const html = `
      <div class="iCIMS_JobsTable">
        <div class="row">
          <div class="col-xs-6 header left">
            <span class="sr-only">Job Locations</span> US-OH-Dayton
          </div>
          <a class="iCIMS_Anchor" href="https://careers-example.icims.com/jobs/4123/aero-intern/job?in_iframe=1">
            <span>Job Title</span> Aero Intern
          </a>
        </div>
      </div>
      <div class="iCIMS_PagingBatch">
        <a href="/jobs/search?pr=0&in_iframe=1">1</a>
      </div>
    `;
    const page0NoNext = parseIcimsListHtml(html, "https://careers-example.icims.com", 0);
    expect(page0NoNext.jobs).toHaveLength(1);
    expect(page0NoNext.jobs[0]?.locationHints).toContain("US-OH-Dayton");
    expect(page0NoNext.hasNextPage).toBe(false);

    const withNext = html.replace("pr=0", "pr=1");
    expect(parseIcimsListHtml(withNext, "https://careers-example.icims.com", 0).hasNextPage).toBe(
      true
    );
  });

  it("extracts nested iCIMS_JobContent and JSON-LD pay/workMode", async () => {
    const company = makeCompany({
      type: "icims",
      origin: "https://careers-example.icims.com",
      searchPath: "/jobs/search",
      maxPages: 5,
      pageDelayMs: 0,
    });
    const summary: RawJobSummary = {
      externalId: "4123",
      title: "Aero Intern",
      sourceUrl: "https://careers-example.icims.com/jobs/4123/aero-intern/job",
      locationHints: ["Dayton, OH"],
      raw: {},
    };
    const detail = await callDetail(
      icimsAdapter,
      makeCtx({
        fetchText: () =>
          Promise.resolve(
            `<div class="iCIMS_JobContent"><div><p>Top</p><div><p>Deep</p></div></div></div>`
          ),
      }),
      company,
      summary
    );
    expect(detail.descriptionHtml).toContain("Top");
    expect(detail.descriptionHtml).toContain("Deep");
  });
});

describe("Workday adapter", () => {
  it("guards non-ID bulletFields[0], forwards appliedFacets, preserves truncation, and merges additionalLocations", async () => {
    const bodies: unknown[] = [];
    const company = makeCompany({
      type: "workday",
      host: "ex.wd1.myworkdayjobs.com",
      tenant: "ex",
      site: "External",
      pageSize: 20,
      fetchDetails: true,
      maxPages: 1,
      appliedFacets: { locations: ["us-id"] },
    });
    const res = asListResult(
      await workdayAdapter.listJobs(
        makeCtx({
          fetchJson: <T>(_url: string, init?: RequestInit) => {
            const rawBody = typeof init?.body === "string" ? init.body : "{}";
            bodies.push(JSON.parse(rawBody));
            return Promise.resolve({
              total: 40,
              jobPostings: [
                {
                  title: "Multi-Site Intern",
                  externalPath: "/job/Dayton-OH/Multi-Site-Intern_R123",
                  locationsText: "2 Locations",
                  bulletFields: ["Full time"],
                },
              ],
            } as T);
          },
        }),
        company
      )
    );
    expect(bodies[0]).toMatchObject({ appliedFacets: { locations: ["us-id"] } });
    expect(res.truncated).toBe(true);
    const first = requireFirstJob(res.jobs);
    expect(first.externalId).toBe("/job/Dayton-OH/Multi-Site-Intern_R123");

    const detail = await callDetail(
      workdayAdapter,
      makeCtx({
        fetchJson: <T>() =>
          Promise.resolve({
            jobPostingInfo: {
              location: "Dayton, OH",
              additionalLocations: ["Huntsville, AL", "Evendale, OH"],
              jobDescription: "<p>Build rockets</p>",
            },
          } as T),
      }),
      company,
      first
    );
    expect(detail.locationHints).toEqual(
      expect.arrayContaining(["2 Locations", "Dayton, OH", "Huntsville, AL", "Evendale, OH"])
    );
  });
});

describe("Oracle HCM, Phenom, Eightfold, Greenhouse, Ashby, Lever", () => {
  it("Oracle HCM encodes finder params and merges detail locations", async () => {
    let seenUrl = "";
    const company = makeCompany({
      type: "oracle_hcm",
      host: "fa.example.oraclecloud.com",
      siteNumber: "CX 1",
      lang: "en",
      pageSize: 50,
      maxPages: 5,
      locationId: "123/456",
      fetchDetails: true,
    });
    const list = asListResult(
      await oracleHcmAdapter.listJobs(
        makeCtx({
          fetchJson: <T>(url: string) => {
            seenUrl = url;
            return Promise.resolve({
              items: [
                {
                  TotalJobsCount: 1,
                  requisitionList: [
                    { Id: "99", Title: "Turbine Intern", PrimaryLocation: "Urbana, OH" },
                  ],
                },
              ],
            } as T);
          },
        }),
        company
      )
    );
    expect(seenUrl).toContain("siteNumber=CX%201");
    expect(seenUrl).toContain("locationId=123%2F456");

    const detail = await callDetail(
      oracleHcmAdapter,
      makeCtx({
        fetchJson: <T>() =>
          Promise.resolve({
            items: [
              {
                Id: "99",
                Title: "Turbine Intern",
                PrimaryLocation: "Urbana, OH",
                secondaryLocations: [{ Name: "Heath, OH" }],
                WorkplaceType: "Hybrid",
                ExternalDescriptionStr: "<p>Full desc</p>",
              },
            ],
          } as T),
      }),
      company,
      requireFirstJob(list.jobs)
    );
    expect(detail.locationHints).toEqual(expect.arrayContaining(["Urbana, OH", "Heath, OH"]));
    expect(detail.workModeHint).toBe("Hybrid");
  });

  it("Phenom avoids title externalId collisions and falls back to main content when JSON-LD is missing", async () => {
    const sleepSpy = vi.fn<(ms: number) => Promise<void>>(() => Promise.resolve());
    const company = makeCompany({
      type: "phenom",
      origin: "https://jobs.example.com",
      widgetsPath: "/widgets",
      lang: "en_us",
      country: "us",
      pageName: "search-results",
      pageId: "page11",
      siteType: "external",
      pageSize: 1,
      maxPages: 2,
      pageDelayMs: 42,
      selectedFields: {},
      jobPathPrefix: "/us/en/job/",
      fetchDetails: true,
    });
    const list = asListResult(
      await phenomAdapter.listJobs(
        makeCtx({
          sleep: sleepSpy,
          fetchJson: <T>() =>
            Promise.resolve({
              refineSearch: {
                totalHits: 2,
                data: { jobs: [{ title: "Same Title", jobUrl: "/us/en/job/A" }] },
              },
            } as T),
        }),
        company
      )
    );
    const first = requireFirstJob(list.jobs);
    expect(first.externalId).toBe("/us/en/job/A");
    expect(sleepSpy).toHaveBeenCalledWith(42);

    const detail = await callDetail(
      phenomAdapter,
      makeCtx({
        fetchText: () =>
          Promise.resolve(
            `<html><body><nav>Nav</nav><main><p>${"Aerospace engineering work. ".repeat(15)}</p></main><footer>Foot</footer></body></html>`
          ),
      }),
      company,
      first
    );
    expect(detail.descriptionText).toContain("Aerospace engineering work.");
    expect(detail.descriptionText).not.toContain("Nav");
  });

  it("Eightfold handles partial 429 truncation and fetches position_details", async () => {
    const company = makeCompany({
      type: "eightfold",
      origin: "https://ex.eightfold.ai",
      domain: "ex.com",
      location: "United States",
      pageSize: 10,
      maxPages: 3,
      pageDelayMs: 0,
      fetchDetails: true,
    });
    let call = 0;
    const list = asListResult(
      await eightfoldAdapter.listJobs(
        makeCtx({
          fetchJson: <T>() => {
            call++;
            if (call === 1) {
              return Promise.resolve({
                data: {
                  count: 25,
                  positions: Array.from({ length: 10 }, (_, i) => ({
                    id: i,
                    atsJobId: `EF-${i}`,
                    name: `Eng ${i}`,
                    standardizedLocations: ["Dayton, OH, US"],
                  })),
                },
              } as T);
            }
            return Promise.reject(new HttpError(429, "Too Many Requests", "https://ex", ""));
          },
        }),
        company
      )
    );
    expect(list.truncated).toBe(true);
    expect(list.jobs).toHaveLength(10);
  });

  it("Greenhouse refreshes updatedAt and detail locations", async () => {
    const company = makeCompany({ type: "greenhouse", boardToken: "ex", includeContent: false });
    const list = asListResult(
      await greenhouseAdapter.listJobs(
        makeCtx({
          fetchJson: <T>() =>
            Promise.resolve({
              jobs: [
                {
                  id: 7,
                  title: "GNC Intern",
                  absolute_url: "https://boards.greenhouse.io/ex/jobs/7",
                  updated_at: "2026-12-20T00:00:00Z",
                },
              ],
            } as T),
        }),
        company
      )
    );
    const first = requireFirstJob(list.jobs);
    expect(first.updatedAt).toBe("2026-12-20T00:00:00Z");
    const detail = await callDetail(
      greenhouseAdapter,
      makeCtx({
        fetchJson: <T>() =>
          Promise.resolve({
            content: "<p>GNC</p>",
            location: { name: "Columbus, OH" },
            offices: [{ location: "Pickaway County, OH" }],
          } as T),
      }),
      company,
      first
    );
    expect(detail.locationHints).toEqual(
      expect.arrayContaining(["Columbus, OH", "Pickaway County, OH"])
    );
  });

  it("Ashby selects salary/hourly component over leading equity component", async () => {
    const company = makeCompany({ type: "ashby", boardName: "ex", includeCompensation: true });
    const detail = await callDetail(ashbyAdapter, makeCtx(), company, {
      externalId: "a1",
      title: "Robotics Intern",
      sourceUrl: "https://jobs.ashbyhq.com/ex/a1",
      raw: {
        compensation: {
          summaryComponents: [
            { compensationType: "EquityPercentage", minValue: 0.1, maxValue: 0.2 },
            {
              compensationType: "Salary",
              minValue: 30,
              maxValue: 40,
              currencyCode: "USD",
              interval: "HOUR",
            },
          ],
        },
      },
    });
    expect(detail.payMin).toBe(30);
    expect(detail.payMax).toBe(40);
    expect(detail.payPeriod).toBe("hourly");
  });

  it("Lever guards non-array responses and extracts salaryRange", async () => {
    const company = makeCompany({ type: "lever", site: "ex" });
    await expect(
      leverAdapter.listJobs(
        makeCtx({ fetchJson: <T>() => Promise.resolve({ error: "not found" } as T) }),
        company
      )
    ).rejects.toThrow(/non-array/i);

    const detail = await callDetail(leverAdapter, makeCtx(), company, {
      externalId: "l1",
      title: "Mech Intern",
      sourceUrl: "https://jobs.lever.co/ex/l1",
      raw: {
        description: "<p>CAD</p>",
        lists: [{ text: "Reqs", content: "<ul><li>BS</li></ul>" }],
        salaryRange: { min: 25, max: 35, currency: "USD", interval: "per-hour-wage" },
      },
    });
    expect(detail.payMin).toBe(25);
    expect(detail.payPeriod).toBe("hourly");
    expect(detail.descriptionHtml).toContain("CAD");
  });
});

describe("USAJobs & JSON-LD adapters", () => {
  it("USAJobs sends HiringPath and flags truncation against SearchResultCountAll", async () => {
    let seenUrl = "";
    const company = makeCompany({
      type: "usajobs",
      organizationCodes: ["AF1M"],
      keywords: ["engineer"],
      hiringPath: "student",
      resultsPerPage: 1,
      maxPages: 1,
    });
    const list = asListResult(
      await usajobsAdapter.listJobs(
        makeCtx({
          env: { ENVIRONMENT: "development", USAJOBS_API_KEY: "test-key" } as AppEnv,
          fetchJson: <T>(url: string) => {
            seenUrl = url;
            return Promise.resolve({
              SearchResult: {
                SearchResultCountAll: 5,
                SearchResultItems: [
                  {
                    MatchedObjectId: "1",
                    MatchedObjectDescriptor: {
                      PositionID: "AF-1",
                      PositionTitle: "Student Trainee",
                      PositionURI: "https://www.usajobs.gov/job/1",
                      PositionLocation: [{ LocationName: "Dayton, Ohio" }],
                    },
                  },
                ],
              },
            } as T);
          },
        }),
        company
      )
    );
    expect(seenUrl).toContain("HiringPath=student");
    expect(list.truncated).toBe(true);
    expect(list.jobs).toHaveLength(1);
  });

  it("json_ld_html handles sitemapindex, XML entities, embedded collisions, and maxDetailPages truncation", async () => {
    const company = makeCompany({
      type: "json_ld_html",
      listingUrls: ["https://example.com/sitemap.xml"],
      maxDetailPages: 2,
    });
    const res = asListResult(
      await jsonLdHtmlAdapter.listJobs(
        makeCtx({
          fetchText: (url: string) => {
            if (url.endsWith("sitemap.xml")) {
              return Promise.resolve(
                `<?xml version="1.0"?><sitemapindex><sitemap><loc>https://example.com/jobs.xml?a=1&amp;b=2</loc></sitemap></sitemapindex>`
              );
            }
            return Promise.resolve(
              `<?xml version="1.0"?><urlset><url><loc>https://example.com/j/1</loc></url><url><loc>https://example.com/j/2</loc></url><url><loc>https://example.com/j/3</loc></url></urlset>`
            );
          },
        }),
        company
      )
    );
    expect(res.truncated).toBe(true);
    expect(res.jobs).toHaveLength(2);

    const embCompany = makeCompany({
      type: "json_ld_html",
      listingUrls: ["https://example.com/careers"],
      maxDetailPages: 10,
    });
    const embRes = asListResult(
      await jsonLdHtmlAdapter.listJobs(
        makeCtx({
          fetchText: () =>
            Promise.resolve(
              `<script type="application/ld+json">${JSON.stringify([
                { "@type": "JobPosting", title: "Role A", description: "A" },
                { "@type": "JobPosting", title: "Role B", description: "B" },
              ])}</script>`
            ),
        }),
        embCompany
      )
    );
    expect(embRes.jobs).toHaveLength(2);
    expect(embRes.jobs[0]?.externalId).not.toBe(embRes.jobs[1]?.externalId);
  });
});
