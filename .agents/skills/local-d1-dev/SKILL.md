---
name: local-d1-dev
description: Use when starting cf dev, applying local D1 SQLite migrations, seeding data/companies.json into D1, running /__dev/* endpoints, configuring USAJobs/R2 ops, or troubleshooting scrapers.
---

# Local D1, Seeding & Worker Operations

## Steps

1. **Initialize local D1 state** by running `cf dev` in an interactive terminal once:
   ```bash
   devenv shell -- npm run dev
   ```
   Wait until Miniflare creates `.cloudflare/state/v3/d1/miniflare-D1DatabaseObject/<hash>.sqlite`.
2. **Generate Worker `Env` types** (automatic in `npm run check`, or run standalone after changing `cloudflare.config.ts`):
   ```bash
   devenv shell -- npm run typegen
   ```
3. **Apply unapplied SQL migrations** cleanly inside transactions:
   ```bash
   devenv shell -- node .agents/skills/local-d1-dev/scripts/apply-local-migrations.mjs
   ```
   This applies sorted `*.sql` files from `migrations/` (with foreign keys toggled off during table rebuilds) and records each filename in `d1_migrations`.
4. **Seed `data/companies.json` into D1** (validates against `CompanyConfigSchema` and `data/research-backlog.json` disjointness; never overwrites scrape status columns):
   ```bash
   devenv shell -- npm run db:seed -- --dry-run   # validate & preview diff
   devenv shell -- npm run db:seed -- --local     # apply to local Miniflare SQLite
   devenv shell -- npm run db:seed -- --remote    # print/apply SQL via `cf d1 execute`
   ```
5. **Use `/__dev/*` trigger endpoints** (default port `5173`, `ENVIRONMENT === "development"` only):
   - `POST /__dev/scrape` — scrape all enabled companies inline
   - `POST /__dev/scrape?mode=queue` — enqueue all enabled companies onto `SCRAPE_QUEUE`
   - `POST /__dev/scrape/<slug>?maxDetails=5` — scrape a single company with bounded detail fetches
   - `POST /__dev/reparse/<slug>` — re-run deterministic extraction from R2 payloads without HTTP
   - `POST /__dev/enrich/<jobId>` — test Clef AI enrichment on a single job
6. **Automated Worker bundle verification** (when not testing interactively):
   ```bash
   devenv shell -- npm run build
   ```
   Then run Miniflare against `.cloudflare/output/v1/workers/default/bundle/index.js`.
7. **Run full verification** before finishing:
   ```bash
   devenv shell -- npm run check
   ```

## Operations Reference

### Enabling USAJobs (`afrl-usajobs`, `nasa-glenn-pathways`)

1. Request a free API key at https://developer.usajobs.gov/.
2. Copy `.dev.vars.example` to `.dev.vars` (gitignored) and populate `USAJOBS_API_KEY` and `USAJOBS_USER_AGENT` (your registered email). Set both as Worker secrets in production via `cf`.
3. Both secret bindings are declared unconditionally in `cloudflare.config.ts` so `cf dev` loads them from `.dev.vars`.

### Production R2 Lifecycle Rules

Configure once in the Cloudflare dashboard or via `cf`:

- `raw/` prefix: expire after **45 days** (safety net for orphaned objects)
- `debug/` prefix: expire after **7 days**
- Incomplete multipart uploads: abort after **7 days**

### CI & Pre-Commit Hooks

- `.github/workflows/ci.yml` runs `npm run check` (`typegen`, `fmt:check`, `typecheck`, `lint`, `arch`, `knip`, `test:migrations`, `test`, `build`), `npm audit --omit=dev --audit-level=high`, and `gitleaks`.
- `devenv.nix` installs `end-of-file-fixer`, `trim-trailing-whitespace`, `gitleaks`, `oxfmt --check`, `oxlint`, and `actionlint`.

## Gotchas & Troubleshooting

- **`cf dev` in background shells:** May bind TCP without flushing HTTP responses; run in an interactive terminal or verify built bundles via Miniflare.
- **`cf d1 list --local` returns `[]`:** Use `apply-local-migrations.mjs` and `npm run db:seed -- --local` for local Miniflare SQLite state.
- **Eightfold HTTP `429` (`eaton`, `caci`):** PCSX hard-caps `pageSize` at `10`. Keep `pageDelayMs: 1200` and bounded `maxPages`; partial progress is saved with `skipped_sanity`.
- **Large Greenhouse boards (`anduril`):** `?content=true` exceeds 47 MB. Use `includeContent: false` with bounded `maxDetailFetches`.
- **`status = 'skipped_sanity'`:** Usually caused by `maxPages` capping below `total`, mid-pagination `429`, or a >60% board drop. Check `error_message` on `/status`.
- **Missing Ohio matches:** Inspect raw strings in `job_locations.location_raw` (e.g., ISO `US-OH` codes handled in `src/shared/locations.ts`).
- **`*.icims.com` DNS / client-side Algolia (`peraton`):** Keep `enabled: false` with `pausedReason` set in `data/companies.json`.
- **`/__dev/*` guard:** All `/__dev/*` routes return `404` outside `ENVIRONMENT === "development"`.
