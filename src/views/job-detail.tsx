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
  ROLE_LABELS,
  TERM_LABELS,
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

  return (
    <Layout title={`${job.title} — ${job.company_name}`} activeNav="jobs">
      <p class="breadcrumb">
        <a href="/">← Back to search</a> ·{" "}
        <a href={`/companies/${job.company_slug}`}>{job.company_name}</a>
      </p>

      {job.status === "archived" && (
        <div class="alert-banner">
          This posting was archived ({job.archived_at?.slice(0, 10) ?? "recently"}) after
          leaving the employer&apos;s public job board. It is kept here for reference.
        </div>
      )}

      <article class="detail-card">
        <header class="detail-header">
          <div>
            <h1>{job.title}</h1>
            <p class="subtitle">
              <a href={`/companies/${job.company_slug}`}>{job.company_name}</a>
              {job.department ? ` · ${job.department}` : ""}
              {job.posted_at ? ` · Posted ${formatRelativeDate(job.posted_at)}` : ""}
            </p>
          </div>
          <div class="detail-cta">
            <a
              href={job.apply_url ?? job.source_url}
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-primary"
            >
              View / Apply on Employer Site ↗
            </a>
          </div>
        </header>

        <section class="metadata-grid">
          <div class="meta-item">
            <span class="meta-label">Role Type</span>
            <span>{ROLE_LABELS[job.role_type] ?? job.role_type}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Work Mode</span>
            <span>{WORK_MODE_LABELS[job.work_mode] ?? job.work_mode}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Compensation</span>
            <span>{payStr ?? "Not listed"}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Term / Season</span>
            <span>
              {job.terms.length > 0
                ? job.terms
                    .map((t) =>
                      t.year > 0
                        ? `${TERM_LABELS[t.term] ?? t.term} ${t.year}`
                        : TERM_LABELS[t.term] ?? t.term
                    )
                    .join(", ")
                : "Unspecified"}
            </span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Degree Levels</span>
            <span>
              {job.degrees.length > 0
                ? job.degrees.map((d) => DEGREE_LABELS[d] ?? d).join(", ")
                : "Unspecified"}
            </span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Graduation / Class Year</span>
            <span>
              {job.grad_year_min || job.grad_year_max
                ? `${job.grad_year_min ?? ""}${job.grad_year_max && job.grad_year_max !== job.grad_year_min ? `–${job.grad_year_max}` : ""}`
                : classYears.length > 0
                  ? classYears.join(", ")
                  : "Unspecified"}
            </span>
          </div>
          <div class="meta-item">
            <span class="meta-label">U.S. Citizenship</span>
            <span>
              {job.us_citizenship_required === 1
                ? "Required"
                : job.us_citizenship_required === 0
                  ? "Sponsorship available"
                  : "Unspecified"}
            </span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Export Control</span>
            <span>{EXPORT_CONTROL_LABELS[job.export_control] ?? job.export_control}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Clearance</span>
            <span>{CLEARANCE_LABELS[job.clearance_level] ?? job.clearance_level}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">First / Last Seen</span>
            <span>
              {job.first_seen_at.slice(0, 10)} / {job.last_seen_at.slice(0, 10)}
            </span>
          </div>
        </section>

        <section class="detail-section">
          <h2>Locations</h2>
          <div class="badge-row">
            {job.locations.length > 0 ? (
              job.locations.map((loc) => (
                <span class={`badge ${loc.state === "OH" ? "badge-oh" : ""}`}>
                  {loc.display_name}
                  {loc.metro_area ? ` (${loc.metro_area})` : ""}
                </span>
              ))
            ) : (
              <span class="muted">No structured location listed</span>
            )}
          </div>
        </section>

        {job.majors.length > 0 && (
          <section class="detail-section">
            <h2>Extracted Majors &amp; Disciplines</h2>
            <div class="badge-row">
              {job.majors.map((m) => (
                <a href={`/?major=${encodeURIComponent(m)}&role=all`} class="badge badge-term">
                  {MAJOR_LABELS[m as MajorSlug] ?? m}
                </a>
              ))}
            </div>
          </section>
        )}

        {skills.length > 0 && (
          <section class="detail-section">
            <h2>Extracted Skills &amp; Keywords</h2>
            <div class="badge-row">
              {skills.map((skill) => (
                <a href={`/?q=${encodeURIComponent(skill)}&role=all`} class="skill-chip">
                  {skill}
                </a>
              ))}
            </div>
          </section>
        )}

        {job.qualifications_text && (
          <section class="detail-section">
            <h2>Qualifications (extracted)</h2>
            <pre class="description-text">{job.qualifications_text}</pre>
          </section>
        )}

        {job.description_text && (
          <section class="detail-section">
            <h2>Posting Text (indexed for search)</h2>
            <pre class="description-text">{job.description_text.slice(0, 6000)}</pre>
            <p class="muted">
              For full formatting and application instructions, open the{" "}
              <a href={job.source_url} target="_blank" rel="noopener noreferrer">
                original posting ↗
              </a>
              .
            </p>
          </section>
        )}
      </article>
    </Layout>
  );
};
