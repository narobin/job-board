import { describe, expect, it } from "vitest";
import { COMPANIES } from "../src/config/companies/index.ts";
import { CompanyConfigSchema } from "../src/config/companies/schema.ts";
import { parseIcimsListHtml } from "../src/scrapers/adapters/icims.ts";
import { parseRadancyListHtml } from "../src/scrapers/adapters/radancy.ts";
import { parseSuccessFactorsListHtml } from "../src/scrapers/adapters/successfactors.ts";

describe("company catalog integrity", () => {
  it("contains unique slugs and valid configs", () => {
    const slugs = COMPANIES.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(COMPANIES.length).toBeGreaterThanOrEqual(30);
    for (const company of COMPANIES) {
      expect(() => CompanyConfigSchema.parse(company)).not.toThrow();
    }
  });
});

describe("SuccessFactors RMK parser", () => {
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
});

describe("Radancy / TalentBrew parser", () => {
  it("extracts job links, titles, locations, and total pages", () => {
    const html = `
      <section data-total-pages="4">
        <ul>
          <li>
            <a href="/en/job/mason/systems-engineer-intern/4832/102333894352">
              <h2>Systems Engineer Intern</h2>
              <span class="job-location">Mason, OH</span>
              <span class="job-date-posted">12/18/2026</span>
            </a>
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
});

describe("iCIMS parser", () => {
  it("extracts iCIMS_Anchor rows and pagination indicator", () => {
    const html = `
      <div class="iCIMS_JobsTable">
        <a class="iCIMS_Anchor" href="https://careers-example.icims.com/jobs/4123/aero-intern/job?in_iframe=1">
          <span>Job Title</span> Aero Intern
        </a>
      </div>
      <div class="iCIMS_PagingBatch">
        <a href="/jobs/search?pr=1&in_iframe=1">Next</a>
      </div>
    `;
    const parsed = parseIcimsListHtml(html, "https://careers-example.icims.com");
    expect(parsed.jobs).toHaveLength(1);
    expect(parsed.jobs[0]).toMatchObject({
      externalId: "4123",
      title: "Aero Intern",
      sourceUrl: "https://careers-example.icims.com/jobs/4123/aero-intern/job",
    });
    expect(parsed.hasNextPage).toBe(true);
  });
});
