import { APP_CONFIG } from "../config/app.config.ts";
import { err, ok, type Result } from "../shared/errors.ts";
import type { CompanyDirectoryRow, CompanyLocationRow } from "../shared/types/company.ts";
import type { CompanyRepo, JobReadRepo } from "../shared/types/deps.ts";
import type { JobListItem } from "../shared/types/domain.ts";
import { resolveCompanyTab, type CompanyTab } from "../steps/queries/filters.ts";

export interface GetCompanyProfileDeps {
  companies: Pick<CompanyRepo, "getDirectoryRow" | "listLocations">;
  jobsRead: Pick<JobReadRepo, "search">;
}

export interface CompanyProfileData {
  company: CompanyDirectoryRow;
  locations: CompanyLocationRow[];
  jobs: JobListItem[];
  tab: CompanyTab;
}

export async function getCompanyProfile(
  deps: GetCompanyProfileDeps,
  slug: string,
  tabParam: string | undefined
): Promise<Result<CompanyProfileData, "not_found">> {
  const [company, locations] = await Promise.all([
    deps.companies.getDirectoryRow(slug),
    deps.companies.listLocations(slug),
  ]);
  if (!company) return err("not_found");

  const tab = resolveCompanyTab(tabParam);
  const jobsRes = await deps.jobsRead.search({
    company: slug,
    roleTypes: tab === "intern" ? [...APP_CONFIG.ingest.defaultUiRoleFilter] : undefined,
    allRoles: tab !== "intern",
    state: tab === "ohio" ? "OH" : undefined,
    pageSize: APP_CONFIG.db.companyProfilePageSize,
    sort: "newest",
  });

  return ok({ company, locations, jobs: jobsRes.items, tab });
}
