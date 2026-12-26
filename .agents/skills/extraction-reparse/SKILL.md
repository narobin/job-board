---
name: extraction-reparse
description: Use when modifying deterministic extractors in src/extract/, offline R2 re-parsing in src/jobs/reparse-company.ts, or Workers AI Clef enrichment in src/extract/clef.ts.
---

# Deterministic Extraction, R2 Re-parse & Clef AI

## Steps

1. **Inspect the extraction modules**:
   - `src/extract/html.ts` — entity decoding, paragraph/list text flattening, JSON-LD `JobPosting` parsing
   - `src/extract/locations.ts` — canonical location normalization, Ohio metro mapping, US/remote detection
   - `src/extract/deterministic.ts` — role type, terms, work mode, pay, clearance, export control, degrees, majors, class years, skills, `contentHash`
   - `src/extract/clef.ts` — optional `@cf/cloudflare/clef-flash` enrichment
2. **Keep extraction deterministic first:** Improve regex/parser logic in `src/extract/` before considering AI enrichment. Preserve provenance (`extraction_meta_json`) when fields come from ATS metadata vs regex.
3. **Add unit tests** in `test/extract.test.ts` covering both positive matches and false-positive guards.
4. **Test offline R2 re-parsing** without hitting external ATS APIs (with `npm run dev` running):
   ```bash
   xh POST localhost:5173/__dev/reparse/<slug>
   ```
   Verify `src/jobs/reparse-company.ts` reads `raw/<company>/<external_id>.json.gz` cleanly, delegates payload normalization to each adapter's `parseRawPayload()`, and updates D1 rows.
5. **Run full verification**:
   ```bash
   devenv shell -- npm run check
   ```

## Gotchas

- **ISO 3166-2 location codes:** Feeds like Swagelok (Phenom) emit strings such as `"Willoughby Hills,US-OH"`. Keep ISO `US-XX` handling intact in `src/extract/locations.ts`.
- **Clearance eligibility precedence:** `src/extract/deterministic.ts` must evaluate eligibility phrasing (e.g. `"ability to obtain a DoD Secret clearance"`) _before_ active clearance rules so intern/co-op postings classify as `eligible` rather than `secret`.
- **Class-year false positives:** Guard class-year extraction (`freshman`, `sophomore`, `junior`, `senior`, `grad`) so senior-level full-time job titles or general experience bullets do not falsely tag non-student postings.
- **`contentHash` gating:** `scrapeCompany()` skips R2 writes and DB upserts when `contentHash` and `detailPending` are unchanged; ensure new extracted inputs that affect stored columns are either covered by `contentHash` or re-applied via `POST /__dev/reparse/<slug>`.
- **Clef AI off by default:** Keep `APP_CONFIG.ai.enabled = false` unless explicitly requested. When testing Clef, enable it intentionally and validate on single jobs first via `POST /__dev/enrich/:jobId`.
