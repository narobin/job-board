import type { FC } from "hono/jsx";
import type { SiteMeta } from "../../shared/config.ts";
import type { JobDetailRecord } from "../../shared/types/domain.ts";
import { groupLocationsByState, parseLocationDisplay } from "../location-display.ts";
import { lookupLabel } from "../../shared/enums.ts";
import {
  CLEARANCE_LABELS,
  DEGREE_LABELS,
  EXPORT_CONTROL_LABELS,
  formatPay,
  formatRelativeDate,
  isQualificationsDuplicate,
  MAJOR_LABELS,
  ROLE_LABELS,
  TERM_LABELS,
  truncatePostingText,
  WORK_MODE_LABELS,
} from "../format.ts";
import { parseJsonStringArray } from "../../shared/json.ts";
import { LocationStateGroups } from "../components/location-list.tsx";
import { Layout } from "../layout.tsx";
import { renderJsonLd } from "../safe-html.ts";
import { buildJobSocialMeta } from "../social-meta.ts";

interface JobDetailProps {
  site: SiteMeta;
  url: URL;
  detailDescriptionMaxChars: number;
  job: JobDetailRecord;
}

export const JobDetailPage: FC<JobDetailProps> = ({
  site,
  url,
  detailDescriptionMaxChars,
  job,
}) => {
  const payStr = formatPay(job.pay_min, job.pay_max, job.pay_currency, job.pay_period);
  const skills = parseJsonStringArray(job.skills_json);
  const classYears = parseJsonStringArray(job.class_years_json);

  const termsStr =
    job.terms.length > 0
      ? job.terms
          .map((t) =>
            t.year > 0
              ? `${lookupLabel(TERM_LABELS, t.term)} ${t.year}`
              : lookupLabel(TERM_LABELS, t.term)
          )
          .join(", ")
      : null;

  const degreesStr =
    job.degrees.length > 0
      ? job.degrees.map((d) => lookupLabel(DEGREE_LABELS, d)).join(", ")
      : null;

  const gradStr =
    job.grad_year_min || job.grad_year_max
      ? `${job.grad_year_min ?? ""}${job.grad_year_max && job.grad_year_max !== job.grad_year_min ? `–${job.grad_year_max}` : ""}`
      : classYears.length > 0
        ? classYears.join(", ")
        : null;

  const citizenshipStr =
    job.us_citizenship_required === 1
      ? "Required"
      : job.us_citizenship_required === 0
        ? "Sponsorship available"
        : null;

  const exportStr =
    job.export_control !== "unspecified"
      ? lookupLabel(EXPORT_CONTROL_LABELS, job.export_control)
      : null;

  const clearanceStr =
    job.clearance_level !== "unspecified"
      ? lookupLabel(CLEARANCE_LABELS, job.clearance_level)
      : null;

  const showQuals =
    Boolean(job.qualifications_text.trim()) &&
    !isQualificationsDuplicate(job.qualifications_text, job.description_text);

  const body = job.description_text
    ? truncatePostingText(job.description_text, detailDescriptionMaxChars)
    : null;

  const groupedLocations =
    job.locations.length > 6
      ? groupLocationsByState(job.locations, (loc) => {
          const parsed = parseLocationDisplay(loc.display_name);
          const baseLabel = loc.city
            ? `${loc.city}${loc.is_remote ? " (Remote)" : ""}`
            : parsed.label;
          return {
            label: loc.metro_area ? `${baseLabel} (${loc.metro_area})` : baseLabel,
            state: loc.state ?? parsed.state,
          };
        })
      : null;

  const ohLocations = job.locations.filter((loc) => loc.state === "OH");
  const detailInlineLocations = (ohLocations.length > 0 ? ohLocations : job.locations).slice(0, 3);

  const jobPostingJsonLd =
    job.status === "active"
      ? {
          "@context": "https://schema.org",
          "@type": "JobPosting",
          title: job.title,
          description: body?.text ?? job.summary_snippet,
          url: `${url.origin}/jobs/${job.id}`,
          hiringOrganization: {
            "@type": "Organization",
            name: job.company_name,
          },
          ...(job.posted_at ? { datePosted: job.posted_at } : {}),
          ...(job.expires_at ? { validThrough: job.expires_at } : {}),
          ...(job.work_mode === "remote" ? { jobLocationType: "TELECOMMUTE" } : {}),
          ...(job.locations.length > 0
            ? {
                jobLocation: job.locations.map((loc) => ({
                  "@type": "Place",
                  address: {
                    "@type": "PostalAddress",
                    ...(loc.city ? { addressLocality: loc.city } : {}),
                    ...(loc.state ? { addressRegion: loc.state } : {}),
                    addressCountry: loc.country,
                  },
                })),
              }
            : {}),
        }
      : null;

  return (
    <Layout
      site={site}
      title={`${job.title} — ${job.company_name}`}
      activeNav="jobs"
      width="read"
      meta={buildJobSocialMeta(url, site, job)}
    >
      {jobPostingJsonLd && (
        <script type="application/ld+json">{renderJsonLd(jobPostingJsonLd)}</script>
      )}
      <nav class="breadcrumb" aria-label="Breadcrumb">
        <a href="/">← Jobs</a>
        <span class="meta-sep">·</span>
        <a href={`/companies/${job.company_slug}`}>{job.company_name}</a>
      </nav>

      {job.status === "archived" && (
        <div class="notice-bar">
          Archived {job.archived_at?.slice(0, 10) ?? "recently"} after leaving the employer&apos;s
          public job board. Kept here for reference.
        </div>
      )}

      <article>
        <header class="article-head">
          <h1>{job.title}</h1>
          <p class="article-sub">
            <a href={`/companies/${job.company_slug}`} class="job-company-link">
              {job.company_name}
            </a>
            {job.department && (
              <>
                <span class="meta-sep">·</span>
                <span>{job.department}</span>
              </>
            )}
            {job.posted_at && (
              <>
                <span class="meta-sep">·</span>
                <span class="mono">Posted {formatRelativeDate(job.posted_at)}</span>
              </>
            )}
          </p>

          <div class="article-cta-row">
            <a
              href={job.apply_url ?? job.source_url}
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-accent"
            >
              Apply on employer site ↗
            </a>
            {job.has_ohio === 1 && <span class="oh-tag">OH</span>}
          </div>
        </header>

        <dl class="manifest-list">
          <div class="manifest-item">
            <dt>Role</dt>
            <dd>{lookupLabel(ROLE_LABELS, job.role_type)}</dd>
          </div>
          {job.work_mode !== "unspecified" && (
            <div class="manifest-item">
              <dt>Work Mode</dt>
              <dd>{lookupLabel(WORK_MODE_LABELS, job.work_mode)}</dd>
            </div>
          )}
          {payStr && (
            <div class="manifest-item">
              <dt>Compensation</dt>
              <dd class="mono">{payStr}</dd>
            </div>
          )}
          {termsStr && (
            <div class="manifest-item">
              <dt>Term</dt>
              <dd>{termsStr}</dd>
            </div>
          )}
          {degreesStr && (
            <div class="manifest-item">
              <dt>Degree</dt>
              <dd>{degreesStr}</dd>
            </div>
          )}
          {gradStr && (
            <div class="manifest-item">
              <dt>Grad / Class</dt>
              <dd class="mono">{gradStr}</dd>
            </div>
          )}
          {citizenshipStr && (
            <div class="manifest-item">
              <dt>U.S. Citizenship</dt>
              <dd>{citizenshipStr}</dd>
            </div>
          )}
          {exportStr && (
            <div class="manifest-item">
              <dt>Export Control</dt>
              <dd>{exportStr}</dd>
            </div>
          )}
          {clearanceStr && (
            <div class="manifest-item">
              <dt>Clearance</dt>
              <dd>{clearanceStr}</dd>
            </div>
          )}
          {job.locations.length > 0 && (
            <div class="manifest-item manifest-wide" id="locations">
              <dt>
                {job.locations.length === 1
                  ? "Location"
                  : `Locations (${job.locations.length}${groupedLocations && groupedLocations.stateCount >= 2 ? ` · ${groupedLocations.stateCount} states` : ""})`}
              </dt>
              <dd>
                {groupedLocations === null ? (
                  job.locations.map((loc, idx) => (
                    <>
                      {idx > 0 && <span class="meta-sep"> · </span>}
                      <span class={loc.state === "OH" ? "status-ok" : ""}>
                        {loc.display_name}
                        {loc.metro_area ? ` (${loc.metro_area})` : ""}
                      </span>
                    </>
                  ))
                ) : job.locations.length <= 12 ? (
                  <div class="loc-detail-inline-groups">
                    <LocationStateGroups groups={groupedLocations.groups} />
                  </div>
                ) : (
                  <div class="loc-detail-wrap">
                    <div class="loc-detail-preview">
                      {detailInlineLocations.map((loc, idx) => (
                        <>
                          {idx > 0 && <span class="meta-sep"> · </span>}
                          <span class={loc.state === "OH" ? "status-ok" : ""}>
                            {loc.display_name}
                            {loc.metro_area ? ` (${loc.metro_area})` : ""}
                          </span>
                        </>
                      ))}
                      {job.locations.length > detailInlineLocations.length && (
                        <span class="muted">
                          {" "}
                          · +{job.locations.length - detailInlineLocations.length} more
                        </span>
                      )}
                    </div>
                    <details class="loc-details loc-details-detail">
                      <summary class="loc-summary">
                        <span>
                          Show all {job.locations.length} locations
                          {groupedLocations.stateCount >= 2
                            ? ` (${groupedLocations.stateCount} states)`
                            : ""}
                        </span>
                        <span class="loc-chevron" aria-hidden="true">
                          ▸
                        </span>
                      </summary>
                      <section class="loc-panel" aria-label="Locations by state">
                        <LocationStateGroups groups={groupedLocations.groups} />
                      </section>
                    </details>
                  </div>
                )}
              </dd>
            </div>
          )}
        </dl>

        {job.majors.length > 0 && (
          <section class="article-section">
            <h2>Majors &amp; Disciplines</h2>
            <div class="inline-links">
              {job.majors.map((m) => (
                <a href={`/?major=${encodeURIComponent(m)}&role=all`}>
                  {lookupLabel(MAJOR_LABELS, m)}
                </a>
              ))}
            </div>
          </section>
        )}

        {skills.length > 0 && (
          <section class="article-section">
            <h2>Skills &amp; Keywords</h2>
            <div class="inline-links inline-links-mono mono">
              {skills.map((skill) => (
                <a href={`/?q=${encodeURIComponent(skill)}&role=all`}>{skill}</a>
              ))}
            </div>
          </section>
        )}

        {showQuals && (
          <section class="article-section">
            <h2>Qualifications</h2>
            <div class="prose-text">{job.qualifications_text}</div>
          </section>
        )}

        {body && (
          <section class="article-section">
            <h2>Description</h2>
            <div class="prose-text">{body.text}</div>
          </section>
        )}

        <footer class="article-foot">
          <span>
            {body?.truncated
              ? "Excerpt indexed for search — "
              : "Source text indexed for search — "}
            <a href={job.source_url} target="_blank" rel="noopener noreferrer">
              view original posting ↗
            </a>
          </span>
          <span class="mono">
            seen {job.first_seen_at.slice(0, 10)} →{" "}
            {(job.status === "active" && job.missed_runs === 0 && job.company_last_scraped_at
              ? job.company_last_scraped_at
              : job.last_seen_at
            ).slice(0, 10)}
          </span>
        </footer>
      </article>
    </Layout>
  );
};
