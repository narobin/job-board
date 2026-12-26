---
name: frontend-dev
description: Use when creating, editing, styling, or debugging SSR views in src/views/, HTML page routes in src/routes/pages.tsx, static assets in public/ (including public/styles.css), or UI formatting/filter helpers in src/utils/format.ts.
---

# Frontend Development (Hono SSR + Zero-JS CSS)

This project renders pure server-side HTML with **`hono/jsx`** inside Cloudflare Workers—no client-side JS bundle, no SPA framework, and no CSS preprocessor. Interactive UI relies on native HTML (`<form method="get">`, `<details>`/`<summary>`, links, `role="tablist"`) and CSS (`prefers-color-scheme`, `:focus-visible`, `:focus-within`).

## Key Files

- `src/views/layout.tsx` — HTML shell, `<head>`, font preloads, `STYLES_VERSION`, header/nav/footer
- `src/views/search.tsx` — `/` search feed, toggle strip, collapsible `<details class="filters-drawer">`, pagination
- `src/views/job-detail.tsx` — `/jobs/:id` reading view, `<dl class="manifest-list">`, grouped locations, apply CTA
- `src/views/companies.tsx` — `/companies` directory and `/companies/:slug` profile (`?tab=intern|ohio|all`)
- `src/views/status.tsx` — `/status` scrape health and recent `scrape_runs` tables
- `src/views/components/job-row.tsx` — shared job feed row (compact/preview, FTS `<mark>` snippet, inline `<details class="loc-details">`)
- `src/views/components/location-list.tsx` — shared state-grouped `<dl class="loc-state-list">`
- `src/routes/pages.tsx` & `src/routes/shared.ts` — SSR handlers and `Cache-Control` presets
- `src/utils/format.ts` — enum label re-exports, pay/date formatters, URL filter parsing/building, `sanitizeFtsSnippet`
- `public/styles.css`, `public/_headers`, `public/favicon.svg`, `public/fonts/` — static assets served by `@cloudflare/vite-plugin`
- [references/design-system.md](./references/design-system.md) — color/font tokens, layout widths, reusable class inventory, and breakpoints

## Steps

1. **Reuse the existing design system and helpers first.**
   - Read [references/design-system.md](./references/design-system.md) before adding CSS rules or new components. Prefer existing tokens (`--bg`, `--ink`, `--accent`, `--oh-*`, `--warn-*`, `--rule*`) and component classes.
   - Import canonical labels from `src/types/enums.ts` (or re-exports in `src/utils/format.ts`) and resolve display strings with `lookupLabel(MAP, key)` rather than duplicating label maps (`npm run invariants` blocks re-declaring exported enum constants).
   - For location grouping/summaries, reuse `summarizeLocationsText`, `groupLocationsByState`, and `parseLocationDisplay` from `src/extract/locations.ts` plus `<LocationStateGroups />`.
   - For new native HTML/CSS/accessibility primitives (forms, tables, disclosure, dark mode), consult the `modern-web-guidance` skill first if available.

