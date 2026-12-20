import { describe, expect, it } from "vitest";
import {
  extractJobDeterministically,
  normalizePostedDate,
} from "../src/extract/deterministic.ts";
import { extractJsonLdJobPostings, htmlToText } from "../src/extract/html.ts";
import { normalizeLocation, normalizeLocations } from "../src/extract/locations.ts";

describe("location normalization", () => {
  it("normalizes Ohio cities and resolves Ohio metro areas", () => {
    const dayton = normalizeLocation("Beavercreek, Ohio, USA, 45431");
    expect(dayton).toMatchObject({
      canonicalKey: "us|oh|beavercreek",
      city: "Beavercreek",
      state: "OH",
      country: "US",
      metroArea: "Dayton / Wright-Patterson",
      isUs: true,
    });

    const evendale = normalizeLocation("Evendale, OH");
    expect(evendale).toMatchObject({
      canonicalKey: "us|oh|evendale",
      state: "OH",
      metroArea: "Cincinnati / Evendale",
      isUs: true,
    });

    const cleveland = normalizeLocation("Beachwood, OH, US");
    expect(cleveland).toMatchObject({
      state: "OH",
      metroArea: "Cleveland / Northeast Ohio",
      isUs: true,
    });

    const columbus = normalizeLocation("Pickaway County, OH");
    expect(columbus?.metroArea).toBe("Columbus / Central Ohio");

    const swagelok = normalizeLocation("Willoughby Hills,US-OH");
    expect(swagelok).toMatchObject({
      canonicalKey: "us|oh|willoughby-hills",
      city: "Willoughby Hills",
      state: "OH",
      country: "US",
      isUs: true,
    });
  });

  it("handles remote US and non-US locations accurately", () => {
    const remoteUs = normalizeLocation("Remote - United States");
    expect(remoteUs).toMatchObject({
      canonicalKey: "us|__remote__|remote",
      isUs: true,
      isRemote: true,
    });

    const intl = normalizeLocation("Munich, Germany");
    expect(intl?.isUs).toBe(false);
  });

  it("deduplicates multi-location strings", () => {
    const locs = normalizeLocations(["Dayton, OH; Dayton, Ohio, USA", "Seattle, WA"]);
    expect(locs).toHaveLength(2);
    expect(locs.map((l) => l.state)).toEqual(["OH", "WA"]);
  });
});

describe("HTML & JSON-LD parsing", () => {
  it("decodes double-escaped Greenhouse HTML to clean text", () => {
    const raw = "&lt;p&gt;Build &lt;strong&gt;jet engines&lt;/strong&gt;.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;CAD&lt;/li&gt;&lt;li&gt;CFD&lt;/li&gt;&lt;/ul&gt;";
    const text = htmlToText(raw);
    expect(text).toContain("Build jet engines.");
    expect(text).toContain("- CAD");
    expect(text).toContain("- CFD");
  });

  it("extracts schema.org JobPosting from JSON-LD", () => {
    const html = `
      <html><head>
      <script type="application/ld+json">
      {"@context":"https://schema.org","@type":"JobPosting","title":"Propulsion Intern","datePosted":"2026-12-01","employmentType":"INTERN","jobLocation":[{"address":{"addressLocality":"Evendale","addressRegion":"OH","addressCountry":"US"}}],"description":"<p>Turbine test role</p>"}
      </script>
      </head></html>`;
    const postings = extractJsonLdJobPostings(html);
    expect(postings).toHaveLength(1);
    expect(postings[0]?.title).toBe("Propulsion Intern");
  });
});

describe("deterministic job extraction", () => {
  it("extracts full aerospace internship facets", async () => {
    const job = await extractJobDeterministically({
      externalId: "R12345",
      title: "Aerospace Engineering Intern - Summer 2027",
      sourceUrl: "https://example.com/jobs/R12345",
      locationHints: ["Dayton, OH", "Beavercreek, OH"],
      postedAt: "Posted 5 Days Ago",
      workModeHint: "Hybrid",
      descriptionText: `
        Join our propulsion & flight test team working on autonomous aircraft.
        Basic Qualifications:
        - Currently pursuing a Bachelor's or Master's degree in Aerospace Engineering, Mechanical Engineering, or Electrical Engineering.
        - Expected graduation between May 2028 and December 2029 (rising junior or senior).
        - Experience with MATLAB, Simulink, SolidWorks, CFD, and Python.
        Compensation: $28.00 - $36.00 per hour.
        This position requires compliance with ITAR; U.S. Person status required.
        Ability to obtain a DoD Secret security clearance.
      `,
      raw: {},
    });

    expect(job.roleType).toBe("internship");
    expect(job.workMode).toBe("hybrid");
    expect(job.isUs).toBe(true);
    expect(job.payMin).toBe(28);
    expect(job.payMax).toBe(36);
    expect(job.payPeriod).toBe("hourly");
    expect(job.exportControl).toBe("itar");
    expect(job.clearanceLevel).toBe("eligible");
    expect(job.gradYearMin).toBe(2028);
    expect(job.gradYearMax).toBe(2029);
    expect(job.classYears).toContain("junior");
    expect(job.classYears).toContain("senior");
    expect(job.degreeLevels).toEqual(expect.arrayContaining(["bachelors", "masters"]));
    expect(job.majors).toEqual(expect.arrayContaining(["aerospace", "mechanical", "electrical"]));
    expect(job.terms).toContainEqual({ term: "summer", year: 2027 });
    expect(job.skills).toEqual(
      expect.arrayContaining(["MATLAB", "Simulink", "SolidWorks", "CFD", "Python"])
    );
    expect(job.postedAt).toBeTruthy();
  });

  it("normalizes Workday relative dates and unix timestamps", () => {
    const now = new Date("2026-12-20T00:00:00.000Z");
    expect(normalizePostedDate("Posted Today", now)).toBe("2026-12-20T00:00:00.000Z");
    expect(normalizePostedDate("Posted 10 Days Ago", now)).toBe("2026-12-10T00:00:00.000Z");
    expect(normalizePostedDate("1766188800", now)).toBe("2025-12-20T00:00:00.000Z");
  });
});
