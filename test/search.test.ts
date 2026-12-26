import { describe, expect, it } from "vitest";
import { buildFtsQuery } from "../src/db/jobs.ts";
import { buildRawObjectKey } from "../src/storage/r2.ts";
import {
  formatPay,
  parseSearchFiltersFromParams,
  sanitizeFtsSnippet,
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
});