2. **Follow `hono/jsx`, TypeScript, and layering constraints.**
   - Keep `.ts`/`.tsx` extensions on relative imports and use `import type` for type-only imports.
   - Never add runtime imports from `src/db/`, `src/jobs/`, `src/scrapers/`, or `src/storage/` inside `src/views/` (`.dependency-cruiser.cjs` `views-layer` allows type-only imports only).
   - Use standard HTML/SVG attributes in `hono/jsx`: `class=`, `for=`, `crossorigin=""`, `stroke-width=`, `stroke-linejoin=` (not React's `className`/`htmlFor`).
   - Account for `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess`: type optional props passed from nullable expressions as `foo?: string | undefined`.

3. **Keep state in URLs and routes SSR-complete.**
   - Drive search, tabs, view density (`?view=compact|preview`), and pagination through query params parsed by `parseSearchFiltersFromParams(url)` and constructed with `buildFilterUrl(url, overrides)`.
   - Set response caching with `setCacheControl(c, CACHE_CONTROL_FEED | CACHE_CONTROL_DETAIL | CACHE_CONTROL_STATUS)` from `src/routes/shared.ts` (automatically omitted when `ENVIRONMENT === "development"`).
   - When adding or changing query parameters or status/company fields, keep `src/routes/api.ts` consistent where applicable.

4. **Sync `STYLES_VERSION` after every `public/styles.css` edit.**
   `public/_headers` serves `/styles.css` as `immutable` for 1 year, so `scripts/check-repo-invariants.mjs` enforces exact FNV-1a base-36 hash parity between `public/styles.css` and `STYLES_VERSION` in `src/views/layout.tsx`:

   ```bash
   devenv shell -- node .agents/skills/frontend-dev/scripts/sync-styles-version.mjs --write
   ```

   Pass `--check` to verify without modifying `src/views/layout.tsx`.

5. **Preserve HTML safety, accessibility, and responsive behavior.**
   - Rely on `hono/jsx` auto-escaping. Only call `raw()` with `sanitizeFtsSnippet(...)` (escapes HTML and re-allows `<mark>`/`</mark>` only).
   - Put `rel="noopener noreferrer"` on every `target="_blank"` link (`react/jsx-no-target-blank`).
   - Provide `aria-label` on icon-only links, inputs without visible `<label>`, `<nav>`, `<section>`, and compact `<summary>` controls; preserve `:focus-visible` outlines and semantic `<dl>`/`<dt>`/`<dd>` or `<table>` markup.
   - Check both `prefers-color-scheme: light` and `dark`, plus breakpoints at `<= 780px` and `<= 560px` (mobile `375px` width).

6. **Test and verify.**
   - Add or update unit tests in `test/search.test.ts` (formatters, filter parsing, `sanitizeFtsSnippet`) or `test/extract.test.ts` (location display helpers) when changing helper logic.
   - Run the full check suite:
     ```bash
     devenv shell -- npm run check
     ```
   - Inspect rendered HTML/UI across affected routes (`/`, `/jobs/:id`, `/companies`, `/companies/:slug`, `/status`) using `cf dev` in an interactive terminal—or build with `devenv shell -- npm run build` and dispatch against `.cloudflare/output/v1/workers/default/bundle/index.js` via Miniflare when running non-interactively (see the `local-d1-dev` skill).

## Gotchas

- **Stale `STYLES_VERSION` breaks CI:** Any whitespace or comment change in `public/styles.css` changes the FNV-1a hash and fails `npm run invariants` until `sync-styles-version.mjs --write` is run.
- **`raw()` invariant only scans top-level `src/views/`:** `scripts/check-repo-invariants.mjs` uses a non-recursive `readdirSync` on `src/views/`, so it does not inspect `src/views/components/` (where `job-row.tsx` lives). Never bypass `sanitizeFtsSnippet(...)` in nested components either.
- **No client-side JS or external CDNs:** Keep fonts self-hosted in `public/fonts/` with matching `<link rel="preload">` tags in `src/views/layout.tsx` and cache headers in `public/_headers`. Do not add client JS, CSS frameworks, or SPA tooling unless explicitly requested.
- **Preserving query params in `<form method="get">`:** Submitting a `GET` form replaces the query string with only its inputs. Keep active non-form params (like `view`) in `<input type="hidden">`, and keep reset links pointing to `/`.
- **Oxlint JSX setup:** `react/react-in-jsx-scope`, `react/no-unknown-property`, and `react/jsx-key` are intentionally `off` for `hono/jsx`, while `react/jsx-no-target-blank` (`error`), `jsx-a11y/alt-text` (`error`), `jsx-a11y/anchor-is-valid` (`error`), and `jsx-a11y/label-has-associated-control` (`warn`) are active.
- **Tabular numbers & long text:** Use `.mono` / `.num` (`font-variant-numeric: tabular-nums`) for counts, ages, pay, and dates; pair `min-width: 0` with flex children so long titles or URLs do not overflow narrow viewports.
- **`cf dev` in non-TTY shells:** Backgrounded `cf dev` may bind TCP without flushing HTTP responses; use an interactive terminal or Miniflare against the built Worker bundle.
