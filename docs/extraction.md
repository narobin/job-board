# Extraction Pipeline & Optional Clef AI

Every posting flows through deterministic extraction first ([`src/extract/`](../src/extract/)), with optional **Workers AI Clef** decision-model enrichment gated off by default during development.

## Stage 1 — Deterministic Extraction (Always On)

Modules:
- [`src/extract/html.ts`](../src/extract/html.ts) — decodes HTML entities (including double-escaped Greenhouse HTML), preserves paragraph/list line breaks, strips scripts/styles, collapses stray spaces before punctuation, parses `schema.org/JobPosting` JSON-LD (including `@graph`), and resolves HTML links.
- [`src/extract/locations.ts`](../src/extract/locations.ts) — normalizes raw location strings into canonical records (`canonicalKey`, `city`, `state`, `country`, `metroArea`, `displayName`, `isUs`, `isRemote`).
  - Handles standard `City, ST`, full state names, trailing zip codes, `Remote - US`, and **ISO 3166-2 subdivision codes** like `"Willoughby Hills,US-OH"` (discovered on Swagelok's Phenom feed).
  - Maps Ohio municipalities to 6 metros: `Dayton / Wright-Patterson`, `Cincinnati / Evendale`, `Cleveland / Northeast Ohio`, `Columbus / Central Ohio`, `Akron / Canton`, and `Toledo / Northwest Ohio`.
  - Splits semicolon/pipe-delimited multi-location strings and deduplicates by `canonicalKey`.
- [`src/extract/deterministic.ts`](../src/extract/deterministic.ts) — extracts:
  - **`roleType`** (`internship`, `coop`, `fellowship`, `rotational`, `new_grad`, `full_time`, `part_time`, `contract`, `other`)
  - **`terms`** (`summer`, `fall`, `spring`, `winter`, `year_round` + `year`, `0` if unspecified)
  - **`workMode`** (`onsite`, `hybrid`, `remote`, `unspecified`) — detects body phrasing such as `"paid, in-person co-op"` / `"in-office role"` while ignoring `"in-person interview"`.
  - **`payMin` / `payMax` / `payCurrency` / `payPeriod`** (hourly, monthly, annual ranges + single hourly)
  - **`exportControl`** (`itar`, `ear`, `us_person`, `none`, `unspecified`)
  - **`clearanceLevel`** (`eligible`, `ts_sci`, `top_secret`, `secret`, `public_trust`, `none`, `unspecified`) — *checks eligibility phrasing ("ability to obtain a DoD Secret clearance") **before** active clearance so intern postings classify as `eligible` rather than `secret`.*
  - **`usCitizenshipRequired`** (`true` / `false` / `null`)
  - **`degreeLevels`** (`associate`, `bachelors`, `masters`, `phd`)
  - **`majors`** (14 canonical engineering/STEM slugs in `MAJOR_PATTERNS`)
  - **`gradYearMin` / `gradYearMax` / `classYears`** (`freshman`, `sophomore`, `junior`, `senior`, `grad`)
  - **`skills`** (CAD, SolidWorks, CATIA, Siemens NX, Creo, AutoCAD, FEA, CFD, ANSYS, MATLAB, Simulink, Python, C++, embedded C, Rust, LabVIEW, GD&T, GNC, Propulsion, Aerodynamics, Avionics, Composites, Flight Test, MBSE, DO-178C, AS9100, Lean/Six Sigma, ROS, Linux, Git, SQL, CNC/Machining)
  - **`qualificationsText`**, **`summarySnippet`** (max 240 chars — skips leading company-mission boilerplate and ATS labels like `"Job Description Summary."`, prefers paragraphs after role headers such as `"ABOUT THE JOB"`, and strips trailing Phenom `"Skills: ..."` appendices), **`postedAt` / `expiresAt`** (ISO dates, unix timestamps, Workday relative dates like `"Posted 5 Days Ago"`), and SHA-256 **`contentHash`**.

### Provenance & Change Detection
- Every job stores `extraction_meta_json` recording `{ source: "ats" | "jsonld" | "regex" | "clef-flash", confidence }` per key field, plus `detailPending: true` if full detail text has not yet been fetched.
- `contentHash` hashes title, sorted canonical locations, description text (first 12k chars), qualifications (first 4k chars), and pay range. Repeat scrapes with an unchanged hash skip R2 writes and DB re-upserts (only refreshing `last_seen_at` and resetting `missed_runs = 0`).

### Offline Re-Parsing from R2
`reparseCompanyFromR2()` ([`src/jobs/reparse-company.ts`](../src/jobs/reparse-company.ts)) reads stored `raw/<company>/<external_id>.json.gz` objects and re-runs deterministic extraction without hitting external ATS servers (trigger locally via `POST /__dev/reparse/:slug`). Handles Greenhouse inline `rawSummary.content` and per-job `rawDetail.content`, Ashby `descriptionPlain`, Phenom `descriptionTeaser`, Workday `jobPostingInfo.jobDescription`, Oracle `ExternalDescriptionStr`/`ShortDescriptionStr`, and JSON-LD `description`.

## Stage 2 — Optional Clef AI Decision Enrichment (Off by Default)

Implemented in [`src/extract/clef.ts`](../src/extract/clef.ts) and [`src/jobs/enrich-job.ts`](../src/jobs/enrich-job.ts):

- **Model:** `@cf/cloudflare/clef-flash` (Cloudflare Workers AI multimodal decision model — returns calibrated probabilities for typed `noul` and `choice` questions instead of free-form text).
- **Default state:** `APP_CONFIG.ai.enabled = false` (and `AI` binding commented out in [`cloudflare.config.ts`](../cloudflare.config.ts)) so development incurs zero Workers AI spend and works offline.
- **When triggered:** Only on hydrated jobs (`!detailPending`) whose `content_hash` changed and where deterministic parsing left `workMode`, `clearanceLevel`, `usCitizenshipRequired`, or `roleType` ambiguous (`needsClefEnrichment()`).
- **Thresholding:** Applies updates only when probability ≥ `APP_CONFIG.ai.minConfidence` (`0.7`), recording `source: "clef-flash"` in `extraction_meta_json`.
- **Enabling later:**
  1. Uncomment `AI: bindings.ai()` in [`cloudflare.config.ts`](../cloudflare.config.ts).
  2. Set `ai.enabled = true` in [`src/config/app.config.ts`](../src/config/app.config.ts).
  3. Test on individual postings via `POST /__dev/enrich/:jobId` before enabling across scheduled runs.
