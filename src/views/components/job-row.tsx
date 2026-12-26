import type { FC } from "hono/jsx";
import { raw } from "hono/html";
import type { JobListItem } from "../../db/jobs.ts";
import {
  CLEARANCE_LABELS,
  EXPORT_CONTROL_LABELS,
  formatPay,
  formatShortAge,
  ROLE_LABELS,
  sanitizeFtsSnippet,
  WORK_MODE_LABELS,
} from "../../utils/format.ts";
import { parseJsonStringArray } from "../../utils/json.ts";

interface JobRowProps {
  job: JobListItem;
  hideCompany?: boolean;
  showPreview?: boolean;
}

export const JobRow: FC<JobRowProps> = ({ job, hideCompany = false, showPreview = false }) => {
  const payStr = formatPay(job.pay_min, job.pay_max, job.pay_currency, job.pay_period);
  const ageStr = formatShortAge(job.posted_at ?? job.last_seen_at);
  const roleLabel = (ROLE_LABELS[job.role_type] ?? job.role_type).toLowerCase();

  const skills = showPreview ? parseJsonStringArray(job.skills_json) : [];

  const hasClearance = job.clearance_level !== "unspecified" && job.clearance_level !== "none";
  const hasExport = job.export_control !== "unspecified" && job.export_control !== "none";

  return (
    <li class={`job-row ${job.status === "archived" ? "is-archived" : ""}`}>
      <div class="job-row-head">
        <div class="job-row-title-wrap">
          {job.has_ohio === 1 && (
            <span class="oh-tag" title="Ohio location">
              OH
            </span>
          )}
          <a href={`/jobs/${job.id}`} class="job-row-title">
            {job.title}
          </a>
          {job.status === "archived" && <span class="warn-tag">archived</span>}
        </div>
        <div class="job-row-right">
          {payStr && <span class="job-pay">{payStr}</span>}
          <span class="job-age">{ageStr}</span>
          <a
            href={job.apply_url ?? job.source_url}
            target="_blank"
            rel="noopener noreferrer"
            class="job-ext"
            title="Open original employer posting"
            aria-label={`Open original posting for ${job.title}`}
          >
            ↗
          </a>
        </div>
      </div>

      <div class="job-row-meta">
        {!hideCompany && (
          <>
            <a href={`/companies/${job.company_slug}`} class="job-company-link">
              {job.company_name}
            </a>
            <span class="meta-sep">·</span>
          </>
        )}
        <span>{job.locations_text || "Location unlisted"}</span>
        <span class="meta-sep">·</span>
        <span>{roleLabel}</span>
        {job.terms_text && (
          <>
            <span class="meta-sep">·</span>
            <span>{job.terms_text}</span>
          </>
        )}
        {job.work_mode !== "unspecified" && (
          <>
            <span class="meta-sep">·</span>
            <span>{(WORK_MODE_LABELS[job.work_mode] ?? job.work_mode).toLowerCase()}</span>
          </>
        )}
        {hasExport && (
          <>
            <span class="meta-sep">·</span>
            <span class="meta-code-accent">
              {EXPORT_CONTROL_LABELS[job.export_control] ?? job.export_control}
            </span>
          </>
        )}
        {hasClearance && (
          <>
            <span class="meta-sep">·</span>
            <span class="meta-code">
              {CLEARANCE_LABELS[job.clearance_level] ?? job.clearance_level}
            </span>
          </>
        )}
      </div>

      {showPreview && (
        <>
          {job.highlighted_snippet ? (
            <p class="job-row-snippet">
              {raw(
                sanitizeFtsSnippet(
                  job.highlighted_snippet.replace(
                    /^(?:…\s*)?(?:job|role|position)\s+description(?:\s+summary)?\.?\s*/i,
                    ""
                  )
                )
              )}
            </p>
          ) : (
            job.summary_snippet && <p class="job-row-snippet">{job.summary_snippet}</p>
          )}
          {skills.length > 0 && <div class="job-row-skills">{skills.slice(0, 5).join(" · ")}</div>}
        </>
      )}
    </li>
  );
};
