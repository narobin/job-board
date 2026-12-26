# Local Development & Operations

## Prerequisites

This repo uses **Nix / `devenv` / `direnv`** to provide Node.js `22.24.0` LTS, `npm`, `gitleaks`, `jq`, `python3`, `actionlint`, and `git-hooks` pre-commit hooks ([`devenv.nix`](../devenv.nix), [`.envrc`](../.envrc)):

```bash
direnv allow          # or run commands prefixed with: devenv shell -- <cmd>
npm install
```

Configured `git-hooks` pre-commit hooks: `end-of-file-fixer`, `trim-trailing-whitespace`, `gitleaks`, `oxfmt --check`, `oxlint`, `repo-invariants`, and `actionlint`.

## Running Locally

```bash
npm run dev           # runs `cf dev` (Vite + @cloudflare/vite-plugin, usually http://localhost:5173)
```

> **Note:** In a non-TTY backgrounded shell, `cf dev` may bind TCP without flushing HTTP responses; run `npm run dev` in a normal interactive terminal. For automated local Worker verification, build first with `npm run build` and dispatch against `.cloudflare/output/v1/workers/default/bundle/index.js` using Miniflare.

## Local D1 Migrations

Because `bindings.d1({ name: "ohio-aero-jobs-db" })` in [`cloudflare.config.ts`](../cloudflare.config.ts) does not yet specify a remote UUID `id`, `cf d1 list --local` returns `[]` and `cf d1 migrations apply` rejects non-UUID values.

1. Run `npm run dev` once so Miniflare creates `.cloudflare/state/v3/d1/miniflare-D1DatabaseObject/<hash>.sqlite`.
2. Apply migrations inside a transaction using the reusable `node:sqlite` helper script:

```bash
devenv shell -- node .agents/skills/local-d1-dev/scripts/apply-local-migrations.mjs
```

Once you create a production D1 database (`cf d1 create`) and set its UUID `id` in `cloudflare.config.ts`, standard `npx cf d1 migrations apply <database-id> --local` / `--remote` commands work out of the box.

## Dev-Only Trigger Endpoints

