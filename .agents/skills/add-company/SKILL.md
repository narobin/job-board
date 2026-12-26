---
name: add-company
description: Use when adding, pausing, removing, or updating companies in data/companies.json, seeding D1 with npm run db:seed, or updating data/research-backlog.json.
---

# Add, Pause, or Update a Catalog Company

## Steps

1. **Probe the live ATS endpoint first** using read-only requests in [the probe checklist](./references/probe-checklist.md). Never guess board tokens, Workday sites/tenants, or Ashby slugs.
2. **Add or update the entry in `data/companies.json`** conforming to `CompanyConfigSchema` (`src/config/company-schema.ts`):
   - `slug`: unique lowercase kebab-case matching `/^[a-z0-9-]+$/`.
   - `enabled`: set `true` only after live endpoint verification succeeds; otherwise set `enabled: false` and set `pausedReason` (required by both Zod and D1 `CHECK` constraint).
   - `maxDetailFetches`: set `60`–`100` on large boards that require per-job detail requests (`workday`, `json_ld_html`, `successfactors`, `radancy`, `icims`, `greenhouse` with `includeContent: false`, or `fetchDetails: true`).
3. **Keep research backlog disjoint and README counts accurate**:
   - Remove any newly added company's slug from `data/research-backlog.json`'s `candidates` array (optionally add research-only notes under `companyResearch[slug]` without duplicating seed fields).
   - Update headline counts in `README.md` if total, enabled, or paused counts changed (`test/adapters.test.ts` enforces exact parity).
4. **Validate and seed into D1**:
   ```bash
   devenv shell -- npm run db:seed -- --dry-run
   devenv shell -- npm run db:seed -- --local
   ```
5. **Verify static checks and live scraping**:
   ```bash
   devenv shell -- npm run check
   xh POST "localhost:5173/__dev/scrape/<slug>?maxDetails=5"
   ```

## Gotchas

- **Removing a company:** Removing an entry from `data/companies.json` causes `npm run db:seed` to soft-disable its D1 row (`enabled = 0, paused_reason = 'Removed from seed catalog'`), preserving foreign keys from `jobs` and `scrape_runs`.
- **Blocked or client-side boards:** Keep unshipped leads in `data/research-backlog.json` (`candidates`), or include them in `data/companies.json` with `enabled: false` and a concrete `pausedReason` (never both).
- **Huge inline boards:** Avoid `includeContent: true` on oversized Greenhouse boards exceeding `APP_CONFIG.http.maxResponseBytes` (`12 MB`); fetch summary lists and hydrate per-job details with a bounded `maxDetailFetches`.
- **Renaming a company:** Changing `name` in `data/companies.json` and re-seeding automatically cascades to `jobs.company_name` and `jobs_fts` via the `companies_rename_jobs` SQLite trigger.
