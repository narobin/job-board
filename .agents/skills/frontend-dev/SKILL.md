---
name: frontend-dev
description: Use when creating, editing, styling, or debugging SSR views in src/ui/, RSS/Atom renderers in src/ui/feeds/, HTML/feed routes in src/routes/, static assets in public/ (including public/styles.css), or UI formatting helpers in src/ui/format.ts.
---

# Frontend Development (Hono SSR + Zero-JS CSS)

This project renders pure server-side HTML with **`hono/jsx`** inside Cloudflare Workers—no client-side JS bundle, no SPA framework, and no CSS preprocessor. Interactive UI relies on native HTML (`<form method="get">`, `<details>`/`<summary>`, links, `role="tablist"`) and CSS (`prefers-color-scheme`, `:focus-visible`, `:focus-within`).

## Key Files

- `src/ui/layout.tsx` — HTML shell, `<head>`, font preloads, `STYLES_VERSION`, header/nav/footer
- `src/ui/pages/search.tsx` — `/` search feed, toggle strip, collapsible `<details class="filters-drawer">`, pagination
- `src/ui/pages/job-detail.tsx` — `/jobs/:id` reading view, `<dl class="manifest-list">`, grouped locations, apply CTA
- `src/ui/pages/companies.tsx` — `/companies` directory and `/companies/:slug` profile (`?tab=all|intern|ohio`, defaults to `all`)
- `src/ui/pages/status.tsx` — `/status` scrape health and recent `scrape_runs` tables
- `src/ui/components/job-row.tsx` — shared job feed row (compact/preview, FTS `<mark>` snippet via `renderFtsSnippet`, inline `<details class="loc-details">`)
- `src/ui/components/location-list.tsx` — shared state-grouped `<dl class="loc-state-list">`
- `src/ui/safe-html.ts` — sole module allowed to import `raw` from `hono/html` (exports `renderFtsSnippet`)
- `src/ui/location-display.ts` — `parseLocationDisplay`, `groupLocationsByState`, `summarizeLocationsText`
- `src/ui/format.ts` — enum label re-exports, pay/date formatters, `buildFilterUrl`, `sanitizeFtsSnippet`
- `src/ui/feeds/render.ts` — Atom 1.0 & RSS 2.0 XML renderers (pure helpers live in `src/shared/feeds.ts`)
- `src/steps/queries/filters.ts` — URL search/tab/feed filter parsing (defaults missing `?role=` and `?tab=` to `"all"`)
- `src/routes/pages.tsx`, `src/routes/feeds.ts`, & `src/routes/cache.ts` — thin route adapters calling `src/workflows/*` and `Cache-Control` presets
- `public/styles.css`, `public/_headers`, `public/favicon.svg`, `public/fonts/` — static assets served by `@cloudflare/vite-plugin`
- [references/design-system.md](./references/design-system.md) — color/font tokens, layout widths, reusable class inventory, and breakpoints

## Steps

1. **Reuse the existing design system and helpers first.**
   - Read [references/design-system.md](./references/design-system.md) before adding CSS rules or new components. Prefer existing tokens (`--bg`, `--ink`, `--accent`, `--oh-*`, `--warn-*`, `--rule*`) and component classes.
   - Import canonical labels from `src/shared/enums.ts` (or re-exports in `src/ui/format.ts`) and resolve display strings with `lookupLabel(MAP, key)` rather than duplicating label maps.
   - For location grouping/summaries, reuse `summarizeLocationsText`, `groupLocationsByState`, and `parseLocationDisplay` from `src/ui/location-display.ts` plus `<LocationStateGroups />`.
   - For new native HTML/CSS/accessibility primitives (forms, tables, disclosure, dark mode), consult the `modern-web-guidance` skill first if available.

