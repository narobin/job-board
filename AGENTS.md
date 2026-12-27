# AGENTS.md — Instructions for Coding Agents

Follow these conventions for every change in this repository.

## Environment & Execution

- **Always use `devenv`:** Node.js `22.24.0`, `npm`, `gitleaks`, `jq`, `python3`, `actionlint`, and pre-commit hooks are managed in [`devenv.nix`](devenv.nix). If `direnv` is not active in your shell (default shell has no `node`/`npm` on `PATH`), run commands as `devenv shell -- <cmd>`.
- **Runtime & tooling:** Cloudflare Workers (`compatibilityDate: "2026-12-01"`, `nodejs_compat`) + Hono SSR (`hono/jsx`), configured with the **`cf` CLI** and [`cloudflare.config.ts`](cloudflare.config.ts). Never introduce `wrangler.toml`/`wrangler.jsonc` or a client-side SPA framework unless explicitly requested.
- **Generated Worker `Env`:** Binding types come from `@cloudflare/config`'s auto-generated `.cloudflare/types/index.d.ts` (`npm run typegen` / `cf workers types`). Only app-defined queue payload types live in [`src/shared/types/queues.ts`](src/shared/types/queues.ts).
- **TypeScript:** Strict mode (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `allowImportingTsExtensions`). Keep `.ts`/`.tsx` extensions on relative imports and use `import type` for type-only imports.

## Architecture: Composed Method + Layered Structure

Dependencies flow strictly inward (enforced by both [`oxlint.config.ts`](oxlint.config.ts) `no-restricted-imports` and [`.dependency-cruiser.cjs`](.dependency-cruiser.cjs)):

```text
src/
  index.ts       # Tiny default export re-exporting entry/{fetch,queue,scheduled}
  config/        # Static non-secret APP_CONFIG (pure leaf; banned from cloudflare.config.ts)
  entry/         # fetch.ts, queue.ts, scheduled.ts, and deps.ts (Env -> capability deps)
  routes/        # Thin Hono adapters: pages.tsx, api.ts, feeds.ts, dev.ts, cache.ts
  workflows/     # One file per plain-English business operation (deps-injected)
  steps/         # Single-purpose domain operations + steps/extract/job.ts
  adapters/      # External I/O: d1/ (read/write), r2/, queues/, ai/, http/, ats/, runtime.ts
  ui/            # Pure hono/jsx components, location-display.ts, feeds/render.ts, safe-html.ts
  shared/        # Schemas, enums (incl. ADAPTER_TYPES), types, pure extract/html, locations, feeds
```

- **Workflows stay readable & pure of SDK internals:** No raw SQL, `fetch`, `new Date()`, `console.*`, HTTP status codes, HTML/TSX, or Hono `Context` inside `src/workflows/`. Inject side effects via minimal capability interfaces from [`src/shared/types/deps.ts`](src/shared/types/deps.ts).
- **One logger:** Route structured JSON logging through `createLogger` in [`src/adapters/runtime.ts`](src/adapters/runtime.ts) (`no-console` is enabled everywhere else).
- **No inline SQL outside `src/adapters/d1/`:** Keep D1 reads in `jobs-read.ts` and writes in `jobs-write.ts`. `applyMissedRuns` returns `{ archivedCount, r2KeysToDelete }` so workflows call `rawStore.deleteMany(...)` explicitly.
- **Default role & company tab is `"all"`:** Missing `?role=` or `?tab=` always defaults to all roles (`allRoles: true` / `tab = "all"`). Keep `APP_CONFIG.ingest.defaultUiRoleFilter` strictly to define the student/early-career bucket (`intern_count` and `STUDENT_ROLE_TYPES`).

## Style & Agent Efficiency

- **Minimize comments:** Do not write comments that narrate _what_ code does or excuse shortcuts/workarounds — fix the design or code properly instead. Keep a comment only for a genuine, non-obvious _why_ (such as an external ATS quirk or non-cryptographic jitter).
- **Delegate easy work to cheap subagents:** For bounded, low-complexity tasks (config files, mechanical doc edits, repetitive fixture updates, simple scripts), invoke subagents with cheap models (`flash` / `flash_lite`), running independent tasks in parallel. Keep architecture, tricky debugging, strict type fixes, and final verification on the primary model.

## Non-Negotiable Invariants

