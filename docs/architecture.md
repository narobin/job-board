# Architecture

**AeroSearch OH** is a single-Worker **Cloudflare Workers + Hono SSR** search engine for aerospace and adjacent engineering internships, co-ops, and early-career postings with an Ohio focus. It ingests **all US postings** from a curated TypeScript catalog, extracts rich structured metadata into **D1 (SQLite) + FTS5**, archives raw gzipped payloads in **R2**, and links directly to the original employer postings.

## System Diagram

```mermaid
flowchart TD
    Cron["Cron Trigger (0 6 * * * UTC)"] --> Orchestrator["src/jobs/orchestrator.ts"]
    Dev["/__dev/* (development only)"] --> Orchestrator
    Catalog["src/config/companies/"] --> Orchestrator

    Orchestrator --> Sync["Sync companies table (D1)"]
    Orchestrator --> SQ["SCRAPE_QUEUE (maxBatchSize: 1, DLQ)"]
    Orchestrator -.->|"inline mode (dev)"| Runner["src/jobs/scrape-company.ts"]

    SQ --> Runner
    Runner --> Registry["src/scrapers/registry.ts (12 adapters)"]
    Registry --> Ext["External ATS / Career Sites"]
    Runner --> R2["R2: raw/<company>/<external_id>.json.gz"]
    Runner --> Extract["src/extract/deterministic.ts"]
    Extract --> DB["D1 SQLite + FTS5 (jobs_fts)"]
    Runner -.->|"if ai.enabled && ambiguous"| EQ["ENRICH_QUEUE (maxBatchSize: 5)"]
    EQ --> Clef["src/extract/clef.ts (@cf/cloudflare/clef-flash)"]
    Clef --> DB

    Browser["Browser / API Client"] --> Hono["src/index.ts (Hono SSR + /api/*)"]
    Hono --> DB
    Hono --> External["Original Employer Posting URLs"]
```

## Runtime & Build Stack

- **Worker entrypoint:** [`src/index.ts`](../src/index.ts) exports `{ fetch, scheduled, queue }`.
- **Web & SSR layer:** Hono (`hono/jsx`) renders semantic HTML with zero client-side JS or SPA framework. Styles live in [`public/styles.css`](../public/styles.css) (served as an immutable static asset via `/styles.css?v=<hash>`, with hash parity enforced by `scripts/check-repo-invariants.mjs`) using CSS custom properties for an archival paper / warm graphite palette with automatic pure-CSS `prefers-color-scheme` light/dark switching.
- **Static assets (`public/`):** Self-hosted variable UI font **Instrument Sans** (`400–700`, 29 KB) and **IBM Plex Mono** (`400`/`500`, 14 KB each) under `public/fonts/`, an adaptive light/dark SVG favicon at `public/favicon.svg`, and `public/_headers` for immutable font caching — served automatically by Cloudflare Workers Static Assets via `@cloudflare/vite-plugin`.
- **CLI & config:** Uses Cloudflare's **`cf` CLI** (`v1.2.0`) with typed configuration in [`cloudflare.config.ts`](../cloudflare.config.ts).
- **Why Vite is present:** New `cf` projects delegate bundling, local dev, and HMR to **Vite + `@cloudflare/vite-plugin`** (configured in [`vite.config.ts`](../vite.config.ts)). The frontend itself is still pure server-rendered Hono JSX running inside `workerd` (Miniflare).
- **Dev environment:** [`devenv.nix`](../devenv.nix) + [`.envrc`](../.envrc) provide Node.js `22.24.0` LTS and `npm`.

## Cloudflare Bindings

Declared in [`cloudflare.config.ts`](../cloudflare.config.ts) and typed in [`src/types/env.ts`](../src/types/env.ts):

| Binding              | Type       | Resource / Name               | Notes                                                                                                 |
| -------------------- | ---------- | ----------------------------- | ----------------------------------------------------------------------------------------------------- |
| `ENVIRONMENT`        | Text var   | `development` \| `production` | Guards `/__dev/*` endpoints (returns `404` outside `development`)                                     |
| `DB`                 | D1         | `ohio-aero-jobs-db`           | Relational tables + FTS5 search index                                                                 |
| `RAW_BUCKET`         | R2         | `ohio-aero-jobs-raw`          | Gzipped raw payloads, one deterministic key per active job                                            |
| `SCRAPE_QUEUE`       | Queue      | `ohio-aero-scrape-queue`      | Producer + consumer (`maxBatchSize: 1`, `maxRetries: 2`, DLQ `ohio-aero-scrape-dlq`)                  |
| `ENRICH_QUEUE`       | Queue      | `ohio-aero-enrich-queue`      | Producer + consumer (`maxBatchSize: 5`, `maxRetries: 2`) for optional Clef AI enrichment              |
| `AI`                 | Workers AI | _(commented out)_             | Uncomment when flipping `APP_CONFIG.ai.enabled = true` (keeps offline dev free of remote connections) |
| `USAJOBS_API_KEY`    | Secret     | prod only (or `.dev.vars`)    | Required to enable `afrl-usajobs` and `nasa-glenn-pathways`                                           |
| `USAJOBS_USER_AGENT` | Secret     | prod only (or `.dev.vars`)    | Contact email / UA header required by USAJobs API                                                     |

