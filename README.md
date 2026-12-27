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
- **Search engine, not a walled garden:** Ingests all US roles across **68 curated companies** (`67` enabled, `1` paused), extracts structured metadata (term, canonical location + Ohio metro, degree, majors, work mode, pay, citizenship/ITAR/clearance, skills), and links directly to original employer postings. Search and company pages/feeds default to **All US / All roles**, with explicit toggles for Ohio and internships/co-ops/fellowships.
- **Canonical locations & company office directory:** Dedicated `locations` table joined via both `job_locations` (per posting) and `company_locations` (every office where a company is seeded or has ever posted a job, filterable to Ohio).
- **12 ATS adapters:** `greenhouse`, `ashby`, `lever`, `workday`, `oracle_hcm`, `phenom`, `eightfold`, `successfactors`, `radancy`, `icims`, `usajobs`, and `json_ld_html`.
- **R2 storage hygiene:** One deterministic gzipped object per active job (`raw/<company>/<external_id>.json.gz`), overwritten in place and deleted on archive after `3` missed complete runs (configurable per company or in [`src/config/app.config.ts`](src/config/app.config.ts)).
- **Pure SSR, zero client JS:** Hono JSX rendered in `workerd` (Vite + `@cloudflare/vite-plugin` is used only for bundling/HMR by `cf`), self-hosted **Instrument Sans** + **IBM Plex Mono**, automatic `prefers-color-scheme` theming.
- **No auth in v1 / Clef AI off by default:** `/__dev/*` is gated by `ENVIRONMENT === "development"`; `APP_CONFIG.ai.enabled` defaults to `false`.

## Quick Start

Node.js `22.24.0` LTS, `npm`, `gitleaks`, `jq`, `python3`, `actionlint`, and pre-commit hooks are managed via **Nix / `devenv` / `direnv`** ([`devenv.nix`](devenv.nix)):

```bash
direnv allow                         # or prefix commands with: devenv shell -- <cmd>
npm install
npm run dev                          # starts `cf dev` (usually http://localhost:5173)
```

On first run (and after pulling new migrations or editing `data/companies.json`), initialize local D1 and seed companies:

```bash
node .agents/skills/local-d1-dev/scripts/apply-local-migrations.mjs
npm run db:seed -- --local           # validates data/companies.json & upserts into local D1
```

### Dev-Only Triggers (`ENVIRONMENT=development`)

```bash
xh POST localhost:5173/__dev/scrape                        # all enabled companies inline
xh POST "localhost:5173/__dev/scrape?mode=queue"           # fan out via SCRAPE_QUEUE
xh POST "localhost:5173/__dev/scrape/anduril?maxDetails=25"
xh POST localhost:5173/__dev/reparse/pivot-robotics        # re-parse from R2 without HTTP
xh POST localhost:5173/__dev/enrich/123                    # single-job Clef test
```

## Verification & Operations

```bash
npm run check                        # typegen, fmt:check, typecheck, lint, arch, knip, test:migrations, test, build
npm run typegen                      # regenerate .cloudflare/types/index.d.ts via cf workers types
npm run db:seed -- --dry-run         # validate companies.json + research-backlog.json & print diff
npm run fmt                          # format with oxfmt
npm run lint:fix                     # auto-fix oxlint issues
npm run test:coverage                # vitest coverage
```

- **[AGENTS.md](AGENTS.md)** — architecture, coding conventions, invariants, and maintenance rules
- **[`.agents/skills/local-d1-dev/SKILL.md`](.agents/skills/local-d1-dev/SKILL.md)** — local D1 migrations, seeding, R2 lifecycle rules, USAJobs secrets, and troubleshooting
- **[`data/companies.json`](data/companies.json)** / **[`data/research-backlog.json`](data/research-backlog.json)** — shipped seed catalog vs. unshipped research backlog