- **Config boundary:** Never import `src/config/app.config.ts` from `cloudflare.config.ts` (triggers a Vite SSR module-graph error during `cf dev`). Mirror `triggers.scheduled({ schedule })` manually with `APP_CONFIG.scrapeCron` (verified by [`test/config.test.ts`](test/config.test.ts)).
- **Verify ATS endpoints live:** Never guess hostnames, Workday sites, Greenhouse tokens, or Ashby slugs. Probe read-only first; keep unverified/blocked entries `enabled: false` with `pausedReason` set in `data/companies.json`.
- **D1 is the runtime source of truth for companies:** Shipped company seed data lives in `data/companies.json` (outside `src/`) and is pushed into D1 via `npm run db:seed -- --local` (never bundle company lists into `src/`). Keep non-secret global constants/timeouts in `APP_CONFIG` (`src/config/app.config.ts`).
- **Partial progress & budgets:** Route outbound HTTP through [`src/adapters/http/client.ts`](src/adapters/http/client.ts) (`12 MB` cap); return `ListJobsResult` (`truncated: true`) on mid-pagination errors/`429`s; compare raw fetched counts (`rawCount < total`); store summary rows with `extraction_meta_json.detailPending = true` when `detailFetchBudget` runs out.
- **R2 hygiene:** One deterministic key per job (`raw/<company>/<external_id>.json.gz`), overwritten in place and deleted on archive. Never embed timestamps.
- **XSS safety:** `hono/html` (`raw()`) is banned by `oxlint` everywhere except [`src/ui/safe-html.ts`](src/ui/safe-html.ts) (`renderFtsSnippet`).
- **Clef AI & dev guards:** Leave `APP_CONFIG.ai.enabled = false` unless explicitly asked. Keep `/__dev/*` strictly guarded by `ENVIRONMENT === "development"`. Never commit `.dev.vars`, `.cloudflare/`, `.devenv*`, `node_modules/`, or API keys.

## Verification

Before finishing any code, config, schema, or workflow change, run:

```bash
devenv shell -- npm run check
```

This runs `typegen` (`cf workers types`), `fmt:check`, `typecheck`, `lint` (`oxlint --type-aware --type-check`), `arch` (`dependency-cruiser`), `knip`, `test:migrations`, `test` (including `test/config.test.ts`), and `build`. For scraper or extraction changes, also verify against live endpoints or fixtures (note `cf dev` may stall in non-TTY background shells).

## Documentation Policy

Prefer self-documenting code, strict types, and Zod schemas over duplicating implementation details in prose. Update docs in the same task only when non-obvious context or catalog state changes:

- **Always keep [`data/research-backlog.json`](data/research-backlog.json) disjoint from [`data/companies.json`](data/companies.json)** — `data/companies.json` seeds shipped companies (including paused entries via `pausedReason`) into D1, while `data/research-backlog.json` owns only unshipped candidates and research-only notes (`companyResearch`).
- **Update when commands/setup change:** [`README.md`](README.md) (quick start, headline counts) and [`.agents/skills/local-d1-dev/SKILL.md`](.agents/skills/local-d1-dev/SKILL.md) (local migrations, `db:seed`, `/__dev/*`, R2/USAJobs ops, troubleshooting).

## Workspace Skills (`.agents/skills/`)

- `add-company` — onboarding, pausing, removing, or seeding companies in `data/companies.json` and updating `data/research-backlog.json`
- `bulk-company-research` — parallel swarm research and batched onboarding of many new employers
- `add-or-fix-adapter` — creating or debugging ATS adapters under `src/adapters/ats/` and HTTP/truncation behavior
- `local-d1-dev` — `cf dev`, local D1 migrations, `npm run db:seed`, `/__dev/*`, R2/USAJobs ops, and troubleshooting
- `extraction-reparse` — deterministic extraction (`src/steps/extract/`, `src/shared/locations.ts`, `src/shared/extract/html.ts`), offline R2 reparse, and Clef AI
- `frontend-dev` — pure `hono/jsx` views in `src/ui/`, design tokens, `STYLES_VERSION`, RSS/Atom rendering, and safety/a11y
- `create-lint-rule` — turning review findings into `oxlint`, `dependency-cruiser`, TypeScript/Zod, or Vitest checks

## Repository Hygiene

- Do not leave one-off probe scripts, raw HTML/JSON dumps, or unused files in the repository.
- Keep edits clean and scoped.
