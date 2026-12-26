import type { FC } from "hono/jsx";
import { raw } from "hono/html";
import { APP_CONFIG } from "../config/app.config.ts";
import type { JobListItem, SearchFacets } from "../db/jobs.ts";
import { MAJOR_LABELS } from "../extract/deterministic.ts";
import type { SearchFilters } from "../types/domain.ts";
import {
  buildFilterUrl,
  CLEARANCE_LABELS,
  DEGREE_LABELS,
  EXPORT_CONTROL_LABELS,
  formatPay,
  formatRelativeDate,
  ROLE_LABELS,
  sanitizeFtsSnippet,
  TERM_LABELS,
  WORK_MODE_LABELS,
} from "../utils/format.ts";
import { parseJsonStringArray } from "../utils/json.ts";
import { Layout } from "./layout.tsx";

interface SearchPageProps {
  url: URL;
  filters: SearchFilters;
  items: JobListItem[];
  total: number;
  page: number;
  pageSize: number;
  facets: SearchFacets;
}

export const SearchPage: FC<SearchPageProps> = ({
  url,
  filters,
  items,
  total,
  page,
  pageSize,
  facets,
}) => {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const ohCount = facets.states.find((s) => s.state === "OH")?.count ?? 0;
  const activeRoleValue = filters.allRoles
    ? "all"
    : (filters.roleTypes?.join(",") ?? APP_CONFIG.ingest.defaultUiRoleFilter.join(","));

  const hasSecondaryFilters = Boolean(
    filters.company ||
    filters.workMode ||
    filters.clearance ||
    filters.citizenship ||
    filters.exportControl ||
    filters.hasPay ||
    filters.includeArchived
  );

  return (
    <Layout title="Search Internships & Jobs" activeNav="jobs">
      <section class="hero">
        <h1>Aerospace Internship Search</h1>
        <p class="subtitle">{APP_CONFIG.appTagline}</p>

        <form method="get" action="/" class="search-form">
          <div class="search-bar-row">
            <input
              type="search"
              name="q"
              value={filters.q ?? ""}
              placeholder='Search propulsion, CFD, "flight test", SolidWorks, Wright-Patterson...'
              class="search-input"
              aria-label="Search postings"
            />
            <button type="submit" class="btn btn-primary">
              Search
            </button>
          </div>

          {/* Quick toggle pills */}
          <div class="quick-pills">
            <a
              href={buildFilterUrl(url, {
                state: filters.state === "OH" ? undefined : "OH",
                metro: undefined,
                page: 1,
              })}
              class={`pill ${filters.state === "OH" ? "pill-active" : ""}`}
            >
              Ohio only {ohCount > 0 ? `(${ohCount})` : ""}
            </a>
            <a
              href={buildFilterUrl(url, {
                role: filters.allRoles ? "internship,coop,fellowship" : "all",
                page: 1,
              })}
              class={`pill ${!filters.allRoles ? "pill-active" : ""}`}
            >
              {filters.allRoles ? "Showing All Roles" : "Internships / Co-ops / Fellowships"}
            </a>
            <a
              href={buildFilterUrl(url, {
                term: filters.term === "summer" ? undefined : "summer",
                page: 1,
              })}
              class={`pill ${filters.term === "summer" ? "pill-active" : ""}`}
            >
              Summer
            </a>
            <a
              href={buildFilterUrl(url, {
                has_pay: filters.hasPay ? undefined : "1",
                page: 1,
              })}
              class={`pill ${filters.hasPay ? "pill-active" : ""}`}
            >
              Has pay listed
            </a>
            {(filters.q ||
              filters.state ||
              filters.term ||
              filters.degree ||
              filters.major ||
              hasSecondaryFilters ||
              filters.postedDays) && (
              <a href="/" class="pill pill-clear">
                Clear filters
              </a>
            )}
          </div>

          {/* Primary 5 priority filters */}
          <div class="filter-grid">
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
              <span>Degree Level</span>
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
              <span>Major / Discipline</span>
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
              <span>Posting Age</span>
              <select name="days">
                <option value="">Any time</option>
                <option value="1" selected={filters.postedDays === 1}>
                  Last 24 hours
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
          </div>

          {filters.state === "OH" && facets.ohioMetros.length > 0 && (
            <div class="ohio-metro-row">
              <label class="field">
                <span>Ohio Metro Area</span>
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

          {/* Secondary collapsible filters */}
          <details class="more-filters" open={hasSecondaryFilters}>
            <summary>More filters (role type, company, work mode, clearance, pay)</summary>
            <div class="filter-grid">
              <label class="field">
                <span>Role Type</span>
                <select name="role">
                  <option
                    value="internship,coop,fellowship"
                    selected={activeRoleValue === "internship,coop,fellowship"}
                  >
                    Internships, Co-ops &amp; Fellowships
                  </option>
                  <option value="all" selected={activeRoleValue === "all"}>
                    All US Roles
                  </option>
                  <option value="internship" selected={activeRoleValue === "internship"}>
                    Internship only
                  </option>
                  <option value="coop" selected={activeRoleValue === "coop"}>
                    Co-op only
                  </option>
                  <option value="fellowship" selected={activeRoleValue === "fellowship"}>
                    Fellowship only
                  </option>
                  <option value="rotational" selected={activeRoleValue === "rotational"}>
                    Rotational / LDP
                  </option>
                  <option value="new_grad" selected={activeRoleValue === "new_grad"}>
                    New Grad
                  </option>
                  <option value="full_time" selected={activeRoleValue === "full_time"}>
                    Full-time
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
                <span>Work Mode</span>
                <select name="work_mode">
                  <option value="">Any</option>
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
                <span>Security Clearance</span>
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
                <span>U.S. Citizenship</span>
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
                <span>Export Control</span>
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
                <span>Include archived listings</span>
              </label>
            </div>
          </details>

          <div class="filter-actions">
            <button type="submit" class="btn btn-secondary">
              Apply filters
            </button>
          </div>
        </form>
      </section>

      <section class="results-header">
        <div>
          <strong>{total.toLocaleString("en-US")}</strong> {total === 1 ? "posting" : "postings"}{" "}
          found
          {filters.state ? ` in ${filters.state}` : ""}
          {filters.q ? ` for “${filters.q}”` : ""}
        </div>
        <div class="muted">
          Page {page} of {totalPages}
        </div>
      </section>

      {items.length === 0 ? (
        <div class="empty-state">
          <h2>No matching postings yet</h2>
          <p>
            Try loosening your filters, switching to{" "}
            <a href={buildFilterUrl(url, { role: "all", page: 1 })}>All US Roles</a>, or checking{" "}
            <a href="/status">Scrape Status</a> to verify data has been ingested.
          </p>
        </div>
      ) : (
        <ul class="job-list">
          {items.map((job) => {
            const payStr = formatPay(job.pay_min, job.pay_max, job.pay_currency, job.pay_period);
            const skills = parseJsonStringArray(job.skills_json);

            return (
              <li class={`job-card ${job.status === "archived" ? "job-archived" : ""}`}>
                <div class="job-card-top">
                  <div>
                    <a href={`/jobs/${job.id}`} class="job-title">
                      {job.title}
                    </a>
                    <div class="job-meta-line">
                      <a href={`/companies/${job.company_slug}`} class="job-company">
                        {job.company_name}
                      </a>
                      <span>·</span>
                      <span>{job.locations_text || "Location unspecified"}</span>
                      <span>·</span>
                      <span class="muted">
                        {formatRelativeDate(job.posted_at ?? job.last_seen_at)}
                      </span>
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

                <div class="badge-row">
                  {job.has_ohio === 1 && <span class="badge badge-oh">OH</span>}
                  {job.status === "archived" && <span class="badge badge-warn">Archived</span>}
                  <span class="badge badge-role">
                    {ROLE_LABELS[job.role_type] ?? job.role_type}
                  </span>
                  {job.terms_text && <span class="badge badge-term">{job.terms_text}</span>}
                  {job.work_mode !== "unspecified" && (
                    <span class="badge">{WORK_MODE_LABELS[job.work_mode] ?? job.work_mode}</span>
                  )}
                  {payStr && <span class="badge badge-pay">{payStr}</span>}
                  {job.clearance_level !== "unspecified" && job.clearance_level !== "none" && (
                    <span class="badge badge-clearance">
                      {CLEARANCE_LABELS[job.clearance_level] ?? job.clearance_level}
                    </span>
                  )}
                  {job.export_control !== "unspecified" && job.export_control !== "none" && (
                    <span class="badge badge-clearance">
                      {EXPORT_CONTROL_LABELS[job.export_control] ?? job.export_control}
                    </span>
                  )}
                </div>

                {job.highlighted_snippet ? (
                  <p class="job-snippet">{raw(sanitizeFtsSnippet(job.highlighted_snippet))}</p>
                ) : (
                  job.summary_snippet && <p class="job-snippet">{job.summary_snippet}</p>
                )}

                {(job.majors_text || skills.length > 0) && (
                  <div class="job-tags-line">
                    {job.majors_text && <span class="tag-label">Majors: {job.majors_text}</span>}
                    {skills.slice(0, 6).map((skill) => (
                      <span class="skill-chip">{skill}</span>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {totalPages > 1 && (
        <nav class="pagination" aria-label="Pagination">
          {page > 1 ? (
            <a href={buildFilterUrl(url, { page: page - 1 })} class="btn btn-secondary">
              ← Previous
            </a>
          ) : (
            <span />
          )}
          <span class="muted">
            Page {page} of {totalPages}
          </span>
          {page < totalPages ? (
            <a href={buildFilterUrl(url, { page: page + 1 })} class="btn btn-secondary">
              Next →
            </a>
          ) : (
            <span />
          )}
        </nav>
      )}
    </Layout>
  );
};
