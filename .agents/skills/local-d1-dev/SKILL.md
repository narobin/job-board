---
name: local-d1-dev
description: Use when starting cf dev, applying local D1 SQLite migrations, running /__dev/* trigger endpoints, or verifying the built Worker bundle with Miniflare.
---

# Local D1 & Worker Development

## Steps

1. **Initialize local D1 state** by running `cf dev` in an interactive terminal once:
   ```bash
   devenv shell -- npm run dev
   ```
   Wait until Miniflare creates `.cloudflare/state/v3/d1/miniflare-D1DatabaseObject/<hash>.sqlite`.
2. **Apply unapplied SQL migrations** cleanly inside transactions:
   ```bash
   devenv shell -- node .agents/skills/local-d1-dev/scripts/apply-local-migrations.mjs
   ```
   This applies sorted `*.sql` files from `migrations/` and records each applied filename in `d1_migrations`.
3. **Use `/__dev/*` trigger endpoints** (default port `5173`):
   - `POST /__dev/sync` — sync `src/config/companies/` into D1 (marks removed configs `enabled = 0`)
   - `POST /__dev/scrape` — scrape all enabled companies inline
   - `POST /__dev/scrape?mode=queue` — enqueue all enabled companies onto `SCRAPE_QUEUE`
   - `POST /__dev/scrape/<slug>?maxDetails=5` — scrape a single company with bounded detail fetches
   - `POST /__dev/reparse/<slug>` — re-run deterministic extraction from R2 payloads without HTTP
   - `POST /__dev/enrich/<jobId>` — test Clef AI enrichment on a single job
4. **Automated Worker bundle verification** (when not testing interactively):
   ```bash
   devenv shell -- npm run build
   ```
   Then run Miniflare against the built bundle at `.cloudflare/output/v1/workers/default/bundle/index.js`.
5. **Run verification suite** before finishing:
   ```bash
   devenv shell -- npm run check
   ```

## Gotchas

- **`cf dev` in background shells:** In non-TTY backgrounded shells, `cf dev` may bind TCP without flushing HTTP responses. Run `npm run dev` in an interactive terminal, or build with `npm run build` and dispatch via Miniflare for automated checks.
- **`cf d1 list --local` returns `[]`:** Until a remote D1 UUID `id` is configured in `cloudflare.config.ts`, `cf d1 migrations apply` rejects non-UUID names; use `apply-local-migrations.mjs` for local SQLite state.
- **`/__dev/*` guard:** All `/__dev/*` routes in `src/routes/dev.ts` return `404` unless `ENVIRONMENT === "development"`.
