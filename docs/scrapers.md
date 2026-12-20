# Scrapers & Adapters

All adapters implement the uniform `JobBoardAdapter` interface in [`src/scrapers/types.ts`](../src/scrapers/types.ts) and are registered in [`src/scrapers/registry.ts`](../src/scrapers/registry.ts). Config schemas live in [`src/config/companies/schema.ts`](../src/config/companies/schema.ts).

## Adapter Contract

```ts
export interface ListJobsResult {
  jobs: RawJobSummary[];
  truncated?: boolean;
  truncationReason?: string;
}

export interface JobBoardAdapter {
  type: AdapterType;
  listJobs(ctx: ScrapeContext, company: CompanyConfig): Promise<RawJobSummary[] | ListJobsResult>;
  fetchJobDetail?(
    ctx: ScrapeContext,
    company: CompanyConfig,
    summary: RawJobSummary
  ): Promise<RawJobDetail>;
}
```

## HTTP Client & Rate-Limit Safety

[`src/scrapers/http.ts`](../src/scrapers/http.ts):

- **Bounded streaming reads:** `MAX_RESPONSE_BYTES = 12_000_000` (12 MB) protects Worker memory (128 MB limit) from giant boards (e.g., Anduril's Greenhouse board with `?content=true` is **47.4 MB**).
- **Timeouts:** `AbortController` set to `APP_CONFIG.http.timeoutMs` (`15_000 ms`).
- **Retries & `Retry-After`:** Parses both integer-second and HTTP-date `Retry-After` headers (clamped to `15_000 ms`), applies jittered exponential backoff, and allows up to `4` attempts on HTTP `429` responses.
- **Typed `HttpError`:** Preserves status code and `retryAfterMs` so paginated adapters can catch mid-run rate limits, return already-fetched pages with `truncated: true`, and avoid wiping out D1 or throwing away progress.
- **Concurrency:** `mapWithConcurrency()` caps per-company parallel detail fetches at `APP_CONFIG.http.maxConcurrencyPerCompany` (`4`).

## Detail Budget & Progressive Hydration

In [`src/jobs/scrape-company.ts`](../src/jobs/scrape-company.ts), large boards that require per-job HTTP detail requests (`workday`, `greenhouse` with `includeContent: false`, `oracle_hcm` with `fetchDetails: true`, `successfactors`, `radancy`, `icims`, `json_ld_html`) use a per-run budget (`company.maxDetailFetches ?? APP_CONFIG.ingest.maxDetailFetchesPerCompany`, default `200`):

1. **Prioritization:** Before consuming the budget, US candidate summaries are sorted by score:
   - Unseen or `detailPending` row: **`+100`**
   - Ohio location hint: **`+50`**
   - Early-career title (`intern`, `co-op`, `fellow`, `new grad`, `rotational`, `pathways`): **`+25`**
2. **Never drop unseen jobs:** When the budget hits `0`, unseen postings are still ingested from their summary payload with `extraction_meta_json.detailPending = true` so every posting is immediately searchable.
3. **Skip already-hydrated rows:** Active rows with `detailPending` absent/false skip external detail re-fetching on repeat runs, letting subsequent runs progressively hydrate the remaining backlog.
4. **Raw count truncation tracking:** Paginated adapters (`workday`, `oracle_hcm`, `phenom`, `eightfold`) compare raw fetched count (`rawCount < total`) rather than deduplicated `summaries.length` so boards with duplicate req IDs (e.g., Battelle: 171 raw → 165 unique) don't falsely report `truncated: true`.

## Registered Adapters (12)

| Adapter | File | Transport / Pattern | Enabled in Catalog | Notes |
| --- | --- | --- | ---: | --- |
| `greenhouse` | [`greenhouse.ts`](../src/scrapers/adapters/greenhouse.ts) | Public JSON API (`boards-api.greenhouse.io/v1/boards/{token}/jobs`) | 2 | Set `includeContent: false` on huge boards (>12 MB) to fetch per-job details |
| `ashby` | [`ashby.ts`](../src/scrapers/adapters/ashby.ts) | Public JSON posting API (`api.ashbyhq.com/posting-api/job-board/{name}`) | 1 | Includes inline descriptions & compensation components |
| `lever` | [`lever.ts`](../src/scrapers/adapters/lever.ts) | Public JSON postings API (`api.lever.co/v0/postings/{site}?mode=json`) | 0 | Ready for future Lever-hosted Ohio companies |
| `workday` | [`workday.ts`](../src/scrapers/adapters/workday.ts) | `POST /wday/cxs/{tenant}/{site}/jobs` + optional detail `GET` | 12 | Capped at 20 results/page; partial-fetch safe |
| `oracle_hcm` | [`oracle-hcm.ts`](../src/scrapers/adapters/oracle-hcm.ts) | `GET /hcmRestApi/resources/latest/recruitingCEJobRequisitions` | 3 | Uses `expand=requisitionList.secondaryLocations`; partial-fetch safe |
| `phenom` | [`phenom.ts`](../src/scrapers/adapters/phenom.ts) | `POST /widgets` (`ddoKey: "refineSearch"`) | 5 | Fast inline teasers + `ml_skills`; partial-fetch safe |
| `eightfold` | [`eightfold.ts`](../src/scrapers/adapters/eightfold.ts) | `GET /api/pcsx/search` | 2 | Hard-capped at 10/page & rate-limits aggressively; default `pageDelayMs: 1200` |
| `successfactors` | [`successfactors.ts`](../src/scrapers/adapters/successfactors.ts) | RMK/Jobs2Web HTML `<tr class="data-row">` + `startrow=N` | 4 | Detail page reads JSON-LD or `itemprop="description"` / `.jobdescription` |
| `radancy` | [`radancy.ts`](../src/scrapers/adapters/radancy.ts) | TalentBrew HTML search (`?p=N`) + `/job/` links | 1 *(+1 paused)* | Extracts last numeric path segment as `externalId`; detail uses JSON-LD / `.ats-description` |
| `icims` | [`icims.ts`](../src/scrapers/adapters/icims.ts) | iCIMS `in_iframe=1` HTML search (`pr=N`) | 0 | Fixture-tested; ready once reachable iCIMS hosts are verified |
| `usajobs` | [`usajobs.ts`](../src/scrapers/adapters/usajobs.ts) | Official REST API (`data.usajobs.gov/api/search`) | 0 *(2 paused)* | Requires `USAJOBS_API_KEY` & `USAJOBS_USER_AGENT` secrets |
| `json_ld_html` | [`json-ld-html.ts`](../src/scrapers/adapters/json-ld-html.ts) | Sitemap XML / HTML link discovery + `schema.org/JobPosting` | 0 | Fallback adapter for custom career pages with embedded JSON-LD |

## Adding a New Adapter

1. Add a Zod config schema to [`src/config/companies/schema.ts`](../src/config/companies/schema.ts) and include it in `AdapterConfigSchema`.
2. Create `src/scrapers/adapters/<name>.ts` implementing `JobBoardAdapter` (export pure parser helpers for fixture testing, and preserve partial pages on mid-pagination errors).
3. Register it in [`src/scrapers/registry.ts`](../src/scrapers/registry.ts).
4. If it fetches separate detail pages, add its type to `needsExternalDetail` in [`src/jobs/scrape-company.ts`](../src/jobs/scrape-company.ts).
5. Add unit tests in [`test/adapters.test.ts`](../test/adapters.test.ts).
6. Probe at least one real company live before committing `enabled: true`, and update `docs/scrapers.md` + `docs/catalog.md`.
