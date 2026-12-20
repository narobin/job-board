# AGENTS.md — Instructions for Coding Agents

Welcome! Follow these conventions whenever making changes in this repository.

## Mandatory Rule: Always Keep Docs in Sync

**After ANY code, schema, config, adapter, catalog, route, or workflow change, update the affected documentation in the same task before finishing:**

- [`README.md`](README.md) — update counts, commands, quick start, or doc links when they change.
- [`docs/architecture.md`](docs/architecture.md) — bindings, routes, layout, or high-level design decisions.
- [`docs/database.md`](docs/database.md) — migrations, tables, indexes, FTS5 triggers, archive/sanity rules, or R2 layout.
- [`docs/scrapers.md`](docs/scrapers.md) — adapter contract, HTTP client, retry/budget logic, or any added/modified adapter.
- [`docs/extraction.md`](docs/extraction.md) — deterministic extractors, location normalization, provenance, reparse, or Clef AI.
- [`docs/catalog.md`](docs/catalog.md) + [`data/catalog-tracker.json`](data/catalog-tracker.json) — whenever companies are added, paused, removed, or moved between tiers.
- [`docs/operations.md`](docs/operations.md) — dev setup, migrations, `/__dev/*` endpoints, cron/queue behavior, secrets, or troubleshooting notes.

## Stack & Environment Conventions

- **Runtime:** Cloudflare Workers (`compatibilityDate: "2026-12-01"`, `nodejs_compat`) + Hono SSR (`hono/jsx`). Keep the frontend lightweight SSR; do not introduce a client-side SPA framework unless explicitly requested.
- **Tooling:** Use the **`cf` CLI** + [`cloudflare.config.ts`](cloudflare.config.ts) (do **not** introduce `wrangler.toml` / `wrangler.jsonc` unless explicitly asked). Vite + `@cloudflare/vite-plugin` exists solely as `cf`'s dev/build runner.
- **Node shell:** Node.js `22.24.0` LTS is provided by `devenv` (`devenv shell -- <cmd>` if `direnv` isn't active in your shell).
- **TypeScript:** Strict mode with `noUncheckedIndexedAccess` and `allowImportingTsExtensions` — keep `.ts`/`.tsx` extensions on relative imports.
- **Config boundary:** Do **not** import `src/config/app.config.ts` from `cloudflare.config.ts` (it triggered a Vite SSR module-graph error during `cf dev`). Keep `triggers.scheduled({ schedule })` mirrored manually with `APP_CONFIG.scrapeCron` and note any change in both places.

## Key Engineering Rules

- **Verify ATS endpoints live before enabling:** Never guess ATS hostnames, Workday sites, Greenhouse tokens, or Ashby slugs. Probe with a small read-only request first; if unverified or blocked, keep `enabled: false` and document why in `data/catalog-tracker.json` and `docs/catalog.md`.
- **Preserve partial progress & worker budgets:**
  - Respect the `12 MB` response cap in `src/scrapers/http.ts` (never fetch huge `?content=true` blobs like Anduril's 47 MB board).
  - Return `ListJobsResult` (`truncated: true`) on mid-pagination errors/`429`s so partial scrapes save data without falsely archiving listings.
  - Never silently drop unseen jobs when `detailFetchBudget` runs out; store summary rows with `extraction_meta_json.detailPending = true`.
  - Compare raw fetched counts (`rawCount < total`) rather than deduplicated `summaries.length` when setting `truncated`.
- **R2 hygiene:** Never embed timestamps in R2 object keys. Keep one deterministic key (`raw/<company>/<external_id>.json.gz`) overwritten in place and deleted on archive.
- **Clef AI:** Leave `APP_CONFIG.ai.enabled = false` unless the user explicitly asks to enable it (and test on single jobs via `/__dev/enrich/:jobId` first).
- **Secrets & state:** Never commit `.dev.vars`, `.cloudflare/`, `.devenv*`, `node_modules/`, or API keys.
- **Dev triggers:** Keep `/__dev/*` strictly guarded by `ENVIRONMENT === "development"`.

## Required Verification Before Finishing Code Changes

Run all three (use `devenv shell -- ...` if needed):
```bash
npm run typecheck
npm test
npm run build
```
For scraper or extraction changes, also verify against live endpoints or fixtures (e.g., via Miniflare against `.cloudflare/output/v1/workers/default/bundle/index.js` or `POST /__dev/scrape/<slug>?maxDetails=5`). Remember `cf dev` may stall in non-TTY background shells.

## Repository Hygiene

- Do not leave one-off probe scripts, raw downloaded HTML/JSON dumps, or unused files inside the repository.
- Keep commits clean and scoped; avoid editing unrelated code.
