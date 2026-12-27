import type { FC } from "hono/jsx";
import type { SiteMeta } from "../../shared/config.ts";
import type { CompanyDirectoryRow } from "../../shared/types/company.ts";
import type { ScrapeRunRow } from "../../shared/types/runs.ts";
import { formatRelativeDate } from "../format.ts";
import { Layout } from "../layout.tsx";
import { buildStatusSocialMeta } from "../social-meta.ts";

interface StatusPageProps {
  site: SiteMeta;
  url: URL;
  companies: Array<CompanyDirectoryRow & { detail_mode?: "full" | "teaser" }>;
  runs: ScrapeRunRow[];
}

function statusClass(status: string | null | undefined): string {
  if (status === "complete") return "status-ok";
  if (status === "failed") return "status-fail";
  if (status === "skipped_sanity") return "status-skip";
  return "status-idle";
}

function statusLabel(status: string | null | undefined): string {
  if (status === "skipped_sanity") return "skipped";
  return status ?? "pending";
}

function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const secs = ms / 1000;
  if (secs < 60) return `${secs.toFixed(1)}s`;
  const mins = Math.floor(secs / 60);
  const rem = Math.round(secs % 60);
  return `${mins}m ${String(rem).padStart(2, "0")}s`;
}

export const StatusPage: FC<StatusPageProps> = ({ site, url, companies, runs }) => {
  const nameBySlug = new Map(companies.map((c) => [c.slug, c.name]));
  const failedCompanies = companies.filter((c) => c.enabled && c.last_status === "failed").length;
  const skippedCompanies = companies.filter(
    (c) => c.enabled && c.last_status === "skipped_sanity"
  ).length;
  const teaserCompanies = companies.filter((c) => c.enabled && c.detail_mode === "teaser").length;
  const totalPendingDetails = companies.reduce((sum, c) => sum + c.pending_details_count, 0);

  return (
    <Layout
      site={site}
      title="Scrape Status"
      activeNav="status"
      width="wide"
      meta={buildStatusSocialMeta(url, site, {
        total: companies.length,
        failed: failedCompanies,
        skipped: skippedCompanies,
        pendingDetails: totalPendingDetails,
      })}
    >
      <div class="page-head">
        <h1>Scrape Status</h1>
        <p class="page-kicker">
          {failedCompanies} failed · {skippedCompanies} skipped/truncated · {teaserCompanies}{" "}
          teaser-only · {totalPendingDetails} pending detail
          {totalPendingDetails === 1 ? "" : "s"}
        </p>
      </div>

      <section class="status-section">
        <h2>Configured Employers ({companies.length})</h2>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Company</th>
                <th class="col-opt">Adapter</th>
                <th class="col-opt">Details</th>
                <th class="num">US</th>
                <th class="num">Ohio</th>
                <th class="num col-opt">Pending</th>
                <th>Status</th>
                <th class="num">Last run</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((c) => (
                <tr>
                  <td>
                    <a href={`/companies/${c.slug}`}>{c.name}</a>
                    {c.enabled ? null : <span class="muted"> (paused)</span>}
                    {c.last_error ? (
                      <div class="status-error-line" title={c.last_error}>
                        {c.last_error}
                      </div>
                    ) : null}
                  </td>
                  <td class="col-opt">
                    <code>{c.adapter_type}</code>
                  </td>
                  <td class="col-opt">
                    {c.detail_mode === "teaser" ? (
                      <span class="status-indicator status-skip">teaser</span>
                    ) : (
                      <span class="muted">full</span>
                    )}
                  </td>
                  <td class="num">{c.active_count}</td>
                  <td class="num">{c.ohio_count}</td>
                  <td class="num col-opt">
                    {c.pending_details_count > 0 ? c.pending_details_count : "—"}
                  </td>
                  <td>
                    <span class={`status-indicator ${statusClass(c.last_status)}`}>
                      <span class="status-dot" aria-hidden="true" />
                      {statusLabel(c.last_status)}
                    </span>
                  </td>
                  <td class="num muted">{formatRelativeDate(c.last_scraped_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section class="status-section">
        <h2>Recent Runs ({runs.length})</h2>
        {runs.length === 0 ? (
          <p class="muted">No scrape runs recorded yet.</p>
        ) : (
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th class="col-opt">Trigger</th>
                  <th>Status</th>
                  <th class="num col-opt">Seen</th>
                  <th class="num">US</th>
                  <th class="num">New</th>
                  <th class="num col-opt">Refr.</th>
                  <th class="num col-opt">Pend.</th>
                  <th class="num col-opt">Err.</th>
                  <th class="num col-opt">Dur.</th>
                  <th class="num">Started</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr>
                    <td>
                      <a href={`/companies/${r.company_slug}`}>
                        {nameBySlug.get(r.company_slug) ?? r.company_slug}
                      </a>
                      {r.error_message || r.truncation_reason ? (
                        <div
                          class="status-error-line"
                          title={r.error_message ?? r.truncation_reason ?? ""}
                        >
                          {r.error_message ?? r.truncation_reason}
                        </div>
                      ) : null}
                    </td>
                    <td class="col-opt">
                      <code>{r.trigger}</code>
                    </td>
                    <td>
                      <span class={`status-indicator ${statusClass(r.status)}`}>
                        <span class="status-dot" aria-hidden="true" />
                        {statusLabel(r.status)}
                        {r.truncated ? " (trunc)" : ""}
                      </span>
                    </td>
                    <td class="num col-opt">{r.seen_count}</td>
                    <td class="num">{r.us_count}</td>
                    <td class="num">{r.inserted_count}</td>
                    <td class="num col-opt">{r.refreshed_count || "—"}</td>
                    <td class="num col-opt">{r.pending_details_count || "—"}</td>
                    <td class="num col-opt">{r.detail_errors_count || "—"}</td>
                    <td class="num col-opt muted">{formatDuration(r.duration_ms)}</td>
                    <td class="num muted">{formatRelativeDate(r.started_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </Layout>
  );
};
