---
name: extraction-reparse
description: Use when modifying deterministic extractors in src/steps/extract/job.ts, pure HTML/location helpers in src/shared/, offline R2 re-parsing in src/workflows/reparse-company.ts, or Workers AI Clef enrichment in src/adapters/ai/clef.ts.
---

# Deterministic Extraction, R2 Re-parse & Clef AI

## Key Modules

- `src/shared/extract/html.ts` — entity decoding, paragraph/list text flattening, JSON-LD `JobPosting` parsing (shared with `src/adapters/ats/`)
- `src/shared/locations.ts` — canonical location normalization, Ohio metro mapping, US/remote detection (shared with `steps/`, `scripts/seed-companies.mjs`)
- `src/shared/dates.ts` — `normalizePostedDate` (ISO, Unix, and Workday relative dates)
- `src/steps/extract/job.ts` — `extractJobDeterministically` (role type, terms, work mode, pay, clearance, export control, degrees, majors, class years, skills, `contentHash`)
- `src/steps/reparse/payload.ts` & `src/workflows/reparse-company.ts` — offline R2 re-parsing (DB reads/writes stay in `src/adapters/d1/jobs-read.ts` & `jobs-write.ts`)
- `src/steps/enrich/job.ts`, `src/workflows/enrich-job.ts`, & `src/adapters/ai/clef.ts` — optional `@cf/cloudflare/clef-flash` enrichment

## Steps

1. **Keep extraction deterministic first:** Improve regex/parser logic in `src/steps/extract/job.ts`, `src/shared/extract/html.ts`, or `src/shared/locations.ts` before considering AI enrichment. Preserve provenance (`extraction_meta_json`) when fields come from ATS metadata vs regex.
2. **Add unit tests** in `test/extract.test.ts` covering both positive matches and false-positive guards.
3. **Test offline R2 re-parsing** without hitting external ATS APIs (with `npm run dev` running):
   ```bash
   xh POST localhost:5173/__dev/reparse/<slug>
   ```
   Verify `reparseCompanyFromR2` reads `raw/<company>/<external_id>.json.gz` cleanly, delegates payload normalization to each adapter's `parseRawPayload()`, and updates D1 via `jobsWrite.upsertExtracted`.
4. **Run full verification**:
   ```bash
   devenv shell -- npm run check
   ```

## Gotchas

- **ISO 3166-2 location codes:** Feeds like Swagelok (Phenom) emit strings such as `"Willoughby Hills,US-OH"`. Keep ISO `US-XX` handling intact in `src/shared/locations.ts`.
- **Clearance eligibility precedence:** `src/steps/extract/job.ts` must evaluate eligibility phrasing (e.g. `"ability to obtain a DoD Secret clearance"`) _before_ active clearance rules so intern/co-op postings classify as `eligible` rather than `secret`.
- **Class-year false positives:** Guard class-year extraction (`freshman`, `sophomore`, `junior`, `senior`, `grad`) so senior-level full-time job titles or general experience bullets do not falsely tag non-student postings.
- **`contentHash` gating:** `processCandidate()` skips R2 writes and DB upserts when `contentHash` and `detailPending` are unchanged; ensure new extracted inputs that affect stored columns are either covered by `contentHash` or re-applied via `POST /__dev/reparse/<slug>`.
- **Clef AI off by default:** Keep `AI_ENABLED = false` in `cloudflare.config.ts` unless explicitly requested. When testing Clef, enable it intentionally and validate on single jobs first via `POST /__dev/enrich/:jobId`.
