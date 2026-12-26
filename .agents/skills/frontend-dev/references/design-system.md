# Design System Reference

Exact values match `public/styles.css` and `public/favicon.svg`. Update this file when changing theme tokens, fonts, layout widths, or breakpoints.

## Aesthetic Direction

- **Archival paper (light) / warm graphite (dark)** editorial job index inspired by Miniflux.
- High information density with quiet chrome: hairline rules (`1px solid var(--rule)`), flat surfaces, row hover tint (`--bg-subtle`) with a `2px` `--accent` left rule, and zero drop-shadow card clutter.
- Light/dark theme switches automatically via `@media (prefers-color-scheme: dark)` and `color-scheme: light dark`.

## CSS Custom Properties (`:root`)

### Typography

- `--font-sans`: `"Instrument Sans"`, system sans fallbacks (`400–700` variable weight)
- `--font-mono`: `"IBM Plex Mono"`, system mono fallbacks (`400`, `500`)
- Base: `15px` / `1.5` line-height, `-webkit-font-smoothing: antialiased`, `text-rendering: optimizeLegibility`.
- Use `--font-mono` + `font-variant-numeric: tabular-nums` (`.mono`, `.num`) for numeric columns, ages, pay, codes, and section eyebrows.

### Palette

| Token             | Light (Archival Paper) | Dark (Warm Graphite) | Usage                                          |
| ----------------- | ---------------------- | -------------------- | ---------------------------------------------- |
| `--bg`            | `#fafaf7`              | `#161614`            | Page background, sticky header mix             |
| `--bg-subtle`     | `#f2f1eb`              | `#1e1e1b`            | Hover row tint, filter drawer body, pills      |
| `--surface`       | `#ffffff`              | `#1b1b18`            | Inputs, selects, nested disclosure panels      |
| `--rule`          | `#e2e0d7`              | `#2b2b26`            | Default hairline dividers                      |
| `--rule-strong`   | `#c9c6b9`              | `#4e4d45`            | Input borders, table top rule, link underlines |
| `--ink`           | `#191916`              | `#ebe9e1`            | Primary text, titles, strong counts            |
| `--ink-secondary` | `#43413b`              | `#c7c4b9`            | Body prose, snippets, company names            |
| `--ink-muted`     | `#69675e`              | `#929085`            | Metadata, captions, inactive nav/controls      |
| `--accent`        | `#c2410c`              | `#f07a47`            | Active underline, CTA, focus ring, skipped dot |
| `--accent-hover`  | `#9a3412`              | `#f59a72`            | Primary button hover                           |
| `--accent-soft`   | `#fff1eb`              | `#2e1e16`            | Subtle accent tint                             |
| `--oh-ink`        | `#1b653c`              | `#6bc992`            | Ohio focus badge/text, `complete` status       |
| `--oh-bg`         | `#e7f3ec`              | `#162a1f`            | `.oh-tag` background                           |
| `--warn-ink`      | `#a42828`              | `#ee8b8b`            | Archived tag/banner, `failed` status           |
| `--warn-bg`       | `#fceeee`              | `#321919`            | `.warn-tag`, `.notice-bar` background          |
| `--mark-bg`       | `#f5e2a3`              | `#4b3d13`            | FTS5 `<mark>` highlight background             |
| `--mark-ink`      | `#191916`              | `#f7f4eb`            | FTS5 `<mark>` highlight text                   |

### Layout & Rhythm

| Token            | Value    | Usage                                              |
| ---------------- | -------- | -------------------------------------------------- |
| `--measure-feed` | `860px`  | Default `.container` (`/`, `/companies`, profiles) |
| `--measure-read` | `700px`  | `.container-read` (`/jobs/:id` reading measure)    |
| `--measure-wide` | `1020px` | `.container-wide` (header, footer, `/status`)      |
| `--header-h`     | `52px`   | Sticky translucent header (`color-mix` + blur)     |
| `--control-h`    | `34px`   | Default button & select height (search row `40px`) |
| `--radius`       | `4px`    | Inputs, buttons, panels (tags use `2px`)           |

Pass `width="feed" | "read" | "wide"` to `<Layout>`.

## Self-Hosted Static Assets (`public/`)

| Path                                            | Size   | Cache-Control (`public/_headers`) | Notes                                              |
| ----------------------------------------------- | ------ | --------------------------------- | -------------------------------------------------- |
| `public/fonts/instrument-sans-latin-wght.woff2` | ~29 KB | `max-age=31536000, immutable`     | Preloaded in `layout.tsx`, `font-display: swap`    |
| `public/fonts/ibm-plex-mono-latin-400.woff2`    | ~14 KB | `max-age=31536000, immutable`     | Preloaded in `layout.tsx`, `font-display: swap`    |
| `public/fonts/ibm-plex-mono-latin-500.woff2`    | ~14 KB | `max-age=31536000, immutable`     | Used for mono labels/tags (`font-weight: 500`)     |
| `public/styles.css`                             | ~29 KB | `max-age=31536000, immutable`     | Versioned via `/styles.css?v=${STYLES_VERSION}`    |
| `public/favicon.svg`                            | <1 KB  | `max-age=86400`                   | Inline `prefers-color-scheme: dark` SVG stylesheet |

