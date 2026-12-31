import { describe, expect, it } from "vitest";
import { extractJobDeterministically, normalizePostedDate } from "../src/steps/extract/job.ts";
import { TEST_APP_CONFIG } from "./helpers/config.ts";

const STUDENT_ROLES = TEST_APP_CONFIG.ingest.defaultUiRoleFilter;
import { extractJsonLdJobPostings, htmlToText } from "../src/shared/extract/html.ts";
import { normalizeLocation, normalizeLocations } from "../src/shared/locations.ts";
import {
  groupLocationsByState,
  parseLocationDisplay,
  summarizeLocationsText,
} from "../src/ui/location-display.ts";
import { pickNewestDate } from "../src/adapters/ats/phenom.ts";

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

  it("parses, prioritizes, summarizes, and groups multi-location lists for UI display", () => {
    expect(parseLocationDisplay("Wright-Patterson AFB, OH")).toEqual({
      displayName: "Wright-Patterson AFB, OH",
      label: "Wright-Patterson AFB",
      state: "OH",
    });
    expect(parseLocationDisplay("Dayton, OH (Remote)")).toEqual({
      displayName: "Dayton, OH (Remote)",
      label: "Dayton (Remote)",
      state: "OH",
    });
    expect(parseLocationDisplay("Remote, OH")).toEqual({
      displayName: "Remote, OH",
      label: "Remote",
      state: "OH",
    });
    expect(parseLocationDisplay("Ohio")).toEqual({
      displayName: "Ohio",
      label: "Ohio",
      state: "OH",
    });
    expect(parseLocationDisplay("Remote (US)")).toEqual({
      displayName: "Remote (US)",
      label: "Remote (US)",
      state: null,
    });

    const three = summarizeLocationsText("Huntsville, AL • Dayton, OH • Seattle, WA");
    expect(three.hiddenCount).toBe(0);
    expect(three.visible.map((v) => v.displayName)).toEqual([
      "Dayton, OH",
      "Huntsville, AL",
      "Seattle, WA",
    ]);

    const singleOh = summarizeLocationsText(
      "Clear AFB, AK • Eielson AFB, AK • Edwards AFB, CA • Wright-Patterson AFB, OH • Austin, TX"
    );
    expect(singleOh.visible.map((v) => v.displayName)).toEqual(["Wright-Patterson AFB, OH"]);
    expect(singleOh.hiddenCount).toBe(4);
    expect(singleOh.stateCount).toBe(4);
    expect(singleOh.groups.map((g) => g.label)).toEqual(["OH", "AK", "CA", "TX"]);
    expect(singleOh.groups[1]?.entries).toEqual(["Clear AFB", "Eielson AFB"]);

    const focusedTx = summarizeLocationsText(
      "Clear AFB, AK • Wright-Patterson AFB, OH • Austin, TX • Dyess AFB, TX",
      { focusState: "TX" }
    );
    expect(focusedTx.visible.map((v) => v.displayName)).toEqual(["Austin, TX", "Dyess AFB, TX"]);
    expect(focusedTx.hiddenCount).toBe(2);
    expect(focusedTx.groups.map((g) => g.label)).toEqual(["TX", "AK", "OH"]);

    const grouped = groupLocationsByState(
      [
        { label: "Remote (US)", state: null },
        { label: "Huntsville", state: "AL" },
        { label: "Dayton (Dayton / Wright-Patterson)", state: "OH" },
      ],
      (x) => x
    );
    expect(grouped.stateCount).toBe(2);
    expect(grouped.groups.map((g) => g.label)).toEqual(["OH", "AL", "Other"]);
  });
});

