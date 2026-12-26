---
name: add-company
description: Use when adding, pausing, removing, or moving companies in src/config/companies/ or updating data/research-backlog.json.
---

# Add, Pause, or Update a Catalog Company

## Steps

1. **Choose the sector module** under `src/config/companies/`:
   - `primes.ts` — Tier 1 aerospace & defense primes
   - `dayton-defense.ts` — Dayton / Wright-Patterson defense & engineering employers
   - `supply-chain.ts` — Propulsion, materials, structures, and manufacturing suppliers
   - `autonomy-adjacent.ts` — Autonomy, UAS, eVTOL, space, robotics, and federal research
2. **Probe the live ATS endpoint first** using read-only requests in [the probe checklist](./references/probe-checklist.md). Never guess board tokens, Workday sites/tenants, or Ashby slugs.
3. **Add or update the company entry** conforming to `CompanyConfigSchema` (`src/config/companies/schema.ts`):
   - `slug`: unique lowercase kebab-case matching `/^[a-z0-9-]+$/`.
   - `enabled`: set `true` only after live endpoint verification succeeds; otherwise set `enabled: false` and set `pausedReason` on the company entry.
   - `maxDetailFetches`: set `60`–`100` on large boards that require per-job detail requests (`workday`, `json_ld_html`, `successfactors`, `radancy`, `icims`, `greenhouse` with `includeContent: false`, or `fetchDetails: true`).
4. **Verify static checks and invariants**:
   ```bash
   devenv shell -- npm run check
   ```
5. **Verify live scraping** against local dev (`cf dev` via `npm run dev` in an interactive terminal):
   ```bash
   xh POST "localhost:5173/__dev/scrape/<slug>?maxDetails=5"
   ```
6. **Keep research backlog disjoint and README counts accurate**:
   - Remove any newly added company's slug from `data/research-backlog.json`'s `candidates` array (optionally add research-only notes like `parent`, `internProgramUrl`, `lastProbeCount`, or `ohioHits` under `companyResearch[slug]` without duplicating production fields).
   - Update headline counts in `README.md` if total, enabled, or paused counts changed (`npm run invariants` enforces exact parity).

## Gotchas

- **Secret-gated adapters:** Adapters requiring API credentials (such as `usajobs`) require those secrets locally (`.dev.vars`) and in production (`cf` secrets); if unconfigured, keep `enabled: false` with `pausedReason` set.
- **Blocked or client-side boards:** If a career site relies on unreachable hosts, bot walls, or client-side search with no verified public API, either keep it in `data/research-backlog.json` (`candidates`, preferred for unshipped employers) or add it to `src/config/companies/` with `enabled: false` and a concrete `pausedReason` (never both).
- **Removing a company:** Removing an entry from `src/config/companies/` causes `syncCompaniesToDb()` (`POST /__dev/sync`) to mark its D1 row `enabled = 0` rather than deleting it, preserving foreign keys from `jobs` and `scrape_runs`.
- **Huge inline boards:** Avoid enabling full-content list endpoints on oversized boards that exceed the HTTP client's `12 MB` streaming cap (e.g., Greenhouse `includeContent: true`); fetch summary lists and hydrate per-job details with a bounded `maxDetailFetches`.
