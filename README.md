# AeroSearch OH

Aerospace-industry internship & early-career search engine built on **Cloudflare Workers + Hono SSR**, **D1 + FTS5**, **R2**, **Queues**, **Cron Triggers**, and optional **Workers AI (`@cf/cloudflare/clef-flash`)**, configured with the **`cf` CLI** and **`cloudflare.config.ts`**.

## Key Features
- **Search engine, not a walled garden**: Extracts rich structured fields (term/season, canonical location + Ohio metro area, degree level, majors, work mode, pay range, US citizenship / ITAR / clearance, grad year, skills, posting age) and links directly to the original employer postings.
- **US-wide ingestion, Ohio focus**: Ingests all US roles for every curated company; filters by role type (internships/co-ops/fellowships by default in UI) and state (All US by default, one-click Ohio filter + metro drill-down).
- **Canonical `locations` table + `job_locations` join table**: Consistent state/city/metro facets and fast counts while preserving raw ATS location text.
- **Multi-method scraper architecture**: 9 typed adapters (`greenhouse`, `ashby`, `lever`, `workday`, `oracle_hcm`, `phenom`, `eightfold`, `usajobs`, `json_ld_html`).
- **Config-driven company catalog**: Add, pause, or remove companies in `src/config/companies/index.ts`.
- **R2 storage hygiene**: One deterministic gzipped object per active job (`raw/<company>/<external_id>.json.gz`), overwritten in place on re-scrape and explicitly deleted when archived after 3 missed runs (configurable).
- **Optional Clef AI decision enrichment**: Disabled by default (`APP_CONFIG.ai.enabled = false`).

## Prerequisites & Local Setup

This repo includes a `devenv.nix` + `.envrc` for Node.js 22 LTS:

```bash
direnv allow   # or: devenv shell
npm install
```

### Apply D1 Schema Locally
```bash
# Find the local database ID (or set an explicit `id` in cloudflare.config.ts)
npx cf d1 list --local
npx cf d1 migrations apply <database-id> --local
```

### Start Local Dev Server
```bash
npm run dev
```

### Local-Only Test Triggers (`ENVIRONMENT=development`)
Guarded endpoints return `404` outside development:
- `POST /__dev/sync` — sync `src/config/companies/` into D1
- `POST /__dev/scrape` — scrape all enabled companies (`?mode=queue` to test Queue fan-out)
- `POST /__dev/scrape/:slug` — test a single company (e.g. `curl -X POST http://localhost:8787/__dev/scrape/anduril`)
- `POST /__dev/reparse/:slug` — re-run extractors from saved R2 payloads without re-fetching external sites
- `POST /__dev/enrich/:jobId` — test Clef decision model on one posting (when `ai.enabled = true`)

## Recommended R2 Lifecycle Rules (Production)
Configure once via Cloudflare dashboard or `cf`:
- `raw/` prefix: expire objects after **45 days** (safety net for orphaned payloads)
- `debug/` prefix: expire objects after **7 days**
- Incomplete multipart uploads: abort after **7 days**

## Enabling USAJobs (AFRL / Wright-Patterson)
1. Request a free API key at https://developer.usajobs.gov/
2. Add `USAJOBS_API_KEY=<key>` and `USAJOBS_USER_AGENT=<your-email>` to `.dev.vars` (local) or Worker secrets (prod)
3. Set `enabled: true` on `afrl-usajobs` in `src/config/companies/index.ts`

## Verification Commands
```bash
npm run typecheck
npm test
npm run build
```
