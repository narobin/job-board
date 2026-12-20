import type { FC } from "hono/jsx";
import type { CompanyDirectoryRow } from "../db/companies.ts";
import type { ScrapeRunRow } from "../db/runs.ts";
import { formatRelativeDate } from "../utils/format.ts";
import { Layout } from "./layout.tsx";

interface StatusPageProps {
  companies: CompanyDirectoryRow[];
  runs: ScrapeRunRow[];
}

export const StatusPage: FC<StatusPageProps> = ({ companies, runs }) => {
  return (
    <Layout title="Scrape Status" activeNav="status">
      <section class="hero">
        <h1>Scrape Health (Read-Only)</h1>
        <p class="subtitle">
          Latest status for each configured adapter and recent ingestion runs.
        </p>
      </section>

      <section class="detail-section">
        <h2>Configured Employers</h2>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Company</th>
                <th>Adapter</th>
                <th>Enabled</th>
                <th>US Active</th>
                <th>Ohio</th>
                <th>Last Status</th>
                <th>Last Scraped</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((c) => (
                <tr>
                  <td>
                    <a href={`/companies/${c.slug}`}>{c.name}</a>
                  </td>
                  <td>
                    <code>{c.adapter_type}</code>
                  </td>
                  <td>{c.enabled ? "Yes" : "Paused"}</td>
                  <td>{c.active_count}</td>
                  <td>{c.ohio_count}</td>
                  <td>
                    <span
                      class={`badge ${
                        c.last_status === "complete"
                          ? "badge-oh"
                          : c.last_status === "failed"
                            ? "badge-warn"
                            : ""
                      }`}
                    >
                      {c.last_status ?? "pending"}
                    </span>
                  </td>
                  <td class="muted">{formatRelativeDate(c.last_scraped_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section class="detail-section">
        <h2>Recent Runs</h2>
        {runs.length === 0 ? (
          <p class="muted">No scrape runs recorded yet.</p>
        ) : (
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Company</th>
                  <th>Trigger</th>
                  <th>Status</th>
                  <th>Seen</th>
                  <th>US</th>
                  <th>New</th>
                  <th>Upd</th>
                  <th>Unchg</th>
                  <th>Arch</th>
                  <th>Started</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr>
                    <td>#{r.id}</td>
                    <td>{r.company_slug}</td>
                    <td>
                      <code>{r.trigger}</code>
                    </td>
                    <td>
                      <span
                        class={`badge ${
                          r.status === "complete"
                            ? "badge-oh"
                            : r.status === "failed"
                              ? "badge-warn"
                              : ""
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td>{r.seen_count}</td>
                    <td>{r.us_count}</td>
                    <td>{r.inserted_count}</td>
                    <td>{r.updated_count}</td>
                    <td>{r.unchanged_count}</td>
                    <td>{r.archived_count}</td>
                    <td class="muted">{formatRelativeDate(r.started_at)}</td>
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
