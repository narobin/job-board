import type { FC } from "hono/jsx";
import type { SiteMeta } from "../../shared/config.ts";
import type { CompanyDirectoryRow, CompanyLocationRow } from "../../shared/types/company.ts";
import type { JobListItem } from "../../shared/types/domain.ts";
import { buildFeedTitle } from "../../shared/feeds.ts";
import { JobRow } from "../components/job-row.tsx";
import { RssIcon } from "../components/rss-icon.tsx";
import { Layout } from "../layout.tsx";
import { buildCompaniesSocialMeta, buildCompanyProfileSocialMeta } from "../social-meta.ts";

interface CompaniesPageProps {
  site: SiteMeta;
  url: URL;
  companies: CompanyDirectoryRow[];
  allSectors: string[];
  q?: string | undefined;
  sector?: string | undefined;
}

export const CompaniesDirectoryPage: FC<CompaniesPageProps> = ({
  site,
  url,
  companies,
  allSectors,
  q,
  sector,
}) => {
  return (
    <Layout
      site={site}
      title="Companies"
      activeNav="companies"
      width="feed"
      meta={buildCompaniesSocialMeta(url, site, companies.length, q, sector)}
    >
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
          {allSectors.map((s) => (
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
          {companies.map((c) => (
            <li class="company-row">
              <div class="company-row-main">
                <div class="company-row-title">
                  <a href={`/companies/${c.slug}`}>{c.name}</a>
                  <span class="company-sites">{c.locations.join(" · ")}</span>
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
                <div class="company-row-links">
                  <a
                    href={`/companies/${c.slug}/feed.xml`}
                    class="company-feed-link"
                    title={`Atom feed for ${c.name}`}
                    aria-label={`Feed for ${c.name}`}
                  >
                    <RssIcon size={11} />
                    <span>feed</span>
                  </a>
                  <span class="meta-sep" aria-hidden="true">
                    ·
                  </span>
                  <a
                    href={c.careers_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="company-careers-link"
                  >
                    careers ↗
                  </a>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
};

interface CompanyProfileProps {
  site: SiteMeta;
  url: URL;
  defaultUiRoleFilter: readonly string[];
  company: CompanyDirectoryRow;
  jobs: JobListItem[];
  locations: CompanyLocationRow[];
  tab: "intern" | "ohio" | "all";
}

export const CompanyProfilePage: FC<CompanyProfileProps> = ({
  site,
  url,
  defaultUiRoleFilter,
  company,
  jobs,
  locations,
  tab,
}) => {
  const displayLocs =
    company.locations.length > 0
      ? company.locations
      : locations.filter((l) => l.state === "OH").map((l) => l.display_name);

  const companyFeedHref =
    tab === "all"
      ? `/companies/${company.slug}/feed.xml`
      : `/companies/${company.slug}/feed.xml?tab=${tab}`;
  const companyFeedTitle = buildFeedTitle({}, site.appName, { companyName: company.name, tab });
  const feedTabLabel = tab === "intern" ? "interns" : tab === "ohio" ? "OH" : "all";

  return (
    <Layout
      site={site}
      title={company.name}
      activeNav="companies"
      width="feed"
      meta={buildCompanyProfileSocialMeta(url, site, company, tab)}
      alternateFeeds={[
        { title: companyFeedTitle, href: companyFeedHref, type: "application/atom+xml" },
      ]}
    >
      <nav class="breadcrumb" aria-label="Breadcrumb">
        <a href="/companies">← Companies</a>
      </nav>

      <header class="profile-head">
        <div>
          <h1>{company.name}</h1>
          <div class="company-sites">
            {displayLocs.join(" · ")}
            {locations.length > displayLocs.length && (
              <span class="muted"> · {locations.length} known offices total</span>
            )}
          </div>
        </div>
        <div class="profile-head-actions">
          <a
            href={companyFeedHref}
            class="btn btn-subtle feed-btn"
            title={`Subscribe: ${companyFeedTitle}`}
            aria-label={`Feed for ${companyFeedTitle}`}
          >
            <RssIcon />
            <span>RSS feed</span>
            <span class="feed-btn-scope">{feedTabLabel}</span>
          </a>
          <a
            href={company.careers_url}
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-accent"
          >
            Official careers ↗
          </a>
        </div>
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
          href={`/?company=${company.slug}${tab === "intern" ? `&role=${defaultUiRoleFilter.join(",")}` : ""}${tab === "ohio" ? "&state=OH" : ""}`}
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
            <JobRow job={job} hideCompany />
          ))}
        </ul>
      )}
    </Layout>
  );
};
