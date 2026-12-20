# Database & Storage (D1 + FTS5 + R2)

Schema source of truth: [`migrations/0001_initial_schema.sql`](../migrations/0001_initial_schema.sql).
Repository modules: [`src/db/companies.ts`](../src/db/companies.ts), [`src/db/jobs.ts`](../src/db/jobs.ts), [`src/db/runs.ts`](../src/db/runs.ts), and [`src/storage/r2.ts`](../src/storage/r2.ts).

## D1 Tables

### `companies`
Synced idempotently from `src/config/companies/` via `syncCompaniesToDb()`. Companies removed from TypeScript config are marked `enabled = 0` rather than deleted so foreign keys and history stay intact.

- Key columns: `slug` (PK), `name`, `enabled`, `website_url`, `careers_url`, `ohio_locations_json`, `sectors_json`, `adapter_type`, `description`, `last_scraped_at`, `last_status`, `last_job_count`, `last_error`, `updated_at`.

### `locations` & `job_locations`
Locations are normalized into a canonical registry for consistent state/city/metro dropdowns and fast facet counts:

- **`locations`:** `id` (PK), `canonical_key` (UNIQUE, e.g. `us|oh|beavercreek`, `us|__remote__|remote`), `city`, `state` (2-letter code), `country`, `metro_area` (Ohio metros such as `Dayton / Wright-Patterson`, `Cincinnati / Evendale`, `Cleveland / Northeast Ohio`, `Columbus / Central Ohio`, `Akron / Canton`, `Toledo / Northwest Ohio`), `display_name`, `is_us`, `is_remote`, `lat`, `lng`.
- **`job_locations`:** join table `(job_id, location_id)` plus `location_raw` so multi-state roles match every listed state while preserving raw ATS text for auditing.

### `jobs`
One row per unique posting (`UNIQUE (company_slug, external_id)`).

- Core & links: `id`, `company_slug`, `company_name` (denormalized for FTS5 trigger sync), `external_id`, `title`, `department`, `source_url`, `apply_url`, `status` (`active` | `archived`).
- Extracted facets: `role_type`, `work_mode`, `pay_min`, `pay_max`, `pay_currency`, `pay_period`, `us_citizenship_required`, `export_control`, `clearance_level`, `grad_year_min`, `grad_year_max`, `class_years_json`, `skills_json`.
- Search & display text: `description_text`, `qualifications_text`, `summary_snippet`, `locations_text`, `majors_text`, `terms_text`.
- Lifecycle & metadata: `content_hash` (SHA-256), `r2_key`, `posted_at`, `expires_at`, `first_seen_at`, `last_seen_at`, `archived_at`, `missed_runs`, `extraction_meta_json` (provenance + optional `detailPending: true`).

### Normalized Facet Join Tables
- **`job_terms`:** `(job_id, term, year)` — `year = 0` represents an unspecified year (avoids SQLite `NULL`-in-PK duplicates).
- **`job_degree_levels`:** `(job_id, degree_level)` — `associate`, `bachelors`, `masters`, `phd`.
- **`job_majors`:** `(job_id, major)` — standardized slugs defined in [`src/extract/deterministic.ts`](../src/extract/deterministic.ts).

### `scrape_runs`
Audit log of every scrape/reparse run: `id`, `company_slug`, `trigger` (`cron` | `queue` | `dev` | `reparse`), `started_at`, `finished_at`, `status` (`running` | `complete` | `failed` | `skipped_sanity`), `seen_count`, `us_count`, `inserted_count`, `updated_count`, `unchanged_count`, `archived_count`, `error_message`.

### `jobs_fts` (FTS5)
External-content FTS5 virtual table backed by `jobs` using `tokenize='porter unicode61'`, indexing:
`title`, `company_name`, `locations_text`, `majors_text`, `terms_text`, `skills_json`, `description_text`, `qualifications_text`.

Kept automatically synchronized via triggers `jobs_ai`, `jobs_au`, and `jobs_ad`. Queries in `searchJobs()` rank via weighted `bm25()` (title weighted highest at `6.0`) and return `<mark>`-highlighted snippets sanitized by `sanitizeFtsSnippet()` before rendering.

## Archive Lifecycle & Sanity Guard

Implemented in `scrapeCompany()` ([`src/jobs/scrape-company.ts`](../src/jobs/scrape-company.ts)) and `applyMissedRunsAndArchive()` ([`src/db/jobs.ts`](../src/db/jobs.ts)):

1. Only **complete, non-truncated** runs advance `missed_runs`.
2. If `listResult.truncated` is true (e.g., `maxPages` cap or mid-pagination HTTP `429`), **or** if seen US postings drop by more than `APP_CONFIG.sanityDropThreshold` (`60%`) compared to previously active count (when previously active ≥ `10`), the run is logged as `skipped_sanity` and **no postings are archived**.
3. For unseen active postings on a healthy complete run:
   - Increment `missed_runs`.
   - When `missed_runs >= company.missedRunsToArchive ?? APP_CONFIG.defaultMissedRunsToArchive` (`3`), set `status = 'archived'`, set `archived_at`, delete the R2 object, and set `r2_key = NULL`.
4. If an archived posting reappears later, it is reactivated (`status = 'active'`, `missed_runs = 0`, `archived_at = NULL`, fresh R2 payload uploaded).

## R2 Storage Layout & Hygiene

Managed by [`src/storage/r2.ts`](../src/storage/r2.ts):

- **Key format:** `raw/<company_slug>/<sanitized_external_id>.json.gz` (no timestamps — re-scrapes overwrite in place).
- **Compression:** `CompressionStream("gzip")` / `DecompressionStream("gzip")`.
- **Size cap:** Payloads larger than `APP_CONFIG.r2.maxPayloadBytes` (`2,000,000` chars) store a truncated marker object instead of bloating storage.
- **Recommended bucket lifecycle rules (production):**
  - `raw/` prefix: expire after **45 days** (safety net for orphaned objects)
  - `debug/` prefix: expire after **7 days**
  - Incomplete multipart uploads: abort after **7 days**

## Applying Migrations

### With a real D1 UUID (`cf` CLI)
Once a D1 database is created with `cf d1 create` and its UUID `id` is added to `bindings.d1({ id, name })` in [`cloudflare.config.ts`](../cloudflare.config.ts):

```bash
npx cf d1 migrations apply <database-id> --local
npx cf d1 migrations apply <database-id>
```

### Current local-only dev setup (no UUID `id` in `cloudflare.config.ts` yet)
`cf d1 list --local` returns `[]` and `cf d1 migrations apply` rejects non-UUID values when `bindings.d1()` only specifies `name`. Start `npm run dev` once so Miniflare creates `.cloudflare/state/v3/d1/miniflare-D1DatabaseObject/<hash>.sqlite`, then apply the migration SQL directly via Node 22's `node:sqlite` (recording it in `d1_migrations`). See [operations.md](./operations.md#local-d1-migrations) for the exact snippet.