2. **Follow `hono/jsx`, TypeScript, and layering constraints.**
   - Keep `.ts`/`.tsx` extensions on relative imports and use `import type` for type-only imports.
   - `src/ui/` may import only `src/shared/`, `src/config/`, and `hono/jsx` (never `adapters/`, `steps/`, `workflows/`, `routes/`, `entry/`, or `hono` router/context; enforced by both `oxlint` and `dependency-cruiser`).
   - Use standard HTML/SVG attributes in `hono/jsx`: `class=`, `for=`, `crossorigin=""`, `stroke-width=`, `stroke-linejoin=` (not React's `className`/`htmlFor`).
   - Account for `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess`: type optional props passed from nullable expressions as `foo?: string | undefined`.

3. **Keep state in URLs and routes thin.**
   - Drive search, tabs, view density (`?view=compact|preview`), and pagination through query params parsed in `src/steps/queries/filters.ts` (defaulting to `allRoles: true` and `tab = "all"`) and constructed with `buildFilterUrl(url, overrides)`.
   - Put read orchestration in `src/workflows/` so HTML pages, JSON API, and RSS/Atom feeds share the same behavior.
   - Set response caching with `setCacheControl(c, CACHE_CONTROL_FEED | CACHE_CONTROL_DETAIL | CACHE_CONTROL_STATUS)` from `src/routes/cache.ts` (automatically omitted when `ENVIRONMENT === "development"`).

4. **Sync `STYLES_VERSION` after every `public/styles.css` edit.**
   `public/_headers` serves `/styles.css` as `immutable` for 1 year, and `test/config.test.ts` enforces exact FNV-1a base-36 hash parity between `public/styles.css` and `STYLES_VERSION` in `src/ui/layout.tsx`:

   ```bash
   devenv shell -- node .agents/skills/frontend-dev/scripts/sync-styles-version.mjs --write
   ```

   Pass `--check` to verify without modifying `src/ui/layout.tsx`.

5. **Preserve HTML safety, accessibility, and responsive behavior.**
   - Rely on `hono/jsx` auto-escaping. `oxlint` bans importing `hono/html` everywhere in `src/ui/**` except `src/ui/safe-html.ts` — always call `renderFtsSnippet(...)` for FTS `<mark>` snippets.
   - Put `rel="noopener noreferrer"` on every `target="_blank"` link (`react/jsx-no-target-blank`).
   - Provide `aria-label` on icon-only links, inputs without visible `<label>`, `<nav>`, `<section>`, and compact `<summary>` controls; preserve `:focus-visible` outlines and semantic `<dl>`/`<dt>`/`<dd>` or `<table>` markup.
   - Check both `prefers-color-scheme: light` and `dark`, plus breakpoints at `<= 780px` and `<= 560px` (mobile `375px` width).

6. **Test and verify.**
   - Add or update unit tests in `test/search.test.ts`, `test/feeds.test.ts`, or `test/extract.test.ts` when changing helper logic.
   - Run `devenv shell -- npm run check`.

## Gotchas

- **Stale `STYLES_VERSION` fails Vitest:** Any whitespace or comment change in `public/styles.css` changes the FNV-1a hash and fails `test/config.test.ts` until `sync-styles-version.mjs --write` is run.
- **No client-side JS or external CDNs:** Keep fonts self-hosted in `public/fonts/` with matching `<link rel="preload">` tags in `src/ui/layout.tsx` and cache headers in `public/_headers`. Do not add client JS, CSS frameworks, or SPA tooling unless explicitly requested.
- **Preserving query params in `<form method="get">`:** Submitting a `GET` form replaces the query string with only its inputs. Keep active non-form params (like `view`) in `<input type="hidden">`, and keep reset links pointing to `/`.
- **Oxlint JSX setup:** `react/react-in-jsx-scope`, `react/no-unknown-property`, and `react/jsx-key` are intentionally `off` for `hono/jsx`, while `react/jsx-no-target-blank` (`error`), `jsx-a11y/alt-text` (`error`), `jsx-a11y/anchor-is-valid` (`error`), and `jsx-a11y/label-has-associated-control` (`warn`) are active.
- **Tabular numbers & long text:** Use `.mono` / `.num` (`font-variant-numeric: tabular-nums`) for counts, ages, pay, and dates; pair `min-width: 0` with flex children so long titles or URLs do not overflow narrow viewports.
- **`cf dev` in non-TTY shells:** Backgrounded `cf dev` may bind TCP without flushing HTTP responses; use an interactive terminal or Miniflare against the built Worker bundle.
