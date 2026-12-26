import type { FC } from "hono/jsx";
import { APP_CONFIG } from "../config/app.config.ts";
import type { CompanyDirectoryRow } from "../db/companies.ts";
import type { JobListItem } from "../db/jobs.ts";
import { parseJsonStringArray } from "../utils/json.ts";
import { JobRow } from "./components/job-row.tsx";
import { Layout } from "./layout.tsx";

interface CompaniesPageProps {
  companies: CompanyDirectoryRow[];
  q?: string | undefined;
  sector?: string | undefined;
}

export const CompaniesDirectoryPage: FC<CompaniesPageProps> = ({ companies, q, sector }) => {
  const allSectors = new Set<string>();
  for (const c of companies) {
    for (const s of parseJsonStringArray(c.sectors_json)) {
      allSectors.add(s);
    }
  }

  return (
    <Layout title="Companies" activeNav="companies" width="feed">
      <div class="page-head">
        <h1>Companies</h1>
        <p class="page-kicker">
          {companies.length} curated Ohio aerospace &amp; adjacent employers
        </p>
      </div>

      <form method="get" action="/companies" class="dir-filter-bar">
        <input
          type="search"
          name="q"
          value={q ?? ""}
          placeholder="Filter by company or Ohio city…"
          class="search-input"
          aria-label="Filter companies"
        />
        <select name="sector" aria-label="Sector filter">
          <option value="">All sectors</option>
          {[...allSectors].toSorted().map((s) => (
            <option value={s} selected={sector === s}>
              {s}
            </option>
          ))}
        </select>
        <button type="submit" class="btn btn-search">
          Filter
        </button>
      </form>

      {companies.length === 0 ? (
        <div class="empty-state">
          <h2>No matching companies</h2>
          <p>
            Try clearing your filter or browsing <a href="/companies">all companies</a>.
          </p>
        </div>
      ) : (
        <ul class="company-list">
          {companies.map((c) => {
            const ohLocs = parseJsonStringArray(c.ohio_locations_json);
            return (
              <li class="company-row">
                <div class="company-row-main">
                  <div class="company-row-title">
                    <a href={`/companies/${c.slug}`}>{c.name}</a>
                    <span class="company-sites">{ohLocs.join(" · ")}</span>
                  </div>
                  {c.description && <p class="company-desc">{c.description}</p>}
                </div>
                <div class="company-row-side">
                  <div class="company-counts">
                    <span>
                      <strong>{c.intern_count}</strong> intern
                    </span>
                    <span class={c.ohio_count > 0 ? "oh-count" : ""}>
                      <strong>{c.ohio_count}</strong> OH
                    </span>
                    <span>
                      <strong>{c.active_count}</strong> US
                    </span>
                  </div>
                  <a
                    href={c.careers_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="company-careers-link"
                  >
                    careers ↗
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Layout>
  );
};

interface CompanyProfileProps {
  company: CompanyDirectoryRow;
  jobs: JobListItem[];
  tab: "intern" | "ohio" | "all";
}

export const CompanyProfilePage: FC<CompanyProfileProps> = ({ company, jobs, tab }) => {
  const ohLocs = parseJsonStringArray(company.ohio_locations_json);

  return (
    <Layout title={company.name} activeNav="companies" width="feed">
      <nav class="breadcrumb" aria-label="Breadcrumb">
        <a href="/companies">← Companies</a>
      </nav>

      <header class="profile-head">
        <div>
          <h1>{company.name}</h1>
          <div class="company-sites">{ohLocs.join(" · ")}</div>
        </div>
        <a
          href={company.careers_url}
          target="_blank"
          rel="noopener noreferrer"
          class="btn btn-accent"
        >
          Official careers ↗
        </a>
      </header>

      {company.description && <p class="profile-desc">{company.description}</p>}

      <div class="profile-tabs">
        <div class="tab-group" role="tablist" aria-label="Filter postings">
          <a
            href={`/companies/${company.slug}?tab=intern`}
            class={`tab-link ${tab === "intern" ? "is-active" : ""}`}
            role="tab"
            aria-selected={tab === "intern"}
          >
            Internships <span class="mono">{company.intern_count}</span>
          </a>
          <a
            href={`/companies/${company.slug}?tab=ohio`}
            class={`tab-link ${tab === "ohio" ? "is-active" : ""}`}
            role="tab"
            aria-selected={tab === "ohio"}
          >
            Ohio <span class="mono">{company.ohio_count}</span>
          </a>
          <a
            href={`/companies/${company.slug}?tab=all`}
            class={`tab-link ${tab === "all" ? "is-active" : ""}`}
            role="tab"
            aria-selected={tab === "all"}
          >
            All US <span class="mono">{company.active_count}</span>
          </a>
        </div>

        <a
          href={`/?company=${company.slug}&role=${tab === "intern" ? APP_CONFIG.ingest.defaultUiRoleFilter.join(",") : "all"}${tab === "ohio" ? "&state=OH" : ""}`}
          class="tab-more"
        >
          Open in search →
        </a>
      </div>

      {jobs.length === 0 ? (
        <div class="empty-state">
          <h2>No postings in this view</h2>
          <p>
            Try switching to <a href={`/companies/${company.slug}?tab=all`}>all US roles</a> or
            check{" "}
            <a href={company.careers_url} target="_blank" rel="noopener noreferrer">
              the employer&apos;s careers page ↗
            </a>
            .
          </p>
        </div>
      ) : (
        <ul class="job-feed">
          {jobs.map((job) => (
            <JobRow job={job} hideCompany focusState={tab === "ohio" ? "OH" : undefined} />
          ))}
        </ul>
      )}
    </Layout>
  );
};
