import { describe, expect, it } from "vitest";
import { buildFtsQuery } from "../src/db/jobs.ts";
import { buildRawObjectKey } from "../src/storage/r2.ts";
import {
  formatPay,
  formatRelativeDate,
  formatShortAge,
  isQualificationsDuplicate,
  parseSearchFiltersFromParams,
  sanitizeFtsSnippet,
  truncatePostingText,
} from "../src/utils/format.ts";

describe("search & formatting helpers", () => {
  it("builds safe FTS5 queries supporting phrases and prefix terms", () => {
    expect(buildFtsQuery('propulsion "flight test"')).toBe('propulsion* "flight test"');
    expect(buildFtsQuery("   ")).toBeNull();
    expect(buildFtsQuery("CAD:FEA*")).toBe("CADFEA*");
  });

  it("sanitizes FTS snippets while preserving <mark> tags", () => {
    expect(sanitizeFtsSnippet("<script>x</script> <mark>CFD</mark>")).toBe(
      "&lt;script&gt;x&lt;/script&gt; <mark>CFD</mark>"
    );
  });

  it("builds deterministic R2 raw keys", () => {
    expect(buildRawObjectKey("ge-aerospace", "R/12345")).toBe("raw/ge-aerospace/R_12345.json.gz");
  });

  it("formats pay ranges across periods", () => {
    expect(formatPay(28, 36, "USD", "hourly")).toBe("$28–$36/hr");
    expect(formatPay(80000, 110000, "USD", "annual")).toBe("$80,000–$110,000/yr");
    expect(formatPay(null, null, null, null)).toBeNull();
  });

  it("defaults UI role filter to internships/co-ops/fellowships and state to all US", () => {
    const f = parseSearchFiltersFromParams(new URL("http://localhost/?q=turbine"));
    expect(f.state).toBeUndefined();
    expect(f.allRoles).toBe(false);
    expect(f.roleTypes).toEqual(["internship", "coop", "fellowship"]);

    const all = parseSearchFiltersFromParams(new URL("http://localhost/?role=all&state=oh"));
    expect(all.allRoles).toBe(true);
    expect(all.state).toBe("OH");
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
