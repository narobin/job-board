---
name: add-or-fix-adapter
description: Use when creating, modifying, or debugging ATS adapters under src/scrapers/adapters/, src/scrapers/registry.ts, or src/scrapers/http.ts.
---

# Add or Fix an ATS Adapter

## Steps

1. **Read the contracts** before editing:
   - `src/scrapers/types.ts` (`JobBoardAdapter`, `ScrapeContext`, `ListJobsResult`)
   - `src/config/companies/schema.ts` (`AdapterConfigSchema`, `CompanyConfigSchema`)
   - `src/scrapers/http.ts` (`createScrapeContext`, `HttpError`, bounded streaming & retries)
2. **Add or update the config schema** (if introducing a new adapter or option):
   - Define `<Name>AdapterConfigSchema` in `src/config/companies/schema.ts` and include it in `AdapterConfigSchema`.
3. **Implement the adapter** in `src/scrapers/adapters/<name>.ts`:
   - Satisfy `JobBoardAdapter` (`type`, `listJobs`, optional `fetchJobDetail`).
   - Export pure HTML/JSON parser helpers (e.g. `parse<Name>ListHtml`) so unit tests can run against fixtures without network access.
4. **Register the adapter** in `src/scrapers/registry.ts` inside `ADAPTERS`.
5. **Update external-detail detection** in `src/jobs/scrape-company.ts` (`needsExternalDetail`) if the adapter fetches per-job detail pages separately from `listJobs`.
6. **Add fixture tests** in `test/adapters.test.ts` covering list parsing, pagination metadata, and edge cases.
7. **Verify live and run full checks**:
   - Test against a live company slug using `POST /__dev/scrape/<slug>?maxDetails=5` in local dev.
   - Run `devenv shell -- npm run check`.
8. **Update catalog docs if company configs changed** (`docs/catalog.md` + `data/catalog-tracker.json`).

## Gotchas

- **Never call raw `fetch()` in adapters:** Always use `ctx.fetchJson` or `ctx.fetchText`. `src/scrapers/http.ts` enforces the 12 MB streaming response cap, 15s timeout, `Retry-After` handling, and exponential backoff on 429/5xx.
- **Preserve partial pagination progress:** Catch mid-pagination errors or HTTP 429s once at least one page of summaries is collected and return `ListJobsResult` with `truncated: true` and `truncationReason` so `scrapeCompany()` saves partial jobs and skips destructive archiving (`skipped_sanity`).
- **Compare raw fetched count, not deduplicated length:** Check `rawCount < total` (not `summaries.length < total`) when deciding whether a paginated crawl was truncated.
- **Respect `detailFetchBudget`:** Never silently drop unseen jobs when `detailFetchBudget` runs out — `scrapeCompany()` saves summaries with `extraction_meta_json.detailPending = true` for progressive hydration.
- **Eightfold limits:** Eightfold PCSX hard-caps `pageSize` at `10` and rate-limits aggressively; keep `pageDelayMs: 1200` (default) and bounded `maxPages`.