describe("HTML & JSON-LD parsing", () => {
  it("decodes double-escaped Greenhouse HTML to clean text", () => {
    const raw =
      "&lt;p&gt;Build &lt;strong&gt;jet engines&lt;/strong&gt;.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;CAD&lt;/li&gt;&lt;li&gt;CFD&lt;/li&gt;&lt;/ul&gt;";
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
    const job = await extractJobDeterministically(
      {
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
      },
      STUDENT_ROLES
    );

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

  it("extracts Anduril hourly USD pay, Eaton no-comma salary, and Early Career role type", async () => {
    const anduril = await extractJobDeterministically(
      {
        externalId: "A1",
        title: "2027 Electrical Engineer Intern",
        sourceUrl: "https://boards.greenhouse.io/andurilindustries/jobs/1",
        locationHints: ["Ashville, OH"],
        descriptionText:
          "Compensation range: $30 — $45 USD\nThe salary range for this role is an estimate.",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(anduril.payMin).toBe(30);
    expect(anduril.payMax).toBe(45);
    expect(anduril.payCurrency).toBe("USD");
    expect(anduril.payPeriod).toBe("hourly");

    const eaton = await extractJobDeterministically(
      {
        externalId: "E1",
        title: "Program Manager II",
        sourceUrl: "https://eaton.eightfold.ai/careers/job/1",
        locationHints: ["Beachwood, OH, US"],
        descriptionText:
          "The expected annual salary range for this role is $130000 - $190000 a year.",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(eaton.payMin).toBe(130000);
    expect(eaton.payMax).toBe(190000);
    expect(eaton.payPeriod).toBe("annual");

    const earlyCareer = await extractJobDeterministically(
      {
        externalId: "A2",
        title: "2027 Early Career Mechanical Engineer",
        sourceUrl: "https://boards.greenhouse.io/andurilindustries/jobs/2",
        locationHints: ["Costa Mesa, CA"],
        descriptionText: "Full-time mechanical design role.",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(earlyCareer.roleType).toBe("new_grad");
  });

  it("scans titles for U.S. Person / export control and handles SNC headings", async () => {
    const honeywell = await extractJobDeterministically(
      {
        externalId: "H1",
        title: "Electrical Engineering - Summer 2027 Intern (U.S. Person Required)",
        sourceUrl: "https://icfcjb.fa.ocs.oraclecloud.com/job/H1",
        locationHints: ["United States"],
        descriptionText: "Join Honeywell Aerospace this summer.",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(honeywell.exportControl).toBe("us_person");
    expect(honeywell.majors).not.toContain("aerospace");

    const snc = await extractJobDeterministically(
      {
        externalId: "S1",
        title: "IT Service Desk Intern (Summer 2027)",
        sourceUrl: "https://snc.wd1.myworkdayjobs.com/job/S1",
        locationHints: ["Dayton, OH"],
        descriptionText:
          "Sierra Nevada Corporation is an aerospace and national security contractor.\n\nQualifications You Must Have:\n\n- Must be a Sophomore, Junior, or Senior pursuing IT or Computer Science.\n- At least 6 months until graduation after end of internship.\n\nQualifications We Prefer:\n\n- Prior internship experience in aerospace and defense.\n\nEssential Functions:\n\n- Sit at computer.",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(snc.qualificationsText).toContain("Sophomore, Junior, or Senior");
    expect(snc.qualificationsText).not.toContain("Essential Functions");
    expect(snc.classYears).toEqual(expect.arrayContaining(["sophomore", "junior", "senior"]));
    expect(snc.majors).not.toContain("aerospace");
    expect(snc.majors).toContain("computer_science");

    const honeywellExplicitQuals = await extractJobDeterministically(
      {
        externalId: "H2",
        title: "Electrical Engineering - Summer 2027 Intern",
        sourceUrl: "https://icfcjb.fa.ocs.oraclecloud.com/job/H2",
        locationHints: ["United States"],
        descriptionText: "Join Honeywell Aerospace this summer.",
        qualificationsText:
          "MINIMUM QUALIFICATIONS:\n- Currently pursuing a bachelor's degree in Electrical Engineering.\n- Must graduate December 2027 or later.",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(honeywellExplicitQuals.gradYearMin).toBe(2027);
    expect(honeywellExplicitQuals.degreeLevels).toContain("bachelors");
    expect(honeywellExplicitQuals.majors).toContain("electrical");
  });

  it("avoids class-year false positives on full-time roles", async () => {
    const ft = await extractJobDeterministically(
      {
        externalId: "FT1",
        title: "Systems Engineer III",
        employmentType: "Full time",
        sourceUrl: "https://example.com/jobs/FT1",
        locationHints: ["Lone Tree, CO"],
        descriptionText:
          "Work with senior leadership and mentor junior engineers across aerospace and defense programs.",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(ft.roleType).toBe("full_time");
    expect(ft.classYears).toEqual([]);
    expect(ft.majors).not.toContain("aerospace");
  });

  it("keeps degree, class-year, and major regexes conservative against boilerplate false positives", async () => {
    const intern = await extractJobDeterministically(
      {
        externalId: "FP1",
        title: "Aerospace Supply Chain Intern",
        sourceUrl: "https://example.com/jobs/FP1",
        locationHints: ["Dayton, OH"],
        descriptionText:
          "Join our leading aerospace company working with composites, optics, propellants, and data science. You will collaborate with senior leadership and mentor junior engineers during this first-year program. We offer undergraduate internships and host graduate students. Our team supports a.s. and m.s. toolsets.",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(intern.roleType).toBe("internship");
    expect(intern.majors).toEqual([]);
    expect(intern.degreeLevels).toEqual([]);
    expect(intern.classYears).toEqual([]);
    expect(intern.provenance["majors"]).toEqual({ source: "regex", confidence: 0 });
    expect(intern.provenance["degreeLevels"]).toEqual({ source: "regex", confidence: 0 });
    expect(intern.provenance["classYears"]).toEqual({ source: "regex", confidence: 0 });

    const withQuals = await extractJobDeterministically(
      {
        externalId: "FP2",
        title: "Propulsion Intern",
        sourceUrl: "https://example.com/jobs/FP2",
        locationHints: ["Evendale, OH"],
        descriptionText:
          "Help design mechanical assemblies and work alongside senior engineers in aerospace and defense.",
        qualificationsText:
          "Minimum Qualifications:\n- Currently pursuing a B.S. or M.S. in Mechanical Engineering or Aerospace Engineering.\n- Rising junior or senior standing.",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(withQuals.degreeLevels).toEqual(expect.arrayContaining(["bachelors", "masters"]));
    expect(withQuals.majors).toEqual(expect.arrayContaining(["mechanical", "aerospace"]));
    expect(withQuals.classYears).toEqual(expect.arrayContaining(["junior", "senior"]));
    expect(withQuals.provenance["degreeLevels"]).toEqual({ source: "regex", confidence: 0.85 });
  });

  it("picks the newer valid date for Phenom postings with legacy postedDate", () => {
    expect(pickNewestDate("2018-04-22T17:57:54.000+0000", "2026-05-13T14:36:07.243+0000")).toBe(
      "2026-05-13T14:36:07.243+0000"
    );
    expect(pickNewestDate("2026-12-10T00:00:00.000Z", "2026-05-13T00:00:00.000Z")).toBe(
      "2026-12-10T00:00:00.000Z"
    );
  });

  it("detects in-person work mode in body without triggering on in-person interviews", async () => {
    const coop = await extractJobDeterministically(
      {
        externalId: "A3",
        title: "2027 Product Data Quality Co-op",
        sourceUrl: "https://boards.greenhouse.io/andurilindustries/jobs/3",
        locationHints: ["Santa Ana, CA"],
        descriptionText:
          "Anduril Industries is a defense technology company with a mission to transform U.S. capabilities.\n\nABOUT THE JOB\n\nWe are seeking a Product Data Quality co-op for winter 2027! This is a paid, in-person co-op.\n\nUS Hourly Range\n$32 — $45 USD",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(coop.workMode).toBe("onsite");
    expect(coop.payMin).toBe(32);
    expect(coop.payMax).toBe(45);
    expect(coop.payPeriod).toBe("hourly");
    expect(coop.summarySnippet).toMatch(/^We are seeking a Product Data Quality co-op/);
    expect(coop.summarySnippet).not.toContain("defense technology company");

    const interviewOnly = await extractJobDeterministically(
      {
        externalId: "A4",
        title: "Systems Engineer",
        sourceUrl: "https://example.com/jobs/4",
        locationHints: ["Dayton, OH"],
        descriptionText: "Final round consists of an in-person interview with the hiring team.",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(interviewOnly.workMode).toBe("unspecified");
  });

  it("skips boilerplate intros and trailing Phenom Skills lists in summary snippets", async () => {
    const ge = await extractJobDeterministically(
      {
        externalId: "G1",
        title: "US Communications Intern - Summer 2027",
        sourceUrl: "https://careers.geaerospace.com/global/en/job/G1",
        locationHints: ["Evendale, OH"],
        descriptionText:
          "Job Description Summary. An internship with GE Aerospace Communications provides valuable exposure to global communications.\n\nSkills: content creation, editing, writing",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(ge.majors).not.toContain("aerospace");
    expect(ge.summarySnippet).toMatch(/^An internship with GE Aerospace Communications/);
    expect(ge.summarySnippet).not.toContain("Skills:");

    const snc = await extractJobDeterministically(
      {
        externalId: "S2",
        title: "Mechanical Engineer Intern (Summer 2027)",
        sourceUrl: "https://snc.wd1.myworkdayjobs.com/job/S2",
        locationHints: ["Dayton, OH"],
        descriptionText:
          "Come start your career with some of the brightest minds in the country! As a Mechanical Engineering Intern, you will design flight hardware.",
        raw: {},
      },
      STUDENT_ROLES
    );
    expect(snc.summarySnippet).toMatch(/^As a Mechanical Engineering Intern/);
  });
});
