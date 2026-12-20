import type { FC } from "hono/jsx";
import type { CompanyDirectoryRow } from "../db/companies.ts";
import type { JobListItem } from "../db/jobs.ts";
import { formatPay, formatRelativeDate, ROLE_LABELS } from "../utils/format.ts";
import { Layout } from "./layout.tsx";

interface CompaniesPageProps {
  companies: CompanyDirectoryRow[];
  q?: string;
  sector?: string;
}

export const CompaniesDirectoryPage: FC<CompaniesPageProps> = ({
  companies,
  q,
  sector,
}) => {
  const allSectors = new Set<string>();
  for (const c of companies) {
    try {
      for (const s of JSON.parse(c.sectors_json || "[]") as string[]) {
        allSectors.add(s);
      }
    } catch {
      // ignore
    }
  }

  return (
    <Layout title="Company Directory" activeNav="companies">
      <section class="hero">
        <h1>Ohio Aerospace Company Directory</h1>
        <p class="subtitle">
          Curated employers with at least one Ohio facility, public job boards, and
          aerospace-applicable roles.
        </p>
        <form method="get" action="/companies" class="dir-filter-bar">
          <input
            type="search"
            name="q"
            value={q ?? ""}
            placeholder="Filter by company name or Ohio city..."
            class="search-input"
          />
          <select name="sector">
            <option value="">All sectors</option>
            {[...allSectors].sort().map((s) => (
              <option value={s} selected={sector === s}>
                {s}
              </option>
            ))}
          </select>
          <button type="submit" class="btn btn-primary">
            Filter
          </button>
        </form>
      </section>

      <div class="company-grid">
        {companies.map((c) => {
          const ohLocs: string[] = JSON.parse(c.ohio_locations_json || "[]");
          const sectors: string[] = JSON.parse(c.sectors_json || "[]");
          return (
            <article class={`company-card ${c.enabled === 0 ? "company-disabled" : ""}`}>
              <div class="company-card-head">
                <div>
                  <h2>
                    <a href={`/companies/${c.slug}`}>{c.name}</a>
                  </h2>
                  <div class="muted">{ohLocs.join(" · ")}</div>
                </div>
                <span class="badge">{c.adapter_type}</span>
              </div>

              {c.description && <p class="company-desc">{c.description}</p>}

              <div class="badge-row">
                {sectors.map((s) => (
                  <span class="skill-chip">{s}</span>
                ))}
                {c.enabled === 0 && <span class="badge badge-warn">Paused</span>}
              </div>

              <div class="company-stats">
                <div>
                  <strong>{c.intern_count}</strong>
                  <span>Intern/Co-op</span>
                </div>
                <div>
                  <strong>{c.ohio_count}</strong>
                  <span>Ohio Active</span>
                </div>
                <div>
                  <strong>{c.active_count}</strong>
                  <span>US Active</span>
                </div>
              </div>

              <div class="company-card-foot">
                <a href={`/?company=${c.slug}&role=all`} class="btn btn-secondary">
                  Browse postings
                </a>
                <a
                  href={c.careers_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="btn btn-outline"
                >
                  Careers ↗
                </a>
              </div>
              <div class="muted company-scrape-meta">
                {c.last_scraped_at
                  ? `Last scrape: ${formatRelativeDate(c.last_scraped_at)} (${c.last_status ?? "unknown"})`
                  : "Not scraped yet"}
              </div>
            </article>
          );
        })}
      </div>
    </Layout>
  );
};

interface CompanyProfileProps {
  company: CompanyDirectoryRow;
  jobs: JobListItem[];
}

export const CompanyProfilePage: FC<CompanyProfileProps> = ({ company, jobs }) => {
  const ohLocs: string[] = JSON.parse(company.ohio_locations_json || "[]");
  const sectors: string[] = JSON.parse(company.sectors_json || "[]");

  return (
    <Layout title={company.name} activeNav="companies">
      <p class="breadcrumb">
        <a href="/companies">← All companies</a>
      </p>

      <article class="detail-card">
        <header class="detail-header">
          <div>
            <h1>{company.name}</h1>
            <p class="subtitle">Ohio sites: {ohLocs.join(" · ")}</p>
          </div>
          <div class="detail-cta">
            <a
              href={company.careers_url}
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-primary"
            >
              Official Careers Site ↗
            </a>
          </div>
        </header>

        {company.description && <p>{company.description}</p>}

        <div class="badge-row">
          <span class="badge">Source: {company.adapter_type}</span>
          {sectors.map((s) => (
            <span class="skill-chip">{s}</span>
          ))}
          {company.enabled === 0 && <span class="badge badge-warn">Scraping paused</span>}
        </div>

        <section class="metadata-grid">
          <div class="meta-item">
            <span class="meta-label">Internships / Co-ops</span>
            <span>{company.intern_count}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Ohio Active Postings</span>
            <span>{company.ohio_count}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">US Active Postings</span>
            <span>{company.active_count}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Last Scrape</span>
            <span>
              {company.last_scraped_at
                ? `${formatRelativeDate(company.last_scraped_at)} (${company.last_status})`
                : "Never"}
            </span>
          </div>
        </section>

        <section class="detail-section">
          <div class="section-head-row">
            <h2>Active Postings</h2>
            <a href={`/?company=${company.slug}&role=all`}>View all in search →</a>
          </div>
          {jobs.length === 0 ? (
            <p class="muted">No active postings stored for this company yet.</p>
          ) : (
            <ul class="job-list">
              {jobs.map((job) => {
                const payStr = formatPay(
                  job.pay_min,
                  job.pay_max,
                  job.pay_currency,
                  job.pay_period
                );
                return (
                  <li class="job-card">
                    <div class="job-card-top">
                      <div>
                        <a href={`/jobs/${job.id}`} class="job-title">
                          {job.title}
                        </a>
                        <div class="job-meta-line">
                          <span>{job.locations_text || "Unspecified"}</span>
                          <span>·</span>
                          <span>{ROLE_LABELS[job.role_type] ?? job.role_type}</span>
                          {payStr && (
                            <>
                              <span>·</span>
                              <span>{payStr}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <a
                        href={job.apply_url ?? job.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="btn btn-outline"
                      >
                        Original ↗
                      </a>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </article>
    </Layout>
  );
};