## HTTP Routes

| Route                                                                            | Handler                                           | Purpose                                                                                                                |
| -------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `GET /`                                                                          | [`src/routes/pages.tsx`](../src/routes/pages.tsx) | SSR internship/job search feed (FTS5 + role-scoped facets + `?view=compact\|preview` + pagination)                     |
| `GET /jobs/:id`                                                                  | [`src/routes/pages.tsx`](../src/routes/pages.tsx) | Extracted metadata detail view + external apply link (hides unspecified fields, deduplicates qualifications)           |
| `GET /companies`                                                                 | [`src/routes/pages.tsx`](../src/routes/pages.tsx) | Filterable hairline directory of curated Ohio employers                                                                |
| `GET /companies/:slug`                                                           | [`src/routes/pages.tsx`](../src/routes/pages.tsx) | Company profile with `?tab=intern\|ohio\|all` quick-filter tabs (defaults to `intern` when active internships exist)   |
| `GET /status`                                                                    | [`src/routes/pages.tsx`](../src/routes/pages.tsx) | Read-only scrape health summary and recent `scrape_runs`                                                               |
| `GET /fonts/*`, `/styles.css`, `/favicon.svg`                                    | `public/`                                         | Static self-hosted webfonts (`Instrument Sans`, `IBM Plex Mono`), stylesheet (`immutable` w/ `?v=<hash>`), and favicon |
| `GET /health`                                                                    | [`src/index.ts`](../src/index.ts)                 | Lightweight health JSON (`{ ok, env }`)                                                                                |
| `GET /api/jobs`, `/api/jobs/:id`, `/api/facets`, `/api/companies`, `/api/status` | [`src/routes/api.ts`](../src/routes/api.ts)       | Read-only JSON APIs (`/api/facets` accepts optional `?role=` / `?archived=` scoping)                                   |
| `POST /__dev/*`                                                                  | [`src/routes/dev.ts`](../src/routes/dev.ts)       | Local-only triggers (`ENVIRONMENT === "development"` only)                                                             |

## Repository Layout

```text
├── .agents/                    # Agent hooks (hooks.json, hooks/) & 7 workspace skills (skills/)
├── .github/workflows/ci.yml    # GitHub Actions CI (npm run check, npm audit, gitleaks)
├── cloudflare.config.ts        # cf CLI Worker, bindings, cron, and queue config
├── vite.config.ts              # @cloudflare/vite-plugin for cf dev / cf build
├── devenv.nix / .envrc         # Reproducible Node 22 LTS, CLI tools, and git-hooks shell
├── oxlint.config.ts            # Oxlint + tsrs type-aware linting rules
├── .oxfmtrc.json               # oxfmt formatting config
├── .dependency-cruiser.cjs     # Unidirectional module layering & runtime boundary rules
├── knip.json                   # Unused file/export/dependency check config
├── .gitleaks.toml              # Secret scanning allowlist config
├── .git-blame-ignore-revs      # Formatting commit ignore list for git blame
├── scripts/
│   ├── check-repo-invariants.mjs # Cron parity, no wrangler.*, raw() guard, hooks, count drift
│   └── test-migrations.mjs     # node:sqlite FTS5 migration & trigger smoke check
├── migrations/
│   ├── 0001_initial_schema.sql # D1 schema, canonical locations, FTS5 + triggers
│   └── 0002_perf_indexes.sql   # Scoped FTS5 trigger, has_ohio flag, partial/expr indexes
├── data/
│   └── research-backlog.json   # Unshipped candidates & research-only metadata (disjoint from config)
├── docs/                       # Project documentation
├── public/
│   ├── _headers                # Cache headers for static fonts, CSS, and favicon
│   ├── favicon.svg             # Adaptive light/dark geometric waypoint icon
│   ├── styles.css              # CSS variable theme stylesheet served at /styles.css
│   └── fonts/                  # Self-hosted Instrument Sans (variable) + IBM Plex Mono (.woff2)
├── src/
│   ├── index.ts                # Worker exports: fetch, scheduled, queue
│   ├── config/                 # app.config.ts + modular companies/ (Zod validated in tests)
│   ├── db/                     # companies.ts, jobs.ts (FTS5 + archive), runs.ts
│   ├── extract/                # html.ts, locations.ts, deterministic.ts, clef.ts
│   ├── jobs/                   # orchestrator, scrape-company, reparse, enrich
│   ├── routes/                 # pages.tsx, api.ts, dev.ts
│   ├── scrapers/               # http.ts, normalize.ts, registry.ts, types.ts, 12 adapters
│   ├── storage/r2.ts           # Deterministic gzipped R2 put/get/delete helpers
│   ├── types/                  # enums.ts (canonical tuples/labels), domain.ts, env.ts
│   ├── utils/
│   │   ├── format.ts           # Formatting, URL filter parsing, snippet sanitizer
│   │   └── json.ts             # Runtime JSON & type-narrowing helpers
│   └── views/                  # Hono JSX templates + shared components/job-row.tsx
└── test/                       # Vitest unit tests (adapters, extract, search)
```

