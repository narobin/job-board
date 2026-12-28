import { Hono } from "hono";
import { createQueryDeps, type WorkerEnv } from "../entry/deps.ts";
import { CompaniesDirectoryPage, CompanyProfilePage } from "../ui/pages/companies.tsx";
import { JobDetailPage } from "../ui/pages/job-detail.tsx";
import { PolicyPage } from "../ui/pages/policy.tsx";
import { SearchPage } from "../ui/pages/search.tsx";
import { StatusPage } from "../ui/pages/status.tsx";
import { getCompanyProfile } from "../workflows/get-company-profile.ts";
import { getJobDetail } from "../workflows/get-job-detail.ts";
import { getSystemStatus } from "../workflows/get-system-status.ts";
import { listCompaniesPage } from "../workflows/list-companies.ts";
import { searchJobsPage } from "../workflows/search-jobs.ts";
import { setCacheControl } from "./cache.ts";

export const pageRoutes = new Hono<{ Bindings: WorkerEnv }>();

pageRoutes.get("/", async (c) => {
  const deps = createQueryDeps(c.env);
  const url = new URL(c.req.url);
  const { result, filters, facets } = await searchJobsPage(deps, url);
  setCacheControl(c, deps.config.cache.feedControl);
  return c.html(
    <SearchPage
      site={deps.config}
      defaultUiRoleFilter={deps.config.ingest.defaultUiRoleFilter}
      url={url}
      filters={filters}
      items={result.items}
      total={result.total}
      page={result.page}
      pageSize={result.pageSize}
      facets={facets}
    />
  );
});

pageRoutes.get("/jobs/:id", async (c) => {
  const deps = createQueryDeps(c.env);
  const outcome = await getJobDetail(deps, c.req.param("id"));
  if (!outcome.ok) {
    return outcome.error === "invalid_id"
      ? c.text("Invalid job ID", 400)
      : c.text("Posting not found", 404);
  }
  setCacheControl(c, deps.config.cache.detailControl);
  return c.html(
    <JobDetailPage
      site={deps.config}
      url={new URL(c.req.url)}
      detailDescriptionMaxChars={deps.config.ui.detailDescriptionMaxChars}
      job={outcome.value}
    />
  );
});

pageRoutes.get("/companies", async (c) => {
  const deps = createQueryDeps(c.env);
  const q = c.req.query("q");
  const sector = c.req.query("sector");
  const { companies, allSectors } = await listCompaniesPage(deps, { q, sector });
  setCacheControl(c, deps.config.cache.feedControl);
  return c.html(
    <CompaniesDirectoryPage
      site={deps.config}
      url={new URL(c.req.url)}
      companies={companies}
      allSectors={allSectors}
      q={q}
      sector={sector}
    />
  );
});

pageRoutes.get("/companies/:slug", async (c) => {
  const deps = createQueryDeps(c.env);
  const outcome = await getCompanyProfile(deps, c.req.param("slug"), c.req.query("tab"));
  if (!outcome.ok) return c.text("Company not found", 404);

  const { company, jobs, locations, tab } = outcome.value;
  setCacheControl(c, deps.config.cache.feedControl);
  return c.html(
    <CompanyProfilePage
      site={deps.config}
      url={new URL(c.req.url)}
      defaultUiRoleFilter={deps.config.ingest.defaultUiRoleFilter}
      company={company}
      jobs={jobs}
      locations={locations}
      tab={tab}
    />
  );
});

pageRoutes.get("/status", async (c) => {
  const deps = createQueryDeps(c.env);
  const { companies, runs } = await getSystemStatus(deps);
  setCacheControl(c, deps.config.cache.statusControl);
  return c.html(
    <StatusPage site={deps.config} url={new URL(c.req.url)} companies={companies} runs={runs} />
  );
});

pageRoutes.get("/policy", (c) => {
  const deps = createQueryDeps(c.env);
  setCacheControl(c, deps.config.cache.detailControl);
  return c.html(<PolicyPage site={deps.config} />);
});
