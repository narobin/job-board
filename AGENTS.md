# AGENTS.md — Instructions for Coding Agents

Follow these conventions for every change in this repository.

## Environment & Execution

- **Always use `devenv`:** Node.js `22.24.0`, `npm`, `gitleaks`, `jq`, `python3`, `actionlint`, and pre-commit hooks are managed in [`devenv.nix`](devenv.nix). If `direnv` is not active in your shell (default shell has no `node`/`npm` on `PATH`), run commands as `devenv shell -- <cmd>`.
- **Runtime & tooling:** Cloudflare Workers (`compatibilityDate: "2026-12-01"`, `nodejs_compat`) + Hono SSR (`hono/jsx`), configured with the **`cf` CLI** and [`cloudflare.config.ts`](cloudflare.config.ts). Never introduce `wrangler.toml`/`wrangler.jsonc` or a client-side SPA framework unless explicitly requested.
- **TypeScript:** Strict mode (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `allowImportingTsExtensions`). Keep `.ts`/`.tsx` extensions on relative imports and use `import type` for type-only imports.

## Style & Agent Efficiency

- **Minimize comments:** Do not write comments that narrate _what_ code does or excuse shortcuts/workarounds — fix the design or code properly instead. Keep a comment only for a genuine, non-obvious _why_ (such as an external ATS quirk or non-cryptographic jitter).
- **Delegate easy work to cheap subagents:** For bounded, low-complexity tasks (config files, mechanical doc edits, repetitive fixture updates, simple scripts), invoke subagents with cheap models (`flash` / `flash_lite`), running independent tasks in parallel. Keep architecture, tricky debugging, strict type fixes, and final verification on the primary model.

## Non-Negotiable Invariants

- **Config boundary:** Never import `src/config/app.config.ts` from `cloudflare.config.ts` (triggers a Vite SSR module-graph error during `cf dev`). Mirror `triggers.scheduled({ schedule })` manually with `APP_CONFIG.scrapeCron` (enforced by `npm run invariants`).
- **Verify ATS endpoints live:** Never guess hostnames, Workday sites, Greenhouse tokens, or Ashby slugs. Probe read-only first; keep unverified/blocked entries `enabled: false` with `pausedReason` set in `data/companies.json`.
- **D1 is the runtime source of truth for companies:** Shipped company seed data lives in `data/companies.json` (outside `src/`) and is pushed into D1 via `npm run db:seed -- --local` (never bundle company lists into `src/`). Keep non-secret global constants/timeouts in `APP_CONFIG` (`src/config/app.config.ts`).
- **Partial progress & budgets:** Route outbound HTTP through `src/scrapers/http.ts` (`12 MB` cap); return `ListJobsResult` (`truncated: true`) on mid-pagination errors/`429`s; compare raw fetched counts (`rawCount < total`); store summary rows with `extraction_meta_json.detailPending = true` when `detailFetchBudget` runs out.
- **R2 hygiene:** One deterministic key per job (`raw/<company>/<external_id>.json.gz`), overwritten in place and deleted on archive. Never embed timestamps.
- **Clef AI & dev guards:** Leave `APP_CONFIG.ai.enabled = false` unless explicitly asked. Keep `/__dev/*` strictly guarded by `ENVIRONMENT === "development"`. Never commit `.dev.vars`, `.cloudflare/`, `.devenv*`, `node_modules/`, or API keys.

## Verification

Before finishing any code, config, schema, or workflow change, run:

```bash
devenv shell -- npm run check
```

This runs `fmt:check`, `typecheck`, `lint` (`oxlint --type-aware --type-check`), `arch` (`dependency-cruiser`), `knip`, `invariants`, `test:migrations`, `test`, and `build`. For scraper or extraction changes, also verify against live endpoints or fixtures (note `cf dev` may stall in non-TTY background shells).

## Documentation Policy

Prefer self-documenting code, strict types, and Zod schemas over duplicating implementation details in prose. Update docs in the same task only when non-obvious context or catalog state changes:

- **Always keep [`data/research-backlog.json`](data/research-backlog.json) disjoint from [`data/companies.json`](data/companies.json)** — `data/companies.json` seeds shipped companies (including paused entries via `pausedReason`) into D1, while `data/research-backlog.json` owns only unshipped candidates and research-only notes (`companyResearch`).
- **Update when commands/setup change:** [`README.md`](README.md) (quick start, headline counts) and [`.agents/skills/local-d1-dev/SKILL.md`](.agents/skills/local-d1-dev/SKILL.md) (local migrations, `db:seed`, `/__dev/*`, R2/USAJobs ops, troubleshooting).

## Workspace Skills (`.agents/skills/`)

- `add-company` — onboarding, pausing, removing, or seeding companies in `data/companies.json` and updating `data/research-backlog.json`
- `bulk-company-research` — parallel swarm research and batched onboarding of many new employers
- `add-or-fix-adapter` — creating or debugging ATS adapters, `parseRawPayload`, and HTTP/truncation behavior
- `local-d1-dev` — `cf dev`, local D1 migrations, `npm run db:seed`, `/__dev/*`, R2/USAJobs ops, and troubleshooting
- `extraction-reparse` — deterministic extraction, adapter-backed R2 reparse, and Clef AI gating
- `frontend-dev` — Hono SSR views, design tokens, `public/styles.css` hash syncing, and UI safety/a11y
- `create-lint-rule` — turning review findings or bad patterns into automated lint/type/arch/invariant rules

## Repository Hygiene

- Do not leave one-off probe scripts, raw HTML/JSON dumps, or unused files in the repository.
- Keep edits clean and scoped.
