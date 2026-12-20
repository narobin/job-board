# Local Development & Operations

## Prerequisites

This repo uses **Nix / `devenv` / `direnv`** to provide Node.js `22.24.0` LTS and `npm` ([`devenv.nix`](../devenv.nix), [`.envrc`](../.envrc)):

```bash
direnv allow          # or run commands prefixed with: devenv shell -- <cmd>
npm install
```

## Running Locally

```bash
npm run dev           # runs `cf dev` (Vite + @cloudflare/vite-plugin, usually http://localhost:5173)
```

> **Note:** In a non-TTY backgrounded shell, `cf dev` may bind TCP without flushing HTTP responses; run `npm run dev` in a normal interactive terminal. For automated local Worker verification, build first with `npm run build` and dispatch against `.cloudflare/output/v1/workers/default/bundle/index.js` using Miniflare.

## Local D1 Migrations

Because `bindings.d1({ name: "ohio-aero-jobs-db" })` in [`cloudflare.config.ts`](../cloudflare.config.ts) does not yet specify a remote UUID `id`, `cf d1 list --local` returns `[]` and `cf d1 migrations apply` rejects non-UUID values.

1. Run `npm run dev` once so Miniflare creates `.cloudflare/state/v3/d1/miniflare-D1DatabaseObject/<hash>.sqlite`.
2. Apply [`migrations/0001_initial_schema.sql`](../migrations/0001_initial_schema.sql) directly inside a single transaction using Node 22's built-in `node:sqlite`:

```bash
node --input-type=module -e '
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
const dir = ".cloudflare/state/v3/d1/miniflare-D1DatabaseObject";
const file = fs.readdirSync(dir).find((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite");
const db = new DatabaseSync(`${dir}/${file}`);
db.exec("BEGIN;");
db.exec(fs.readFileSync("migrations/0001_initial_schema.sql", "utf8"));
db.exec("CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);");
db.prepare("INSERT OR IGNORE INTO d1_migrations (name) VALUES (?)").run("0001_initial_schema.sql");
db.exec("COMMIT;");
db.close();
'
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

- **Cron schedule:** Defined in `APP_CONFIG.scrapeCron` ([`src/config/app.config.ts`](../src/config/app.config.ts)) and mirrored in `triggers.scheduled({ schedule: "0 6 * * *" })` inside [`cloudflare.config.ts`](../cloudflare.config.ts) *(kept as a literal there because importing `src/config/app.config.ts` from `cloudflare.config.ts` caused a Vite SSR module-graph error during `cf dev`).*
- **`scheduled()`** calls `triggerAllScrapes(env, "cron", { inline: !env.SCRAPE_QUEUE })`, pushing one message per enabled company onto `SCRAPE_QUEUE`.
- **`SCRAPE_QUEUE`** processes 1 company per invocation (`maxBatchSize: 1`, `maxRetries: 2`, DLQ `ohio-aero-scrape-dlq`), isolating slow/failing ATS endpoints and subrequest budgets.

## Enabling USAJobs (`afrl-usajobs` & `nasa-glenn-pathways`)

1. Request a free API key at https://developer.usajobs.gov/.
2. Copy [`.dev.vars.example`](../.dev.vars.example) to `.dev.vars` (gitignored) and populate `USAJOBS_API_KEY` and `USAJOBS_USER_AGENT` (your registered email). In production, set both as Worker secrets via `cf`.
3. Uncomment `USAJOBS_API_KEY` / `USAJOBS_USER_AGENT` for dev in `cloudflare.config.ts` if testing locally, and set `enabled: true` on `afrl-usajobs` ([`dayton-defense.ts`](../src/config/companies/dayton-defense.ts)) and `nasa-glenn-pathways` ([`autonomy-adjacent.ts`](../src/config/companies/autonomy-adjacent.ts)).

*(Note: when running `npm test`, Vitest may print a harmless warning that `USAJOBS_API_KEY`/`USAJOBS_USER_AGENT` aren't set in `.dev.vars.test`.)*

## Production R2 Lifecycle Rules

Configure once in the Cloudflare dashboard or via `cf`:
- `raw/` prefix: expire after **45 days** (safety net for orphaned objects)
- `debug/` prefix: expire after **7 days**
- Incomplete multipart uploads: abort after **7 days**

## Verification Commands

```bash
npm run typecheck   # tsc --noEmit
npm test            # vitest run (16 tests across adapters, extract, search)
npm run build       # cf build (outputs .cloudflare/output/v1/workers/default/bundle/index.js)
```

## Troubleshooting

- **Eightfold HTTP `429` (`eaton`, `caci`):** Eightfold PCSX hard-caps page size at `10`. Keep `pageDelayMs: 1200` and lower `maxPages` if running synchronously; partial progress is saved and archiving is skipped automatically (`skipped_sanity`).
- **Large Greenhouse boards (`anduril`):** `?content=true` exceeds 47 MB. Use `includeContent: false` + `fetchJobDetail` per job with progressive `detailPending` hydration.
- **Jobs stuck with `status = 'skipped_sanity'`:** Check `error_message` on `/status` — usually caused by `maxPages` capping below `total`, a mid-pagination `429`, or a genuine board-size drop >60%.
- **Missing Ohio matches on a company:** Inspect raw location strings via `job_locations.location_raw` in D1 or the ATS response — e.g., ISO `US-OH` format was added to [`src/extract/locations.ts`](../src/extract/locations.ts) after inspecting Swagelok.
- **`*.icims.com` DNS failures / client-side Algolia (`peraton`):** Deferred for Browser Rendering or Pass 2 API discovery.
