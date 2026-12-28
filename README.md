# AeroSearch OH (`job-board`)

Aerospace-industry internship & early-career search engine (codename: **`job-board`**; UI brand: **`AeroSearch OH`**), built on **Cloudflare Workers + Hono SSR**, **D1 + FTS5**, **R2**, **Queues**, **Cron Triggers**, and optional **Workers AI (`@cf/cloudflare/clef-flash`)**, configured with the **`cf` CLI** and [`cloudflare.config.ts`](cloudflare.config.ts).

## Architecture

```mermaid
flowchart LR
    Seed["data/companies.json (offline seed)"] -->|"npm run db:seed"| D1Co["D1: companies + sectors + locations"]
    Entry["src/index.ts -> entry/{fetch,queue,scheduled,deps}"] --> Routes["routes/ (pages, api, feeds, dev)"]
    Entry --> WF["workflows/ (1 file per operation)"]
    Routes --> WF
    Routes --> UI["ui/ (pure hono/jsx + RSS/Atom XML)"]
    WF --> Steps["steps/ (domain ops + extract/job)"]
    WF --> Adapters["adapters/ (d1, r2, queues, ai, http, ats, runtime)"]
```

- **Composed Method + layered architecture:** Business operations live in single-file plain-English narratives under `src/workflows/`, delegating to `src/steps/` and injected capability interfaces (`deps`). Boundary I/O (D1, R2, Queues, Workers AI, bounded HTTP, unified logger, and 12 ATS adapters) lives under `src/adapters/`. Pure helpers/types/schemas live in `src/shared/`.
- **D1 is the runtime source of truth for companies:** Shipped employer configs live in `data/companies.json` (outside `src/`, never bundled into the Worker) and are seeded into D1 via `npm run db:seed`. Unshipped leads and research notes live in [`data/research-backlog.json`](data/research-backlog.json).
- **Search engine, not a walled garden:** Ingests all US roles across **117 curated companies** (`116` enabled, `1` paused), extracts structured metadata (term, canonical location + Ohio metro, degree, majors, work mode, pay, citizenship/ITAR/clearance, skills), and links directly to original employer postings. Search and company pages/feeds default to **All US / All roles**, with explicit toggles for Ohio and internships/co-ops/fellowships.
- **Canonical locations & company office directory:** Dedicated `locations` table joined via both `job_locations` (per posting) and `company_locations` (every office where a company is seeded or has ever posted a job, filterable to Ohio).
- **12 ATS adapters:** `greenhouse`, `ashby`, `lever`, `workday`, `oracle_hcm`, `phenom`, `eightfold`, `successfactors`, `radancy`, `icims`, `usajobs`, and `json_ld_html`.
- **R2 storage hygiene:** One deterministic gzipped object per active job (`raw/<company>/<external_id>.json.gz`), overwritten in place and deleted on archive after `3` missed complete runs (configurable per company or via `DEFAULT_MISSED_RUNS_TO_ARCHIVE` in [`cloudflare.config.ts`](cloudflare.config.ts)).
- **Pure SSR, zero client JS:** Hono JSX rendered in `workerd` (Vite + `@cloudflare/vite-plugin` is used only for bundling/HMR by `cf`), self-hosted **Instrument Sans** + **IBM Plex Mono**, automatic `prefers-color-scheme` theming.
- **No auth in v1 / Clef AI off by default:** `/__dev/*` is gated by `ENVIRONMENT === "development"`; `AI_ENABLED` defaults to `false` in [`cloudflare.config.ts`](cloudflare.config.ts).

## Quick Start

Node.js `22.24.0` LTS, `npm`, `gitleaks`, `jq`, `python3`, `actionlint`, and pre-commit hooks are managed via **Nix / `devenv` / `direnv`** ([`devenv.nix`](devenv.nix)):

```bash
direnv allow                         # or prefix commands with: devenv shell -- <cmd>
devenv up                            # syncs deps/types/D1 (when initialized) & starts cf dev on :5173
helpers                              # list all devenv processes, tasks, and helper commands
```

On a brand-new clone, once `devenv up` finishes its first boot and creates the local D1 SQLite file, run `db-sync` once to apply migrations and seed `data/companies.json`. On subsequent runs, `devenv up` runs `db:migrate` and `db:seed` automatically before starting `cf dev` (and `devenv down` stops it).

### Dev-Only Triggers (`ENVIRONMENT=development`)

```bash
scrape                               # all enabled companies inline
scrape --queue                       # fan out via SCRAPE_QUEUE
scrape anduril 25                    # single company with maxDetails=25
reparse pivot-robotics               # re-parse from R2 without HTTP
enrich 123                           # single-job Clef test
```

## Verification & Operations

```bash
check                                # CI check: typegen, fmt, tsc, lint, arch, knip, migrations, tests, build
devenv test                          # git hooks + full check
typegen                              # regenerate .cloudflare/types/index.d.ts via cf workers types
npm run openapi:generate             # regenerate public/openapi.json from Zod v4 schemas
db-seed --dry-run                    # validate companies.json + research-backlog.json & print diff
db-shell                             # open local D1 SQLite in sqlite3 (accepts optional SQL arg)
format                               # format with oxfmt
lint-fix                             # auto-fix oxlint issues
test-coverage                        # vitest coverage
```

All underlying `npm run ...` scripts remain in [`package.json`](package.json) for CI and non-`devenv` environments.

- **[AGENTS.md](AGENTS.md)** — architecture, coding conventions, invariants, and maintenance rules
- **[`.agents/skills/local-d1-dev/SKILL.md`](.agents/skills/local-d1-dev/SKILL.md)** — local D1 migrations, seeding, R2 lifecycle rules, USAJobs secrets, and troubleshooting
- **[`data/companies.json`](data/companies.json)** / **[`data/research-backlog.json`](data/research-backlog.json)** — shipped seed catalog vs. unshipped research backlog
