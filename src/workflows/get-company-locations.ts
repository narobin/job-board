import type { CompanyLocationRow } from "../shared/types/company.ts";
import type { CompanyRepo } from "../shared/types/deps.ts";

export interface GetCompanyLocationsDeps {
  companies: Pick<CompanyRepo, "listLocations">;
}

export async function getCompanyLocations(
  deps: GetCompanyLocationsDeps,
  slug: string,
  stateParam?: string
): Promise<CompanyLocationRow[]> {
  const all = await deps.companies.listLocations(slug);
  const ohioOnly = stateParam?.toUpperCase() === "OH";
  return ohioOnly ? all.filter((l) => l.state === "OH") : all;
}
