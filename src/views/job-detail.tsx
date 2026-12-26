import type { FC } from "hono/jsx";
import type { JobDetailRecord } from "../db/jobs.ts";
import { MAJOR_LABELS } from "../extract/deterministic.ts";
import type { MajorSlug } from "../types/domain.ts";
import {
  CLEARANCE_LABELS,
  DEGREE_LABELS,
  EXPORT_CONTROL_LABELS,
  formatPay,
  formatRelativeDate,
  isQualificationsDuplicate,
  ROLE_LABELS,
  TERM_LABELS,
  truncatePostingText,
  WORK_MODE_LABELS,
} from "../utils/format.ts";
import { Layout } from "./layout.tsx";

interface JobDetailProps {
  job: JobDetailRecord;
}

export const JobDetailPage: FC<JobDetailProps> = ({ job }) => {
  const payStr = formatPay(job.pay_min, job.pay_max, job.pay_currency, job.pay_period);
  const skills: string[] = (() => {
    try {
      return JSON.parse(job.skills_json || "[]");
    } catch {
      return [];
    }
  })();
  const classYears: string[] = (() => {
    try {
      return JSON.parse(job.class_years_json || "[]");
    } catch {
      return [];
    }
  })();

  const termsStr =
    job.terms.length > 0
      ? job.terms
          .map((t) =>
            t.year > 0
              ? `${TERM_LABELS[t.term] ?? t.term} ${t.year}`
              : TERM_LABELS[t.term] ?? t.term
          )
          .join(", ")
      : null;

  const degreesStr =
    job.degrees.length > 0
      ? job.degrees.map((d) => DEGREE_LABELS[d] ?? d).join(", ")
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
      ? EXPORT_CONTROL_LABELS[job.export_control] ?? job.export_control
      : null;

  const clearanceStr =
    job.clearance_level !== "unspecified"
      ? CLEARANCE_LABELS[job.clearance_level] ?? job.clearance_level
      : null;

  const showQuals =
    Boolean(job.qualifications_text?.trim()) &&
    !isQualificationsDuplicate(job.qualifications_text, job.description_text);

  const body = job.description_text ? truncatePostingText(job.description_text, 12_000) : null;

  return (
    <Layout title={`${job.title} — ${job.company_name}`} activeNav="jobs" width="read">
      <nav class="breadcrumb" aria-label="Breadcrumb">
        <a href="/">← Jobs</a>
        <span class="meta-sep">·</span>
        <a href={`/companies/${job.company_slug}`}>{job.company_name}</a>
      </nav>

      {job.status === "archived" && (
        <div class="notice-bar">
          Archived {job.archived_at?.slice(0, 10) ?? "recently"} after leaving the
          employer&apos;s public job board. Kept here for reference.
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
            <dd>{ROLE_LABELS[job.role_type] ?? job.role_type}</dd>
          </div>
          {job.work_mode !== "unspecified" && (
            <div class="manifest-item">
              <dt>Work Mode</dt>
              <dd>{WORK_MODE_LABELS[job.work_mode] ?? job.work_mode}</dd>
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
            <div class="manifest-item manifest-wide">
              <dt>{job.locations.length === 1 ? "Location" : "Locations"}</dt>
              <dd>
                {job.locations.map((loc, idx) => (
                  <>
                    {idx > 0 && <span class="meta-sep"> · </span>}
                    <span class={loc.state === "OH" ? "status-ok" : ""}>
                      {loc.display_name}
                      {loc.metro_area ? ` (${loc.metro_area})` : ""}
                    </span>
                  </>
                ))}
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
                  {MAJOR_LABELS[m as MajorSlug] ?? m}
                </a>
              ))}
            </div>
          </section>
        )}

        {skills.length > 0 && (
          <section class="article-section">
            <h2>Skills &amp; Keywords</h2>
            <div class="inline-links mono" style="font-size: 0.82rem;">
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
            seen {job.first_seen_at.slice(0, 10)} → {job.last_seen_at.slice(0, 10)}
          </span>
        </footer>
      </article>
    </Layout>
  );
};
