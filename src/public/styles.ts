export const STYLES_CSS = `
/* Self-hosted variable UI font (Instrument Sans) + technical mono (IBM Plex Mono) */
@font-face {
  font-family: "Instrument Sans";
  font-style: normal;
  font-weight: 400 700;
  font-display: swap;
  src: url("/fonts/instrument-sans-latin-wght.woff2") format("woff2");
}

@font-face {
  font-family: "IBM Plex Mono";
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url("/fonts/ibm-plex-mono-latin-400.woff2") format("woff2");
}

@font-face {
  font-family: "IBM Plex Mono";
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url("/fonts/ibm-plex-mono-latin-500.woff2") format("woff2");
}

/* ============================================================================
   Theme tokens — swap colors or fonts here to re-theme the entire app.
   Light/dark switching is pure CSS via prefers-color-scheme.
   ============================================================================ */
:root {
  color-scheme: light dark;

  /* Typography */
  --font-sans: "Instrument Sans", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;

  /* Palette — Light (Archival Paper) */
  --bg: #fafaf7;
  --bg-subtle: #f2f1eb;
  --surface: #ffffff;
  --rule: #e2e0d7;
  --rule-strong: #c9c6b9;
  --ink: #191916;
  --ink-secondary: #43413b;
  --ink-muted: #69675e;
  --accent: #c2410c;
  --accent-hover: #9a3412;
  --accent-soft: #fff1eb;
  --oh-ink: #1b653c;
  --oh-bg: #e7f3ec;
  --warn-ink: #a42828;
  --warn-bg: #fceeee;
  --mark-bg: #f5e2a3;
  --mark-ink: #191916;

  /* Layout & Rhythm */
  --measure-feed: 860px;
  --measure-read: 700px;
  --measure-wide: 1020px;
  --header-h: 52px;
  --control-h: 34px;
  --radius: 4px;
}

@media (prefers-color-scheme: dark) {
  :root {
    /* Palette — Dark (Warm Graphite) */
    --bg: #161614;
    --bg-subtle: #1e1e1b;
    --surface: #1b1b18;
    --rule: #2b2b26;
    --rule-strong: #4e4d45;
    --ink: #ebe9e1;
    --ink-secondary: #c7c4b9;
    --ink-muted: #929085;
    --accent: #f07a47;
    --accent-hover: #f59a72;
    --accent-soft: #2e1e16;
    --oh-ink: #6bc992;
    --oh-bg: #162a1f;
    --warn-ink: #ee8b8b;
    --warn-bg: #321919;
    --mark-bg: #4b3d13;
    --mark-ink: #f7f4eb;
  }
}

/* ============================================================================
   Reset & Base
   ============================================================================ */
*, *::before, *::after { box-sizing: border-box; }

html {
  background: var(--bg);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 15px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

body {
  margin: 0;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--ink);
}

a {
  color: inherit;
  text-decoration: none;
}

a:hover { color: var(--accent); }

a:focus-visible,
button:focus-visible,
input:focus-visible,
select:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.mono {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.muted { color: var(--ink-muted); }
.num { font-family: var(--font-mono); font-variant-numeric: tabular-nums; text-align: right; }

/* ============================================================================
   Containers & Shell
   ============================================================================ */
.container {
  width: 100%;
  max-width: var(--measure-feed);
  margin: 0 auto;
  padding: 0 20px;
}

.container-read { max-width: var(--measure-read); }
.container-wide { max-width: var(--measure-wide); }

.site-header {
  position: sticky;
  top: 0;
  z-index: 20;
  background: var(--bg);
  background: color-mix(in srgb, var(--bg) 92%, transparent);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--rule);
}

.header-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: var(--header-h);
  gap: 16px;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 650;
  font-size: 0.98rem;
  letter-spacing: -0.025em;
  color: var(--ink);
  white-space: nowrap;
  flex-shrink: 0;
}

.brand:hover { color: var(--ink); }

.brand-mark {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}

.brand-suffix {
  font-family: var(--font-mono);
  font-size: 0.72rem;
  font-weight: 500;
  letter-spacing: 0.04em;
  color: var(--accent);
  margin-left: -3px;
}

.nav {
  display: flex;
  align-items: center;
  gap: 20px;
  height: 100%;
}

.nav a {
  display: inline-flex;
  align-items: center;
  height: 100%;
  padding: 0 2px;
  font-size: 0.88rem;
  font-weight: 500;
  color: var(--ink-muted);
  border-bottom: 2px solid transparent;
  white-space: nowrap;
  transition: color 120ms ease, border-color 120ms ease;
}

.nav a:hover { color: var(--ink); }
.nav a.active {
  color: var(--ink);
  font-weight: 600;
  border-bottom-color: var(--accent);
}

.main-content {
  flex: 1;
  padding-top: 24px;
  padding-bottom: 56px;
}

.site-footer {
  border-top: 1px solid var(--rule);
  color: var(--ink-muted);
  font-size: 0.78rem;
  padding: 16px 0;
}

.footer-inner {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
}

.footer-inner a {
  text-decoration: underline;
  text-decoration-color: var(--rule-strong);
  text-underline-offset: 2px;
}

.footer-inner a:hover {
  color: var(--accent);
  text-decoration-color: var(--accent);
}

/* ============================================================================
   Headings & Controls
   ============================================================================ */
.page-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 16px;
  margin-bottom: 14px;
}

.page-head h1 {
  margin: 0;
  font-size: 1.32rem;
  font-weight: 650;
  letter-spacing: -0.025em;
  line-height: 1.2;
}

.page-kicker {
  margin: 0;
  font-size: 0.84rem;
  color: var(--ink-muted);
}

.search-bar-row {
  display: flex;
  gap: 8px;
}

.search-input {
  flex: 1;
  min-width: 0;
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--rule-strong);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 0.94rem;
  transition: border-color 120ms ease;
}

.search-input::placeholder { color: var(--ink-muted); }
.search-input:focus {
  border-color: var(--accent);
  outline: none;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 22%, transparent);
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: var(--control-h);
  padding: 0 14px;
  border-radius: var(--radius);
  border: 1px solid transparent;
  font-family: var(--font-sans);
  font-size: 0.86rem;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

.btn-search {
  height: 40px;
  padding: 0 16px;
  background: var(--ink);
  color: var(--bg);
}

.btn-search:hover {
  background: var(--accent);
  color: #fff;
}

.btn-accent {
  background: var(--accent);
  color: #fff;
  height: 36px;
  padding: 0 15px;
}

.btn-accent:hover {
  background: var(--accent-hover);
  color: #fff;
}

.btn-subtle {
  background: var(--surface);
  color: var(--ink);
  border-color: var(--rule-strong);
}

.btn-subtle:hover {
  border-color: var(--ink);
  color: var(--ink);
}

/* ============================================================================
   Filter Strip & Collapsible Drawer (pure HTML <details>)
   ============================================================================ */
.toggle-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding: 12px 0 10px;
  border-bottom: 1px solid var(--rule);
}

.toggle-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 14px;
}

.toggle-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 0;
  font-size: 0.84rem;
  color: var(--ink-muted);
  border-bottom: 1.5px solid transparent;
  white-space: nowrap;
}

.toggle-link:hover { color: var(--ink); }

.toggle-link.is-active {
  color: var(--ink);
  font-weight: 600;
  border-bottom-color: var(--accent);
}

.toggle-link.is-oh.is-active {
  color: var(--oh-ink);
  border-bottom-color: var(--oh-ink);
}

.toggle-sep {
  color: var(--ink-muted);
  opacity: 0.55;
  user-select: none;
  font-size: 0.78rem;
}

.toggle-clear {
  font-size: 0.8rem;
  color: var(--ink-muted);
  text-decoration: underline;
  text-decoration-color: var(--rule-strong);
  text-underline-offset: 2px;
}

.toggle-clear:hover { color: var(--accent); text-decoration-color: var(--accent); }

.toggle-count {
  font-family: var(--font-mono);
  font-size: 0.76rem;
  color: var(--ink-muted);
  margin-left: 1px;
}

.dot-oh {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--oh-ink);
  flex-shrink: 0;
}

.strip-right {
  display: flex;
  align-items: center;
  gap: 12px;
  font-family: var(--font-mono);
  font-size: 0.76rem;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
  white-space: nowrap;
}

.strip-right strong { color: var(--ink); font-weight: 500; }

.view-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.view-switch a { color: var(--ink-muted); }
.view-switch a:hover { color: var(--ink); }
.view-switch a.is-active { color: var(--ink); font-weight: 500; text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--accent); }

.filters-drawer {
  border-bottom: 1px solid var(--rule);
}

.filters-drawer summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 0;
  font-size: 0.82rem;
  font-weight: 500;
  color: var(--ink-muted);
  cursor: pointer;
  list-style: none;
  user-select: none;
}

.filters-drawer summary::-webkit-details-marker { display: none; }
.filters-drawer summary:hover { color: var(--ink); }

.summary-left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.summary-chevron {
  display: inline-block;
  font-family: var(--font-mono);
  font-size: 0.75rem;
  transition: transform 120ms ease;
}

.filters-drawer[open] .summary-chevron { transform: rotate(90deg); }

.summary-active {
  font-family: var(--font-mono);
  font-size: 0.72rem;
  color: var(--accent);
}

.filters-body {
  background: var(--bg-subtle);
  padding: 14px;
  margin-bottom: 10px;
  border-radius: var(--radius);
}

.filter-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(168px, 1fr));
  gap: 10px 12px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  font-size: 0.74rem;
  font-weight: 500;
  color: var(--ink-muted);
  letter-spacing: 0.01em;
}

.field select {
  width: 100%;
  height: var(--control-h);
  padding: 0 8px;
  border: 1px solid var(--rule-strong);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 0.84rem;
  font-weight: 400;
  text-overflow: ellipsis;
}

.field-checkbox {
  flex-direction: row;
  align-items: center;
  gap: 8px;
  height: var(--control-h);
  align-self: end;
  font-size: 0.82rem;
  font-weight: 400;
  color: var(--ink-secondary);
  cursor: pointer;
}

.field-checkbox input[type="checkbox"] {
  accent-color: var(--accent);
  width: 14px;
  height: 14px;
  margin: 0;
}

.ohio-metro-row {
  margin-top: 10px;
  max-width: 280px;
}

.filter-actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--rule);
}

/* ============================================================================
   Miniflux-Style Job Feed Rows
   ============================================================================ */
.job-feed {
  list-style: none;
  margin: 0;
  padding: 0;
}

.job-row {
  position: relative;
  padding: 12px 10px 12px 12px;
  border-bottom: 1px solid var(--rule);
  border-left: 2px solid transparent;
  transition: background-color 110ms ease, border-left-color 110ms ease;
}

.job-row:hover,
.job-row:focus-within {
  background: var(--bg-subtle);
  border-left-color: var(--accent);
}

.job-row.is-archived { opacity: 0.65; }

.job-row-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 14px;
}

.job-row-title-wrap {
  display: flex;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
  flex: 1;
}

.job-row-title {
  font-size: 0.96rem;
  font-weight: 600;
  letter-spacing: -0.012em;
  line-height: 1.35;
  color: var(--ink);
  word-break: break-word;
}

.job-row-title:hover { color: var(--accent); }

.oh-tag {
  display: inline-block;
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: 0.65rem;
  font-weight: 500;
  letter-spacing: 0.04em;
  line-height: 1;
  padding: 2px 4px;
  border-radius: 2px;
  background: var(--oh-bg);
  color: var(--oh-ink);
  vertical-align: middle;
}

.warn-tag {
  display: inline-block;
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: 0.65rem;
  font-weight: 500;
  letter-spacing: 0.03em;
  line-height: 1;
  padding: 2px 4px;
  border-radius: 2px;
  background: var(--warn-bg);
  color: var(--warn-ink);
}

.job-row-right {
  display: inline-flex;
  align-items: baseline;
  gap: 10px;
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: 0.76rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.job-pay {
  color: var(--ink-secondary);
  font-weight: 500;
}

.job-age { color: var(--ink-muted); }

.job-ext {
  color: var(--ink-muted);
  font-size: 0.82rem;
  padding: 0 2px;
}

.job-ext:hover { color: var(--accent); }

.job-row-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 6px;
  margin-top: 3px;
  font-size: 0.82rem;
  color: var(--ink-muted);
  line-height: 1.4;
}

.job-company-link {
  color: var(--ink-secondary);
  font-weight: 500;
}

.job-company-link:hover { color: var(--accent); }

.meta-sep { color: var(--ink-muted); opacity: 0.55; }

.meta-code {
  font-family: var(--font-mono);
  font-size: 0.72rem;
  color: var(--ink-secondary);
}

.meta-code-accent {
  font-family: var(--font-mono);
  font-size: 0.72rem;
  color: var(--accent);
}

.job-row-snippet {
  margin: 6px 0 0;
  font-size: 0.84rem;
  line-height: 1.5;
  color: var(--ink-secondary);
  max-width: 74ch;
}

.job-row-snippet mark {
  background: var(--mark-bg);
  color: var(--mark-ink);
  padding: 0 2px;
  border-radius: 2px;
}

.job-row-skills {
  margin-top: 4px;
  font-family: var(--font-mono);
  font-size: 0.72rem;
  color: var(--ink-muted);
}

.empty-state {
  padding: 44px 16px;
  text-align: center;
  border-bottom: 1px solid var(--rule);
}

.empty-state h2 {
  margin: 0 0 6px;
  font-size: 1.02rem;
  font-weight: 600;
}

.empty-state p {
  margin: 0;
  font-size: 0.88rem;
  color: var(--ink-muted);
}

.empty-state a {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.pagination {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 18px 0 0;
  font-family: var(--font-mono);
  font-size: 0.8rem;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

.pagination a {
  color: var(--ink);
  padding: 4px 0;
  border-bottom: 1px solid transparent;
}

.pagination a:hover {
  color: var(--accent);
  border-bottom-color: var(--accent);
}

/* ============================================================================
   Job Detail Reading View (/jobs/:id)
   ============================================================================ */
.breadcrumb {
  margin: 0 0 18px;
  font-size: 0.82rem;
  color: var(--ink-muted);
  display: flex;
  align-items: center;
  gap: 8px;
}

.breadcrumb a:hover { color: var(--accent); }

.notice-bar {
  padding: 10px 12px;
  margin-bottom: 18px;
  background: var(--warn-bg);
  color: var(--warn-ink);
  border-left: 2px solid var(--warn-ink);
  font-size: 0.85rem;
}

.article-head {
  padding-bottom: 18px;
}

.article-head h1 {
  margin: 0 0 8px;
  font-size: 1.62rem;
  font-weight: 650;
  letter-spacing: -0.025em;
  line-height: 1.22;
}

.article-sub {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 8px;
  margin: 0 0 16px;
  font-size: 0.9rem;
  color: var(--ink-muted);
}

.article-sub .job-company-link { font-size: 0.92rem; }

.article-cta-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.manifest-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 14px 20px;
  margin: 0 0 24px;
  padding: 16px 0;
  border-top: 1px solid var(--rule);
  border-bottom: 1px solid var(--rule);
}

.manifest-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.manifest-item dt {
  font-family: var(--font-mono);
  font-size: 0.68rem;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--ink-muted);
}

.manifest-item dd {
  margin: 0;
  font-size: 0.88rem;
  color: var(--ink);
  line-height: 1.4;
}

.manifest-wide { grid-column: 1 / -1; }

.inline-links {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}

.inline-links a {
  color: var(--ink-secondary);
  text-decoration: underline;
  text-decoration-color: var(--rule-strong);
  text-underline-offset: 3px;
}

.inline-links a:hover {
  color: var(--accent);
  text-decoration-color: var(--accent);
}

.inline-links-mono { font-size: 0.82rem; }

.article-section {
  margin-top: 26px;
}

.article-section h2 {
  margin: 0 0 10px;
  font-family: var(--font-mono);
  font-size: 0.72rem;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: var(--ink-muted);
}

.prose-text {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: var(--font-sans);
  font-size: 0.94rem;
  line-height: 1.65;
  color: var(--ink-secondary);
  max-width: 68ch;
}

.article-foot {
  margin-top: 28px;
  padding-top: 14px;
  border-top: 1px solid var(--rule);
  font-size: 0.82rem;
  color: var(--ink-muted);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px 16px;
}

.article-foot a {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 2px;
}

/* ============================================================================
   Companies Directory & Profile
   ============================================================================ */
.dir-filter-bar {
  display: flex;
  gap: 8px;
  margin-bottom: 18px;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--rule);
}

.dir-filter-bar select {
  height: 40px;
  padding: 0 10px;
  border: 1px solid var(--rule-strong);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 0.86rem;
  line-height: normal;
}

.dir-filter-bar .btn-search {
  height: 40px;
  flex-shrink: 0;
}

.company-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.company-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  padding: 14px 8px 14px 12px;
  border-bottom: 1px solid var(--rule);
  border-left: 2px solid transparent;
  transition: background-color 110ms ease, border-left-color 110ms ease;
}

.company-row:hover,
.company-row:focus-within {
  background: var(--bg-subtle);
  border-left-color: var(--accent);
}

.company-row-main {
  min-width: 0;
  flex: 1;
}

.company-row-title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
}

.company-row-title a {
  font-size: 1rem;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--ink);
}

.company-row-title a:hover { color: var(--accent); }

.company-sites {
  font-size: 0.8rem;
  color: var(--ink-muted);
}

.company-desc {
  margin: 4px 0 0;
  font-size: 0.84rem;
  color: var(--ink-secondary);
  max-width: 64ch;
  line-height: 1.45;
}

.company-row-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: 0.76rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.company-counts {
  display: flex;
  gap: 10px;
  color: var(--ink-muted);
}

.company-counts strong {
  color: var(--ink);
  font-weight: 500;
}

.company-counts .oh-count strong { color: var(--oh-ink); }

.company-careers-link {
  font-size: 0.74rem;
  color: var(--ink-muted);
}

.company-careers-link:hover { color: var(--accent); }

.profile-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 14px 20px;
  padding-bottom: 18px;
}

.profile-head h1 {
  margin: 0 0 4px;
  font-size: 1.62rem;
  font-weight: 650;
  letter-spacing: -0.025em;
  line-height: 1.2;
}

.profile-desc {
  margin: 0 0 18px;
  font-size: 0.94rem;
  color: var(--ink-secondary);
  max-width: 66ch;
}

.profile-tabs {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
  border-top: 1px solid var(--rule);
  border-bottom: 1px solid var(--rule);
  padding: 0;
}

.tab-group {
  display: flex;
  gap: 18px;
}

.tab-link {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 10px 0;
  font-size: 0.86rem;
  color: var(--ink-muted);
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  white-space: nowrap;
}

.tab-link:hover { color: var(--ink); }

.tab-link.is-active {
  color: var(--ink);
  font-weight: 600;
  border-bottom-color: var(--accent);
}

.tab-link .mono { font-size: 0.75rem; color: var(--ink-muted); }

.tab-more {
  font-size: 0.8rem;
  color: var(--ink-muted);
  padding: 8px 0;
}

.tab-more:hover { color: var(--accent); }

/* ============================================================================
   Scrape Status Tables (/status)
   ============================================================================ */
.status-section { margin-top: 28px; }

.status-section h2 {
  margin: 0 0 10px;
  font-family: var(--font-mono);
  font-size: 0.74rem;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: var(--ink-muted);
}

.table-wrap {
  overflow-x: auto;
  border-top: 1px solid var(--rule-strong);
  border-bottom: 1px solid var(--rule);
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.84rem;
}

.data-table th,
.data-table td {
  padding: 9px 10px;
  border-bottom: 1px solid var(--rule);
  text-align: left;
  white-space: nowrap;
}

.data-table th:first-child,
.data-table td:first-child { padding-left: 0; }

.data-table th:last-child,
.data-table td:last-child { padding-right: 0; }

.data-table th {
  font-family: var(--font-mono);
  font-size: 0.68rem;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--ink-muted);
}

.data-table th.num { text-align: right; }

.data-table tbody tr:last-child td { border-bottom: none; }
.data-table tbody tr:hover { background: var(--bg-subtle); }

.data-table td a {
  font-weight: 500;
  color: var(--ink);
}

.data-table td a:hover { color: var(--accent); }

.data-table code {
  font-family: var(--font-mono);
  font-size: 0.76rem;
  color: var(--ink-muted);
}

.status-indicator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: var(--font-mono);
  font-size: 0.76rem;
}

.status-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--ink-muted);
  flex-shrink: 0;
}

.status-ok .status-dot { background: var(--oh-ink); }
.status-ok { color: var(--oh-ink); }
.status-fail .status-dot { background: var(--warn-ink); }
.status-fail { color: var(--warn-ink); }
.status-skip .status-dot { background: var(--accent); }
.status-skip { color: var(--accent); }
.status-idle { color: var(--ink-muted); }

.status-error-line {
  font-family: var(--font-mono);
  font-size: 0.7rem;
  color: var(--ink-muted);
  max-width: 340px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: 2px;
}

/* ============================================================================
   Responsive Breakpoints
   ============================================================================ */
@media (max-width: 780px) {
  .col-opt { display: none; }
  .company-row {
    flex-direction: column;
    gap: 8px;
  }
  .company-row-side {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    width: 100%;
  }
}

@media (max-width: 560px) {
  .container { padding: 0 16px; }
  .main-content { padding-top: 18px; }
  .header-inner { gap: 10px; }
  .nav { gap: 14px; }
  .nav a { font-size: 0.84rem; }
  .brand { font-size: 0.92rem; }
  .brand-suffix { display: none; }

  .search-bar-row { flex-direction: column; }
  .search-input { flex: none; width: 100%; height: 40px; }
  .btn-search { width: 100%; }

  .job-row { padding: 11px 6px 11px 10px; }
  .job-row-head {
    flex-direction: column;
    gap: 3px;
  }
  .job-row-right {
    font-size: 0.74rem;
  }

  .dir-filter-bar { flex-direction: column; }
  .dir-filter-bar select,
  .dir-filter-bar .btn { width: 100%; }

  .data-table { font-size: 0.76rem; }
  .data-table th,
  .data-table td { padding: 8px 5px; }
  .data-table td:first-child {
    white-space: normal;
    min-width: 110px;
    max-width: 148px;
    line-height: 1.3;
  }
  .status-indicator { font-size: 0.72rem; gap: 4px; }

  .article-head h1 { font-size: 1.38rem; }
  .profile-head h1 { font-size: 1.38rem; }
  .tab-group { gap: 14px; }
}
`;

/** Deterministic short hash for CSS cache-busting query string. */
export const STYLES_VERSION = (() => {
  let hash = 2166136261;
  for (let i = 0; i < STYLES_CSS.length; i++) {
    hash ^= STYLES_CSS.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
})();
