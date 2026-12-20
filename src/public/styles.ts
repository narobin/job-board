export const STYLES_CSS = `
:root {
  --bg: #f6f8fb;
  --surface: #ffffff;
  --surface-muted: #f0f4f9;
  --border: #dce3ee;
  --text: #0f172a;
  --muted: #52627a;
  --accent: #0b5fff;
  --accent-hover: #0849c7;
  --oh-bg: #e6f4ea;
  --oh-fg: #137333;
  --warn-bg: #fce8e6;
  --warn-fg: #a50e0e;
  --pay-bg: #eef7ff;
  --pay-fg: #0b5394;
  --clr-bg: #fef7e0;
  --clr-fg: #8c5a00;
  --radius: 10px;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0b1120;
    --surface: #121a2b;
    --surface-muted: #182338;
    --border: #25324a;
    --text: #e6ecf5;
    --muted: #94a3b8;
    --accent: #4c8dff;
    --accent-hover: #74a7ff;
    --oh-bg: #123322;
    --oh-fg: #6ee7a0;
    --warn-bg: #3b1919;
    --warn-fg: #fca5a5;
    --pay-bg: #132842;
    --pay-fg: #93c5fd;
    --clr-bg: #3a2d0d;
    --clr-fg: #fcd34d;
  }
}

* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.5;
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }

.container {
  max-width: 1120px;
  margin: 0 auto;
  padding: 0 20px;
}

.site-header {
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  position: sticky;
  top: 0;
  z-index: 20;
}
.header-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 58px;
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
  font-size: 1.05rem;
  color: var(--text);
}
.brand:hover { text-decoration: none; }
.brand-mark { color: var(--accent); }

.nav { display: flex; gap: 6px; }
.nav a {
  padding: 7px 12px;
  border-radius: 8px;
  color: var(--muted);
  font-weight: 500;
  font-size: 0.92rem;
}
.nav a.active, .nav a:hover {
  background: var(--surface-muted);
  color: var(--text);
  text-decoration: none;
}

.main-content { padding: 26px 20px 48px; }
.hero h1 { margin: 0 0 4px; font-size: 1.75rem; letter-spacing: -0.02em; }
.subtitle { margin: 0 0 18px; color: var(--muted); font-size: 0.96rem; }

.search-form {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 18px;
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.04);
}
.search-bar-row { display: flex; gap: 10px; }
.search-input {
  flex: 1;
  padding: 11px 14px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  color: var(--text);
  font-size: 0.98rem;
}
.search-input:focus { outline: 2px solid var(--accent); border-color: transparent; }

.quick-pills { display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0; }
.pill {
  display: inline-flex;
  align-items: center;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface-muted);
  color: var(--text);
  font-size: 0.84rem;
  font-weight: 500;
}
.pill:hover { text-decoration: none; border-color: var(--accent); }
.pill-active { background: var(--accent); border-color: var(--accent); color: #fff; }
.pill-clear { background: transparent; color: var(--muted); }

.filter-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  gap: 12px;
  margin-top: 10px;
}
.ohio-metro-row { margin-top: 10px; max-width: 320px; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 0.82rem; color: var(--muted); }
.field select, .dir-filter-bar select {
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  color: var(--text);
  font-size: 0.9rem;
}
.field-checkbox { flex-direction: row; align-items: center; gap: 8px; align-self: end; padding-bottom: 6px; color: var(--text); }

.more-filters { margin-top: 12px; border-top: 1px solid var(--border); padding-top: 10px; }
.more-filters summary { cursor: pointer; font-size: 0.86rem; color: var(--muted); font-weight: 500; }
.filter-actions { display: flex; justify-content: flex-end; margin-top: 12px; }

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 9px 15px;
  border-radius: 8px;
  font-weight: 600;
  font-size: 0.9rem;
  border: 1px solid transparent;
  cursor: pointer;
  white-space: nowrap;
}
.btn:hover { text-decoration: none; }
.btn-primary { background: var(--accent); color: #fff; }
.btn-primary:hover { background: var(--accent-hover); }
.btn-secondary { background: var(--surface-muted); color: var(--text); border-color: var(--border); }
.btn-outline { background: transparent; color: var(--accent); border-color: var(--border); font-size: 0.84rem; padding: 7px 12px; }
.btn-outline:hover { border-color: var(--accent); }

.results-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin: 22px 0 12px;
  font-size: 0.92rem;
}
.muted { color: var(--muted); }

.job-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 12px; }
.job-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 16px 18px;
}
.job-archived { opacity: 0.72; }
.job-card-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.job-title { font-size: 1.08rem; font-weight: 700; color: var(--text); }
.job-meta-line { display: flex; flex-wrap: wrap; gap: 6px; font-size: 0.88rem; color: var(--muted); margin-top: 2px; }
.job-company { color: var(--accent); font-weight: 600; }

.badge-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 6px;
  font-size: 0.78rem;
  font-weight: 600;
  background: var(--surface-muted);
  color: var(--text);
}
.badge-oh { background: var(--oh-bg); color: var(--oh-fg); }
.badge-warn { background: var(--warn-bg); color: var(--warn-fg); }
.badge-pay { background: var(--pay-bg); color: var(--pay-fg); }
.badge-clearance { background: var(--clr-bg); color: var(--clr-fg); }
.badge-term { border: 1px solid var(--border); background: transparent; }

.job-snippet { margin: 10px 0 0; font-size: 0.9rem; color: var(--muted); }
.job-snippet mark { background: #fde68a; color: #111827; padding: 0 2px; border-radius: 3px; }
.job-tags-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; font-size: 0.8rem; }
.tag-label { color: var(--muted); margin-right: 4px; }
.skill-chip {
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  font-size: 0.76rem;
  color: var(--muted);
}

.empty-state {
  background: var(--surface);
  border: 1px dashed var(--border);
  border-radius: var(--radius);
  padding: 36px;
  text-align: center;
}

.pagination {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 22px;
}

.breadcrumb { font-size: 0.88rem; color: var(--muted); margin: 0 0 12px; }
.alert-banner {
  background: var(--warn-bg);
  color: var(--warn-fg);
  padding: 12px 14px;
  border-radius: 8px;
  margin-bottom: 14px;
  font-size: 0.9rem;
}
.detail-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 24px;
}
.detail-header { display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 16px; }
.detail-header h1 { margin: 0 0 4px; font-size: 1.5rem; }
.metadata-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 12px;
  background: var(--surface-muted);
  border-radius: 8px;
  padding: 14px;
  margin: 16px 0;
}
.meta-item { display: flex; flex-direction: column; font-size: 0.9rem; }
.meta-label { font-size: 0.76rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
.detail-section { margin-top: 24px; }
.detail-section h2 { font-size: 1.1rem; margin: 0 0 10px; }
.section-head-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
.description-text {
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 0.92rem;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px;
  line-height: 1.55;
}

.dir-filter-bar { display: flex; gap: 10px; flex-wrap: wrap; }
.company-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
  gap: 14px;
  margin-top: 20px;
}
.company-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.company-disabled { opacity: 0.7; }
.company-card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
.company-card-head h2 { margin: 0; font-size: 1.1rem; }
.company-desc { margin: 0; font-size: 0.88rem; color: var(--muted); }
.company-stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  background: var(--surface-muted);
  border-radius: 8px;
  padding: 10px;
  text-align: center;
}
.company-stats div { display: flex; flex-direction: column; }
.company-stats strong { font-size: 1.15rem; }
.company-stats span { font-size: 0.75rem; color: var(--muted); }
.company-card-foot { display: flex; gap: 8px; margin-top: auto; }
.company-scrape-meta { font-size: 0.78rem; }

.table-wrap { overflow-x: auto; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); }
.data-table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
.data-table th, .data-table td { padding: 10px 12px; border-bottom: 1px solid var(--border); text-align: left; }
.data-table th { background: var(--surface-muted); font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
.data-table tr:last-child td { border-bottom: none; }

.site-footer {
  border-top: 1px solid var(--border);
  background: var(--surface);
  color: var(--muted);
  font-size: 0.84rem;
  padding: 18px 0;
}
.footer-inner { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }

@media (max-width: 640px) {
  .search-bar-row { flex-direction: column; }
  .job-card-top { flex-direction: column; }
}
`;
