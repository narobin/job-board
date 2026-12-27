import type { FC } from "hono/jsx";
import type { SiteMeta } from "../../shared/config.ts";
import type { JobListItem, SearchFacets } from "../../shared/types/domain.ts";
import type { SearchFilters } from "../../shared/types/domain.ts";
import {
  buildFeedQueryString,
  buildFeedTitle,
  hasActiveSearchFilters,
} from "../../shared/feeds.ts";
import {
  buildFilterUrl,
  CLEARANCE_LABELS,
  DEGREE_LABELS,
  EXPORT_CONTROL_LABELS,
  MAJOR_LABELS,
  ROLE_LABELS,
  TERM_LABELS,
  WORK_MODE_LABELS,
} from "../format.ts";
import { JobRow } from "../components/job-row.tsx";
import { RssIcon } from "../components/rss-icon.tsx";
import { Layout } from "../layout.tsx";
import { buildSearchSocialMeta } from "../social-meta.ts";

interface SearchPageProps {
  site: SiteMeta;
  defaultUiRoleFilter: readonly string[];
  url: URL;
  filters: SearchFilters;
  items: JobListItem[];
  total: number;
  page: number;
  pageSize: number;
  facets: SearchFacets;
}

export const SearchPage: FC<SearchPageProps> = ({
  site,
  defaultUiRoleFilter,
  url,
  filters,
  items,
  total,
  page,
  pageSize,
  facets,
}) => {
  const internRoleFilterParam = defaultUiRoleFilter.join(",");
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const ohCount = facets.states.find((s) => s.state === "OH")?.count ?? 0;
  const activeRoleValue =
    filters.allRoles || !filters.roleTypes?.length ? "all" : filters.roleTypes.join(",");

  const viewParam = url.searchParams.get("view");
  const isPreview = viewParam === "preview" || (viewParam !== "compact" && Boolean(filters.q));

  const drawerActiveCount = [
    filters.term,
    filters.state,
    filters.metro,
    filters.degree,
    filters.major,
    filters.postedDays,
    filters.company,
    filters.workMode,
    filters.clearance,
    filters.citizenship,
    filters.exportControl,
    filters.includeArchived ? "1" : undefined,
  ].filter(Boolean).length;

  const hasAnyFilter = Boolean(
    filters.q ||
    filters.hasPay ||
    drawerActiveCount > 0 ||
    (!filters.allRoles && filters.roleTypes?.length)
  );

  const shouldOpenDrawer = Boolean(
    filters.metro ||
    filters.degree ||
    filters.major ||
    filters.postedDays ||
    filters.company ||
    filters.workMode ||
    filters.clearance ||
    filters.citizenship ||
    filters.exportControl ||
    filters.includeArchived
  );

  const feedQuery = buildFeedQueryString(url);
  const rssHref = feedQuery ? `/jobs.rss?${feedQuery}` : "/jobs.rss";
  const atomHref = feedQuery ? `/jobs.atom?${feedQuery}` : "/jobs.atom";
  const feedTitle = buildFeedTitle(filters, site.appName);
  const isFilteredFeed = hasActiveSearchFilters(url);

  return (
    <Layout
      site={site}
      title="Search Internships & Jobs"
      activeNav="jobs"
      width="feed"
      meta={buildSearchSocialMeta(url, site, filters, total, ohCount)}
      alternateFeeds={[
        { title: feedTitle, href: atomHref, type: "application/atom+xml" },
        { title: `${feedTitle} (RSS)`, href: rssHref, type: "application/rss+xml" },
      ]}
    >
      <div class="page-head">
        <h1>Aerospace Internships</h1>
        <p class="page-kicker">US-wide search · Ohio focus</p>
      </div>

      <form method="get" action="/">
        {viewParam && <input type="hidden" name="view" value={viewParam} />}

        <div class="search-bar-row">
          <input
            type="search"
            name="q"
            value={filters.q ?? ""}
            placeholder="Search propulsion, CFD, SolidWorks, Dayton…"
            class="search-input"
            aria-label="Search postings"
          />
          <button type="submit" class="btn btn-search">
            Search
          </button>
        </div>

        <div class="toggle-strip">
          <div class="toggle-group">
            <a
              href={buildFilterUrl(url, {
                state: filters.state === "OH" ? undefined : "OH",
                metro: undefined,
                page: 1,
              })}
              class={`toggle-link is-oh ${filters.state === "OH" ? "is-active" : ""}`}
            >
              {filters.state === "OH" && <span class="dot-oh" aria-hidden="true" />}
              Ohio
              <span class="toggle-count">{ohCount}</span>
            </a>

            <span class="toggle-sep" aria-hidden="true">
              ·
            </span>

            <a
              href={buildFilterUrl(url, {
                role: internRoleFilterParam,
                page: 1,
              })}
              class={`toggle-link ${!filters.allRoles && activeRoleValue === internRoleFilterParam ? "is-active" : ""}`}
            >
              Internships
            </a>
            <a
              href={buildFilterUrl(url, {
                role: undefined,
                page: 1,
              })}
              class={`toggle-link ${activeRoleValue === "all" ? "is-active" : ""}`}
            >
              All roles
            </a>

            <span class="toggle-sep" aria-hidden="true">
              ·
            </span>

            <a
              href={buildFilterUrl(url, {
                term: filters.term === "summer" ? undefined : "summer",
                page: 1,
              })}
              class={`toggle-link ${filters.term === "summer" ? "is-active" : ""}`}
            >
              Summer
            </a>

            <a
              href={buildFilterUrl(url, {
                has_pay: filters.hasPay ? undefined : "1",
                page: 1,
              })}
              class={`toggle-link ${filters.hasPay ? "is-active" : ""}`}
            >
              Has pay
            </a>

            {hasAnyFilter && (
              <a href="/" class="toggle-clear">
                Clear
              </a>
            )}
          </div>

          <div class="strip-right">
            <span>
              <strong>{total.toLocaleString("en-US")}</strong> {total === 1 ? "result" : "results"}
            </span>
            <span class="view-switch" aria-label="List density">
              <a
                href={buildFilterUrl(url, { view: "compact" })}
                class={!isPreview ? "is-active" : ""}
              >
                compact
              </a>
              <span class="toggle-sep" aria-hidden="true">
                /
              </span>
              <a
                href={buildFilterUrl(url, { view: "preview" })}
                class={isPreview ? "is-active" : ""}
              >
                preview
              </a>
            </span>
            <a
              href={rssHref}
              class={`feed-link ${isFilteredFeed ? "is-filtered" : ""}`}
              title={`Subscribe: ${feedTitle}`}
              aria-label={`RSS feed for ${feedTitle}`}
            >
              <RssIcon size={11} />
              <span>{isFilteredFeed ? "RSS · filtered" : "RSS"}</span>
            </a>
          </div>
        </div>

        <details class="filters-drawer" open={shouldOpenDrawer}>
          <summary>
            <span class="summary-left">
              <span class="summary-chevron" aria-hidden="true">
                ▸
              </span>
              <span>Filters</span>
              {drawerActiveCount > 0 && (
                <span class="summary-active">{drawerActiveCount} active</span>
              )}
            </span>
            <span class="mono muted">
              p. {page}/{totalPages}
            </span>
          </summary>

          <div class="filters-body">
            <div class="filter-grid">
              <label class="field">
                <span>Role type</span>
                <select name="role">
                  <option value="" selected={activeRoleValue === "all"}>
                    All US roles
                  </option>
                  <option
                    value={internRoleFilterParam}
                    selected={activeRoleValue === internRoleFilterParam}
                  >
                    Intern / Co-op / Fellow
                  </option>
                  {Object.entries(ROLE_LABELS).map(([val, label]) => (
                    <option value={val} selected={activeRoleValue === val}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              <label class="field">
                <span>State</span>
                <select name="state">
                  <option value="">All US</option>
                  {facets.states.map((s) => (
                    <option value={s.state} selected={filters.state === s.state}>
                      {s.state === "OH" ? `OH — Ohio (${s.count})` : `${s.state} (${s.count})`}
                    </option>
                  ))}
                </select>
              </label>

              <label class="field">
                <span>Term</span>
                <select name="term">
                  <option value="">Any term</option>
                  {Object.entries(TERM_LABELS).map(([val, label]) => (
                    <option value={val} selected={filters.term === val}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              <label class="field">
                <span>Degree</span>
                <select name="degree">
                  <option value="">Any degree</option>
                  {Object.entries(DEGREE_LABELS).map(([val, label]) => (
                    <option value={val} selected={filters.degree === val}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              <label class="field">
                <span>Major</span>
                <select name="major">
                  <option value="">Any major</option>
                  {Object.entries(MAJOR_LABELS).map(([val, label]) => (
                    <option value={val} selected={filters.major === val}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              <label class="field">
                <span>Posting age</span>
                <select name="days">
                  <option value="">Any time</option>
                  <option value="1" selected={filters.postedDays === 1}>
                    Last 24h
                  </option>
                  <option value="7" selected={filters.postedDays === 7}>
                    Last 7 days
                  </option>
                  <option value="14" selected={filters.postedDays === 14}>
                    Last 14 days
                  </option>
                  <option value="30" selected={filters.postedDays === 30}>
                    Last 30 days
                  </option>
                </select>
              </label>

              <label class="field">
                <span>Company</span>
                <select name="company">
                  <option value="">All companies</option>
                  {facets.companies.map((comp) => (
                    <option value={comp.slug} selected={filters.company === comp.slug}>
                      {`${comp.name} (${comp.count})`}
                    </option>
                  ))}
                </select>
              </label>

              <label class="field">
                <span>Work mode</span>
                <select name="work_mode">
                  <option value="">Any mode</option>
                  {Object.entries(WORK_MODE_LABELS)
                    .filter(([k]) => k !== "unspecified")
                    .map(([val, label]) => (
                      <option value={val} selected={filters.workMode === val}>
                        {label}
                      </option>
                    ))}
                </select>
              </label>

              <label class="field">
                <span>Clearance</span>
                <select name="clearance">
                  <option value="">Any</option>
                  {Object.entries(CLEARANCE_LABELS)
                    .filter(([k]) => k !== "unspecified")
                    .map(([val, label]) => (
                      <option value={val} selected={filters.clearance === val}>
                        {label}
                      </option>
                    ))}
                </select>
              </label>

              <label class="field">
                <span>Citizenship</span>
                <select name="citizenship">
                  <option value="">Any</option>
                  <option value="required" selected={filters.citizenship === "required"}>
                    Required
                  </option>
                  <option value="not_required" selected={filters.citizenship === "not_required"}>
                    Sponsorship available
                  </option>
                </select>
              </label>

              <label class="field">
                <span>Export control</span>
                <select name="export">
                  <option value="">Any</option>
                  {Object.entries(EXPORT_CONTROL_LABELS)
                    .filter(([k]) => k !== "unspecified" && k !== "none")
                    .map(([val, label]) => (
                      <option value={val} selected={filters.exportControl === val}>
                        {label}
                      </option>
                    ))}
                </select>
              </label>

              <label class="field">
                <span>Sort</span>
                <select name="sort">
                  <option value="relevance" selected={filters.sort === "relevance"}>
                    Best match
                  </option>
                  <option
                    value="newest"
                    selected={filters.sort === "newest" || (!filters.sort && !filters.q)}
                  >
                    Newest first
                  </option>
                  <option value="pay" selected={filters.sort === "pay"}>
                    Highest listed pay
                  </option>
                </select>
              </label>

              <label class="field field-checkbox">
                <input
                  type="checkbox"
                  name="archived"
                  value="1"
                  checked={Boolean(filters.includeArchived)}
                />
                <span>Include archived</span>
              </label>
            </div>

            {filters.state === "OH" && facets.ohioMetros.length > 0 && (
              <div class="ohio-metro-row">
                <label class="field">
                  <span>Ohio metro</span>
                  <select name="metro">
                    <option value="">All Ohio</option>
                    {facets.ohioMetros.map((m) => (
                      <option value={m.metro_area} selected={filters.metro === m.metro_area}>
                        {`${m.metro_area} (${m.count})`}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            <div class="filter-actions">
              <a href="/" class="toggle-clear">
                Reset all
              </a>
              <button type="submit" class="btn btn-accent">
                Apply filters
              </button>
            </div>
          </div>
        </details>
      </form>

      {items.length === 0 ? (
        <div class="empty-state">
          <h2>No matching postings</h2>
          <p>
            Try loosening your filters, switching to{" "}
            <a href={buildFilterUrl(url, { role: "all", page: 1 })}>all US roles</a>, or checking{" "}
            <a href="/status">scrape status</a>.
          </p>
        </div>
      ) : (
        <ul class="job-feed">
          {items.map((job) => (
            <JobRow job={job} showPreview={isPreview} focusState={filters.state} />
          ))}
        </ul>
      )}

      {totalPages > 1 && (
        <nav class="pagination" aria-label="Pagination">
          {page > 1 ? <a href={buildFilterUrl(url, { page: page - 1 })}>← previous</a> : <span />}
          <span>
            page {page} of {totalPages}
          </span>
          {page < totalPages ? (
            <a href={buildFilterUrl(url, { page: page + 1 })}>next →</a>
          ) : (
            <span />
          )}
        </nav>
      )}
    </Layout>
  );
};