## Quality & Static Analysis Layers

- **Hardened TypeScript ([`tsconfig.json`](../tsconfig.json)):** Enforces `strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noPropertyAccessFromIndexSignature`, and `lib: ["ES2023"]`.
- **Oxlint + `tsrs` ([`oxlint.config.ts`](../oxlint.config.ts)):** Runs with `--type-aware --type-check` across `src/`, `test/`, `scripts/`, and root configs. Keeps `react/jsx-key` off for Hono SSR and `no-await-in-loop` off for intentional sequential scraping; `typescript/no-unsafe-type-assertion` is scoped off only on [`src/scrapers/http.ts`](../src/scrapers/http.ts), `src/scrapers/adapters/*.ts`, and [`src/extract/clef.ts`](../src/extract/clef.ts).
- **`oxfmt` ([`.oxfmtrc.json`](../.oxfmtrc.json)):** Fast formatting check (`npm run fmt:check`) and auto-formatter (`npm run fmt`).
- **`dependency-cruiser` ([`.dependency-cruiser.cjs`](../.dependency-cruiser.cjs)):** Enforces unidirectional layering (`types` → `config` → `utils` → `storage` → `extract`/`scrapers`/`db` → `jobs` → `routes`/`views`), blocks Node I/O builtins inside `src/`, and prevents [`cloudflare.config.ts`](../cloudflare.config.ts) from importing [`src/config/app.config.ts`](../src/config/app.config.ts) (`views-layer` ignores type-only imports).
- **`knip` ([`knip.json`](../knip.json)):** Detects unused files, exports, and dependencies.
- **Repo invariants ([`scripts/check-repo-invariants.mjs`](../scripts/check-repo-invariants.mjs)):** Verifies `scrapeCron` / `triggers.scheduled` parity, forbids `wrangler.*` config files and obsolete `docs/catalog.md`/`data/catalog-tracker.json`, prevents re-declaring exported `src/types/enums.ts` constants elsewhere in `src/`, checks relative markdown links across docs/skills, restricts `raw()` in `src/views/` to `sanitizeFtsSnippet(...)`, and validates `.agents/hooks.json` schema and script paths. (`README.md` company counts, `data/research-backlog.json` disjointness, and `CompanyConfigSchema` parity run in [`test/adapters.test.ts`](../test/adapters.test.ts) against the real `COMPANIES` array.)
- **Migration smoke check ([`scripts/test-migrations.mjs`](../scripts/test-migrations.mjs)):** Applies `migrations/*.sql` in an in-memory `node:sqlite` database and verifies `jobs_fts` insert/update/delete triggers.
- **`gitleaks` ([`.gitleaks.toml`](../.gitleaks.toml)):** Scans staged commits via `devenv` pre-commit hooks and full history in CI.

## Key Design Decisions

- **No auth in v1:** Public search engine and read-only `/status`; write triggers are mounted only under `/__dev/*` when `ENVIRONMENT === "development"`.
- **Search engine, not a walled garden:** Every card and detail page links directly to the employer's original posting URL.
- **Ingest broadly, filter in the UI:** All US postings across all role types are stored. The UI defaults to **All US** location and **`internship,coop,fellowship`** role filter (both configurable in [`src/config/app.config.ts`](../src/config/app.config.ts)).
- **R2 storage hygiene:** Each active job maps to one deterministic key (`raw/<company>/<external_id>.json.gz`), overwritten in place on change and explicitly deleted when archived.
- **Browser Rendering deferred:** `CompanyConfig.fetchMode` reserves `"browser"` for future JS/bot-blocked sites; v1 MVP stays HTTP-only.
