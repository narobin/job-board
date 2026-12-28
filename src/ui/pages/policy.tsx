import type { FC } from "hono/jsx";
import type { SiteMeta } from "../../shared/config.ts";
import { CONTENT_SIGNAL_POLICY, POLICY_CONTACT_EMAIL } from "../../shared/schemas/api.ts";
import { Layout } from "../layout.tsx";

interface PolicyPageProps {
  site: SiteMeta;
}

export const PolicyPage: FC<PolicyPageProps> = ({ site }) => {
  return (
    <Layout site={site} title="Usage & Agent Policy" width="read">
      <article>
        <header class="article-head">
          <h1>Usage &amp; Agent Policy</h1>
          <p class="article-sub">
            <span class="mono">Content-Signal: {CONTENT_SIGNAL_POLICY}</span>
          </p>
        </header>

        <section class="article-section">
          <h2>Personal Job-Search Assistants Welcome</h2>
          <p class="prose-text">
            {site.appName} is built to help candidates discover aerospace internships and
            early-career roles. Reading, filtering, summarizing, tracking feeds, and helping an
            individual search for or apply to jobs via personal AI assistants is explicitly allowed.
          </p>
        </section>

        <section class="article-section">
          <h2>AI Training &amp; Bulk Scraping Disallowed</h2>
          <p class="prose-text">
            Bulk scraping, mirroring, commercial redistribution, and collecting content from this
            site to train, fine-tune, or evaluate AI/ML models or build datasets are disallowed.
          </p>
        </section>

        <section class="article-section">
          <h2>Preferred Interfaces &amp; Etiquette</h2>
          <ul class="prose-text">
            <li>
              Use the read-only JSON API (<a href="/openapi.json">/openapi.json</a>), stateless MCP
              endpoint (<code>POST /mcp</code>), or syndication feeds (
              <a href="/jobs.atom">/jobs.atom</a>, <a href="/jobs.rss">/jobs.rss</a>) instead of
              scraping HTML pages.
            </li>
            <li>
              Review the agent guide at <a href="/llms.txt">/llms.txt</a> and crawler policy at{" "}
              <a href="/robots.txt">/robots.txt</a>.
            </li>
            <li>
              Use narrow query filters and bounded <code>limit</code> (1–100) rather than walking
              the entire catalog, and respect <code>Cache-Control</code> and{" "}
              <code>503 Retry-After</code> responses.
            </li>
            <li>
              Always check whether a posting is <code>active</code> or <code>archived</code>, and
              send candidates directly to the official employer link (
              <code>apply_url ?? source_url</code>).
            </li>
          </ul>
        </section>

        <section class="article-section">
          <h2>Data Provenance &amp; Contact</h2>
          <p class="prose-text">
            Job descriptions and application links belong to the respective employers;{" "}
            {site.appName} indexes public postings and links directly to the source. For policy
            questions or takedown requests, contact{" "}
            <a href={`mailto:${POLICY_CONTACT_EMAIL}`}>{POLICY_CONTACT_EMAIL}</a>.
          </p>
        </section>
      </article>
    </Layout>
  );
};
