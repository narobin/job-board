import { describe, expect, it } from "vitest";
import { buildFtsQuery } from "../src/adapters/d1/jobs-read.ts";
import { buildRawObjectKey } from "../src/adapters/r2/raw-payloads.ts";
import { parseSearchFiltersFromParams } from "../src/steps/queries/filters.ts";
import { TEST_APP_CONFIG } from "./helpers/config.ts";
import {
  formatPay,
  formatRelativeDate,
  formatShortAge,
  isQualificationsDuplicate,
  sanitizeFtsSnippet,
  truncatePostingText,
} from "../src/ui/format.ts";

describe("search & formatting helpers", () => {
  it("builds safe FTS5 queries supporting phrases and prefix terms", () => {
    expect(buildFtsQuery('propulsion "flight test"')).toBe('propulsion* "flight test"');
    expect(buildFtsQuery("   ")).toBeNull();
    expect(buildFtsQuery("CAD:FEA*")).toBe("CADFEA*");
    expect(buildFtsQuery("Lean / Six Sigma")).toBe("Lean* Six* Sigma*");
    expect(buildFtsQuery("C++")).toBe('"C++"');
    expect(buildFtsQuery("R&D")).toBe('"R&D"');
    expect(buildFtsQuery("178C:foo")).toBe("178Cfoo*");
    expect(buildFtsQuery("/// &&&")).toBeNull();
    expect(buildFtsQuery('"///"')).toBeNull();
  });

  it("sanitizes FTS snippets while preserving <mark> tags", () => {
    expect(sanitizeFtsSnippet("<script>x</script> <mark>CFD</mark>")).toBe(
      "&lt;script&gt;x&lt;/script&gt; <mark>CFD</mark>"
    );
  });

  it("builds deterministic R2 raw keys", () => {
    expect(buildRawObjectKey("ge-aerospace", "R/12345", TEST_APP_CONFIG.r2.rawPrefix)).toBe(
      "raw/ge-aerospace/R_12345.json.gz"
    );
  });

  it("formats pay ranges across periods", () => {
    expect(formatPay(28, 36, "USD", "hourly")).toBe("$28–$36/hr");
    expect(formatPay(80000, 110000, "USD", "annual")).toBe("$80,000–$110,000/yr");
    expect(formatPay(null, null, null, null)).toBeNull();
  });

  it("defaults role filter to all US roles and supports explicit internship filtering", () => {
    const f = parseSearchFiltersFromParams(
      new URL("http://localhost/?q=turbine"),
      TEST_APP_CONFIG.db
    );
    expect(f.state).toBeUndefined();
    expect(f.allRoles).toBe(true);
    expect(f.roleTypes).toBeUndefined();

    const intern = parseSearchFiltersFromParams(
      new URL("http://localhost/?role=internship,coop,fellowship&state=oh"),
      TEST_APP_CONFIG.db
    );
    expect(intern.allRoles).toBe(false);
    expect(intern.roleTypes).toEqual(["internship", "coop", "fellowship"]);
    expect(intern.state).toBe("OH");
  });

  it("formats compact ages, missing dates, and deduplicates qualifications cleanly", () => {
    expect(formatRelativeDate(null)).toBe("Never");
    expect(formatShortAge(null)).toBe("—");
    expect(formatShortAge(new Date(Date.now() - 3 * 86_400_000).toISOString())).toBe("3d");

    const quals =
      "Must be pursuing a bachelor's degree in Mechanical Engineering or Aerospace Engineering.";
    const desc = `About the job\n\nRequired Qualifications\n- ${quals}\n- Returning to school.`;
    expect(isQualificationsDuplicate(quals, desc)).toBe(true);
    expect(
      isQualificationsDuplicate("Must hold active TS/SCI clearance with polygraph.", desc)
    ).toBe(false);

    const truncated = truncatePostingText("Alpha beta gamma.\n\nDelta epsilon zeta eta.", 22);
    expect(truncated.truncated).toBe(true);
    expect(truncated.text).toBe("Alpha beta gamma.…");
  });
});