Mounted in [`src/routes/dev.ts`](../src/routes/dev.ts) and strictly guarded by `ENVIRONMENT === "development"` (return `404` otherwise). Examples assume port `5173` (substitute `curl -X POST` if you don't use `xh`):

```bash
# Sync src/config/companies/ into D1
xh POST localhost:5173/__dev/sync

# Scrape all enabled companies inline (synchronous JSON summary)
xh POST localhost:5173/__dev/scrape

# Scrape all enabled companies via SCRAPE_QUEUE (mirrors cron behavior)
xh POST "localhost:5173/__dev/scrape?mode=queue"

# Scrape one company (optionally cap per-job detail fetches for fast testing)
xh POST "localhost:5173/__dev/scrape/anduril?maxDetails=25"

# Re-run deterministic extraction from saved R2 payloads (no external HTTP)
xh POST localhost:5173/__dev/reparse/pivot-robotics

# Test Clef AI enrichment on one posting (requires AI binding + ai.enabled = true)
xh POST localhost:5173/__dev/enrich/123
```

## Scheduling & Queues

- **Cron schedule:** Defined in `APP_CONFIG.scrapeCron` ([`src/config/app.config.ts`](../src/config/app.config.ts)) and mirrored in `triggers.scheduled({ schedule: "0 6 * * *" })` inside [`cloudflare.config.ts`](../cloudflare.config.ts) _(kept as a literal there because importing `src/config/app.config.ts` from `cloudflare.config.ts` caused a Vite SSR module-graph error during `cf dev`)._
- **`scheduled()`** calls `triggerAllScrapes(env, "cron", { inline: !env.SCRAPE_QUEUE })`, pushing one message per enabled company onto `SCRAPE_QUEUE`.
- **`SCRAPE_QUEUE`** processes 1 company per invocation (`maxBatchSize: 1`, `maxRetries: 2`, DLQ `ohio-aero-scrape-dlq`), isolating slow/failing ATS endpoints and subrequest budgets.

## Enabling USAJobs (`afrl-usajobs` & `nasa-glenn-pathways`)

1. Request a free API key at https://developer.usajobs.gov/.
2. Copy [`.dev.vars.example`](../.dev.vars.example) to `.dev.vars` (gitignored) and populate `USAJOBS_API_KEY` and `USAJOBS_USER_AGENT` (your registered email). In production, set both as Worker secrets via `cf`.

- Both `afrl-usajobs` ([`dayton-defense.ts`](../src/config/companies/dayton-defense.ts)) and `nasa-glenn-pathways` ([`autonomy-adjacent.ts`](../src/config/companies/autonomy-adjacent.ts)) are configured in `src/config/companies/`. Both secret bindings are declared unconditionally in [`cloudflare.config.ts`](../cloudflare.config.ts) so `cf dev` loads them from `.dev.vars`.

_(Note: when running `npm test`, Vitest may print a harmless warning that `USAJOBS_API_KEY`/`USAJOBS_USER_AGENT` aren't set in `.dev.vars.test`.)_

## Production R2 Lifecycle Rules

Configure once in the Cloudflare dashboard or via `cf`:

- `raw/` prefix: expire after **45 days** (safety net for orphaned objects)
- `debug/` prefix: expire after **7 days**
- Incomplete multipart uploads: abort after **7 days**

## Verification Commands

```bash
devenv shell -- npm run check   # runs fmt:check, typecheck, lint, arch, knip, invariants, test:migrations, test, and build

# Individual scripts
npm run fmt                     # oxfmt .
npm run fmt:check               # oxfmt --check .
npm run typecheck               # tsc --noEmit
npm run lint                    # oxlint --type-aware --type-check
npm run lint:fix                # oxlint --type-aware --fix
npm run arch                    # depcruise --config .dependency-cruiser.cjs src cloudflare.config.ts
npm run knip                    # knip
npm run invariants              # node scripts/check-repo-invariants.mjs
npm run test:migrations         # node scripts/test-migrations.mjs
npm run test                    # vitest run
npm run test:coverage           # vitest run --coverage
npm run build                   # cf build (outputs .cloudflare/output/v1/workers/default/bundle/index.js)
```

GitHub Actions CI ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) runs `npm run check`, `npm audit --omit=dev --audit-level=high`, and `gitleaks`.

## Agent Customizations (`.agents/`)

- **[`AGENTS.md`](../AGENTS.md):** Repository conventions, non-negotiable invariants, documentation policy, and `devenv` execution rules for coding agents.
- **Hooks ([`.agents/hooks.json`](../.agents/hooks.json)):**
  - `workspace-preflight` (`SessionStart`): verifies environment/tooling readiness (`hooks/session_env_check.py`).
  - `repo-safety-guard` (`PreToolUse`): blocks unsafe commands/edits (`hooks/safety_guard.py`).
  - `post-edit-lint` (`PostToolUse`): runs targeted checks after file edits (`hooks/post_edit_lint.sh`).
  - `verify-before-stop` (`Stop`): checks verification status before finishing (`hooks/stop_verify.py`).
- **Workspace Skills ([`.agents/skills/`](../.agents/skills/)):**
  - **`add-company`** — onboarding, pausing, removing, or moving companies in `src/config/companies/` and updating `data/research-backlog.json`
  - `bulk-company-research` — parallel swarm research and batched onboarding of many new employers
  - `add-or-fix-adapter` — creating or debugging ATS adapters and HTTP/truncation behavior
  - `local-d1-dev` — `cf dev`, local D1 migrations script, `/__dev/*`, and Miniflare checks
  - `extraction-reparse` — deterministic extraction, R2 reparse, and Clef AI gating
  - `frontend-dev` — Hono SSR views, design tokens, `public/styles.css` hash syncing, and UI safety/a11y
  - `create-lint-rule` — turning review findings into automated lint, type, arch, or invariant rules

## Troubleshooting

- **Eightfold HTTP `429` (`eaton`, `caci`):** Eightfold PCSX hard-caps page size at `10`. Keep `pageDelayMs: 1200` and lower `maxPages` if running synchronously; partial progress is saved and archiving is skipped automatically (`skipped_sanity`).
- **Large Greenhouse boards (`anduril`):** `?content=true` exceeds 47 MB. Use `includeContent: false` + `fetchJobDetail` per job with progressive `detailPending` hydration.
- **Jobs stuck with `status = 'skipped_sanity'`:** Check `error_message` on `/status` — usually caused by `maxPages` capping below `total`, a mid-pagination `429`, or a genuine board-size drop >60%.
- **Missing Ohio matches on a company:** Inspect raw location strings via `job_locations.location_raw` in D1 or the ATS response — e.g., ISO `US-OH` format was added to [`src/extract/locations.ts`](../src/extract/locations.ts) after inspecting Swagelok.
- **`*.icims.com` DNS failures / client-side Algolia (`peraton`):** Deferred for Browser Rendering or Pass 2 API discovery.