The header brand mark SVG in `src/views/layout.tsx` mirrors `public/favicon.svg` using `stroke="currentColor"` and `fill="var(--accent)"`.

## Reusable Class Inventory

- **Shell & utilities:** `.container`, `.container-read`, `.container-wide`, `.site-header`, `.brand`, `.brand-mark`, `.brand-suffix`, `.nav`, `.main-content`, `.site-footer`, `.mono`, `.muted`, `.num`, `.page-head`, `.page-kicker`, `.breadcrumb`, `.empty-state`, `.pagination`
- **Buttons & inputs:** `.search-bar-row`, `.search-input`, `.btn`, `.btn-search`, `.btn-accent`, `.btn-subtle`, `.field`, `.field-checkbox`
- **Search filter strip & drawer:** `.toggle-strip`, `.toggle-group`, `.toggle-link` (`.is-active`, `.is-oh`), `.toggle-sep`, `.toggle-clear`, `.toggle-count`, `.dot-oh`, `.strip-right`, `.view-switch`, `.filters-drawer`, `.summary-left`, `.summary-chevron`, `.summary-active`, `.filters-body`, `.filter-grid`, `.ohio-metro-row`, `.filter-actions`
- **Job rows & tags:** `.job-feed`, `.job-row` (`.is-archived`), `.job-row-head`, `.job-row-title-wrap`, `.job-row-title`, `.oh-tag`, `.warn-tag`, `.job-row-right`, `.job-pay`, `.job-age`, `.job-ext`, `.job-row-meta`, `.job-company-link`, `.meta-sep`, `.meta-code`, `.meta-code-accent`, `.job-loc-inline`, `.job-loc-oh`, `.job-loc-focus`, `.job-row-snippet`, `.job-row-skills`
- **Location disclosures (`<details>`):** `.loc-details`, `.loc-details-detail`, `.loc-summary`, `.loc-chevron`, `.loc-panel`, `.loc-panel-head`, `.loc-state-list`, `.loc-state-row` (`.is-ohio`, `.is-focus`), `.loc-state-code`, `.loc-state-count`, `.loc-detail-inline-groups`, `.loc-detail-preview`
- **Detail view (`/jobs/:id`):** `.notice-bar`, `.article-head`, `.article-sub`, `.article-cta-row`, `.manifest-list`, `.manifest-item`, `.manifest-wide`, `.inline-links`, `.inline-links-mono`, `.article-section`, `.prose-text`, `.article-foot`
- **Companies (`/companies`, `/companies/:slug`):** `.dir-filter-bar`, `.company-list`, `.company-row`, `.company-row-main`, `.company-row-title`, `.company-sites`, `.company-desc`, `.company-row-side`, `.company-counts`, `.oh-count`, `.company-careers-link`, `.profile-head`, `.profile-desc`, `.profile-tabs`, `.tab-group`, `.tab-link`, `.tab-more`
- **Status tables (`/status`):** `.status-section`, `.table-wrap`, `.data-table`, `.col-opt` (hidden `<= 780px`), `.status-indicator`, `.status-dot`, `.status-ok`, `.status-fail`, `.status-skip`, `.status-idle`, `.status-error-line`

## Native Disclosure Pattern

Keep `<details>`/`<summary>` consistent across the app:

- Suppress the native marker with `list-style: none` and `summary::-webkit-details-marker { display: none; }`.
- Render `<span class="summary-chevron" aria-hidden="true">▸</span>` (or `.loc-chevron`) and rotate `90deg` on `[open]`.
- For inline multi-location disclosures inside flex-wrapped `.job-row-meta`, use `.loc-details[open] { display: block; flex-basis: 100%; }` so the expanded panel wraps cleanly onto its own full-width row.

## Responsive Breakpoints

- **`@media (max-width: 780px)`:** Hides `.col-opt` table columns on `/status`; stacks `.company-row` vertically with horizontal side counts.
- **`@media (max-width: 560px)`:** Tightens `.container` padding to `16px`, hides `.brand-suffix`, stacks `.search-bar-row` and `.dir-filter-bar` with full-width buttons/inputs, stacks `.job-row-head`, compacts `.data-table` typography/padding, and scales detail/profile `h1` down to `1.38rem`.
