# AeroSearch OH

Aerospace-industry internship & early-career search engine built on **Cloudflare Workers + Hono SSR**, **D1 + FTS5**, **R2**, **Queues**, **Cron Triggers**, and optional **Workers AI (`@cf/cloudflare/clef-flash`)**, configured with the **`cf` CLI** and **`cloudflare.config.ts`**.

## Highlights

- **Search engine, not a walled garden:** Extracts structured metadata (term/season, canonical location + Ohio metro area, degree level, majors, work mode, pay range, US citizenship / ITAR / clearance, grad/class years, skills, posting age) and links directly to original employer postings.
- **US-wide ingestion, Ohio focus:** Ingests all US roles from **68 curated companies** (`67` enabled, `1` paused); UI defaults to All US location with a quick Ohio toggle + metro drill-down, and `internship,coop,fellowship` role filter (switchable to All Roles).
- **Canonical locations:** Dedicated `locations` table + `job_locations` join table preserving raw ATS strings while keeping state/city/metro facets consistent.
- **12 registered ATS adapters:** `greenhouse`, `ashby`, `lever`, `workday`, `oracle_hcm`, `phenom`, `eightfold`, `successfactors`, `radancy`, `icims`, `usajobs`, and `json_ld_html`.
- **R2 storage hygiene:** One deterministic gzipped object per active job (`raw/<company>/<external_id>.json.gz`), overwritten in place on re-scrape and deleted on archive after `3` missed complete runs (configurable).
- **Optional Clef AI enrichment:** Disabled by default (`APP_CONFIG.ai.enabled = false`) during deterministic scraper development.
- **No auth in v1:** Public search engine, company directory (`/companies`), and read-only `/status`, rendered as pure HTML/CSS with self-hosted **Instrument Sans** (variable) + **IBM Plex Mono** and automatic `prefers-color-scheme` light/dark theming.

## Quick Start

This repo uses **Nix / `devenv` / `direnv`** for Node.js `22.24.0` LTS:

```bash
direnv allow          # or prefix commands with: devenv shell -- <cmd>
npm install
npm run dev           # starts `cf dev` (Vite + @cloudflare/vite-plugin, usually http://localhost:5173)
```

> **Local D1 schema:** On first run, follow [docs/operations.md#local-d1-migrations](docs/operations.md#local-d1-migrations) to apply [`migrations/0001_initial_schema.sql`](migrations/0001_initial_schema.sql) to the Miniflare SQLite file (until a real D1 UUID `id` is added to `cloudflare.config.ts`).

### Common Local Triggers (`ENVIRONMENT=development`)

```bash
xh POST localhost:5173/__dev/sync                          # sync company config -> D1
xh POST localhost:5173/__dev/scrape                        # scrape all enabled companies inline
xh POST "localhost:5173/__dev/scrape?mode=queue"           # fan out via SCRAPE_QUEUE
xh POST "localhost:5173/__dev/scrape/anduril?maxDetails=25"
xh POST localhost:5173/__dev/reparse/pivot-robotics        # re-parse from R2 without HTTP
```

_(Or use `curl -X POST` in place of `xh POST`.)_

## Verification Commands

```bash
npm run check         # fmt:check, typecheck, lint, arch, knip, invariants, test:migrations, test, build
npm run fmt           # format files with oxfmt
npm run lint:fix      # auto-fix oxlint issues
npm run test:coverage # vitest run --coverage
```

## Documentation

- [docs/architecture.md](docs/architecture.md) — system overview, bindings, routes, layout, design decisions
- [`src/config/companies/`](src/config/companies/) — single source of truth for shipped companies (enabled + paused with `pausedReason`)
- [`data/research-backlog.json`](data/research-backlog.json) — unshipped employer candidates and research-only metadata (disjoint from production config)
- [docs/catalog-research.md](docs/catalog-research.md) — archived Pass 1 research snapshot
- [docs/operations.md](docs/operations.md) — `devenv`, local migrations, `/__dev/*`, queues/cron, USAJobs setup, troubleshooting
- [AGENTS.md](AGENTS.md) — instructions and maintenance rules for future coding agents
