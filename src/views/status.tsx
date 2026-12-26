import type { FC } from "hono/jsx";
import type { CompanyDirectoryRow } from "../db/companies.ts";
import type { ScrapeRunRow } from "../db/runs.ts";
import { formatRelativeDate } from "../utils/format.ts";
import { Layout } from "./layout.tsx";

interface StatusPageProps {
  companies: CompanyDirectoryRow[];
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

export const StatusPage: FC<StatusPageProps> = ({ companies, runs }) => {
  const nameBySlug = new Map(companies.map((c) => [c.slug, c.name]));

  return (
    <Layout title="Scrape Status" activeNav="status" width="wide">
      <div class="page-head">
        <h1>Scrape Status</h1>
        <p class="page-kicker">Read-only adapter health and recent ingestion runs</p>
      </div>

      <section class="status-section">
        <h2>Configured Employers ({companies.length})</h2>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Company</th>
                <th class="col-opt">Adapter</th>
                <th class="col-opt">State</th>
                <th class="num">US</th>
                <th class="num">Ohio</th>
                <th>Status</th>
                <th class="num">Last run</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((c) => (
                <tr>
                  <td>
                    <a href={`/companies/${c.slug}`}>{c.name}</a>
                  </td>
                  <td class="col-opt">
                    <code>{c.adapter_type}</code>
                  </td>
                  <td class="col-opt muted">{c.enabled ? "enabled" : "paused"}</td>
                  <td class="num">{c.active_count}</td>
                  <td class="num">{c.ohio_count}</td>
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
                  <th class="num col-opt">Updated</th>
                  <th class="num col-opt">Unchanged</th>
                  <th class="num col-opt">Archived</th>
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
                    </td>
                    <td class="col-opt">
                      <code>{r.trigger}</code>
                    </td>
                    <td>
                      <span class={`status-indicator ${statusClass(r.status)}`}>
                        <span class="status-dot" aria-hidden="true" />
                        {statusLabel(r.status)}
                      </span>
                    </td>
                    <td class="num col-opt">{r.seen_count}</td>
                    <td class="num">{r.us_count}</td>
                    <td class="num">{r.inserted_count}</td>
                    <td class="num col-opt">{r.updated_count}</td>
                    <td class="num col-opt">{r.unchanged_count}</td>
                    <td class="num col-opt">{r.archived_count}</td>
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
