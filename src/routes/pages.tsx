import { Hono } from "hono";
import { createQueryDeps, type WorkerEnv } from "../entry/deps.ts";
import { CompaniesDirectoryPage, CompanyProfilePage } from "../ui/pages/companies.tsx";
import { JobDetailPage } from "../ui/pages/job-detail.tsx";
import { SearchPage } from "../ui/pages/search.tsx";
import { StatusPage } from "../ui/pages/status.tsx";
import { getCompanyProfile } from "../workflows/get-company-profile.ts";
import { getJobDetail } from "../workflows/get-job-detail.ts";
import { getSystemStatus } from "../workflows/get-system-status.ts";
import { listCompaniesPage } from "../workflows/list-companies.ts";
import { searchJobsPage } from "../workflows/search-jobs.ts";
import {
  CACHE_CONTROL_DETAIL,
  CACHE_CONTROL_FEED,
  CACHE_CONTROL_STATUS,
  setCacheControl,
} from "./cache.ts";

export const pageRoutes = new Hono<{ Bindings: WorkerEnv }>();

pageRoutes.get("/", async (c) => {
  const url = new URL(c.req.url);
  const { result, filters, facets } = await searchJobsPage(createQueryDeps(c.env), url);
  setCacheControl(c, CACHE_CONTROL_FEED);
  return c.html(
    <SearchPage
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
  const outcome = await getJobDetail(createQueryDeps(c.env), c.req.param("id"));
  if (!outcome.ok) {
    return outcome.error === "invalid_id"
      ? c.text("Invalid job ID", 400)
      : c.text("Posting not found", 404);
  }
  setCacheControl(c, CACHE_CONTROL_DETAIL);
  return c.html(<JobDetailPage job={outcome.value} />);
});

pageRoutes.get("/companies", async (c) => {
  const q = c.req.query("q");
  const sector = c.req.query("sector");
  const { companies, allSectors } = await listCompaniesPage(createQueryDeps(c.env), { q, sector });
  setCacheControl(c, CACHE_CONTROL_FEED);
  return c.html(
    <CompaniesDirectoryPage companies={companies} allSectors={allSectors} q={q} sector={sector} />
  );
});

pageRoutes.get("/companies/:slug", async (c) => {
  const outcome = await getCompanyProfile(
    createQueryDeps(c.env),
    c.req.param("slug"),
    c.req.query("tab")
  );
  if (!outcome.ok) return c.text("Company not found", 404);

  const { company, jobs, locations, tab } = outcome.value;
  setCacheControl(c, CACHE_CONTROL_FEED);
  return c.html(
    <CompanyProfilePage company={company} jobs={jobs} locations={locations} tab={tab} />
  );
});

pageRoutes.get("/status", async (c) => {
  const { companies, runs } = await getSystemStatus(createQueryDeps(c.env));
  setCacheControl(c, CACHE_CONTROL_STATUS);
  return c.html(<StatusPage companies={companies} runs={runs} />);
});
