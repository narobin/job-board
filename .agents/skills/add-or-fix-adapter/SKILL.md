---
name: add-or-fix-adapter
description: Use when creating, modifying, or debugging ATS adapters under src/adapters/ats/, src/adapters/ats/registry.ts, or src/adapters/http/client.ts.
---

# Add or Fix an ATS Adapter

## Steps

1. **Read the contracts** before editing:
   - `src/adapters/ats/types.ts` (`JobBoardAdapter`, `ScrapeContext`, `ScrapeCredentials`, `ListJobsResult`)
   - `src/shared/enums.ts` (`ADAPTER_TYPES`, `AdapterType`)
   - `src/shared/schemas.ts` (`AdapterConfigSchema`, `CompanyConfigSchema`)
   - `src/shared/types/company.ts` (`AdapterConfig`, `CompanyConfig`)
   - `src/adapters/http/client.ts` (`createScrapeContext`, `HttpError`, bounded streaming & retries)
2. **Add or update the config schema and type** (if introducing a new adapter or option):
   - Add the variant to `ADAPTER_TYPES` in `src/shared/enums.ts`, `AdapterConfig` in `src/shared/types/company.ts`, and `AdapterConfigSchema` in `src/shared/schemas.ts`. (No duplicate array exists in `adapters/d1/companies.ts`.)
3. **Implement the adapter** in `src/adapters/ats/<name>.ts`:
   - Satisfy `JobBoardAdapter` (`type`, `listJobs`, optional `needsExternalDetail`, optional `fetchJobDetail`, and `parseRawPayload` so offline R2 reparsing reuses the adapter's logic).
   - Reuse shared helpers from `src/adapters/ats/normalize.ts` (`mapPayPeriod`, `extractJsonLdLocationHints`, `buildDetailFromJsonLd`, `mergeLocationHints`, `extractArrayLocationStrings`) and pure HTML parsers from `src/shared/extract/html.ts`.
   - Use `ctx.log(...)` (backed by `createLogger` in `src/adapters/runtime.ts`) and read USAJobs secrets from `ctx.credentials` (never import `Env` directly).
   - Export pure HTML/JSON parser helpers (e.g. `parse<Name>ListHtml`) so unit tests can run against fixtures without network access.
4. **Register the adapter** in `src/adapters/ats/registry.ts` inside `ADAPTERS` (`Record<AdapterType, JobBoardAdapter>` enforces exhaustiveness).
5. **Define `needsExternalDetail`** on the adapter itself if it fetches per-job detail pages separately from `listJobs`.
6. **Add fixture tests** in `test/adapters.test.ts` covering list parsing, pagination metadata, and edge cases.
7. **Verify live and run full checks**:
   - Test against a live company slug using `POST /__dev/scrape/<slug>?maxDetails=5` in local dev.
   - Run `devenv shell -- npm run check`.
8. **Update `data/companies.json` and `data/research-backlog.json` if company configs changed**, then re-seed with `npm run db:seed -- --local`.

## Gotchas

- **Never call raw `fetch()` in adapters:** Always use `ctx.fetchJson` or `ctx.fetchText`. `src/adapters/http/client.ts` enforces the 12 MB streaming response cap, 15s timeout, `Retry-After` handling, and exponential backoff on 429/5xx.
- **Preserve partial pagination progress:** Catch mid-pagination errors or HTTP 429s once at least one page of summaries is collected and return `ListJobsResult` with `truncated: true` and `truncationReason` so `scrapeCompany()` saves partial jobs and skips destructive archiving (`skipped_sanity`).
- **Compare raw fetched count, not deduplicated length:** Check `rawCount < total` (not `summaries.length < total`) when deciding whether a paginated crawl was truncated.
- **Respect `detailFetchBudget`:** Never silently drop unseen jobs when `detailFetchBudget` runs out — `processCandidate()` saves summaries with `extraction_meta_json.detailPending = true` for progressive hydration.
- **Eightfold limits:** Eightfold PCSX hard-caps `pageSize` at `10` and rate-limits aggressively; keep `pageDelayMs: 1200` (default) and bounded `maxPages`.
