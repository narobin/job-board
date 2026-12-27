import type { CompanyDirectoryRow } from "../shared/types/company.ts";
import type { CompanyRepo } from "../shared/types/deps.ts";

export interface ListCompaniesDeps {
  companies: Pick<CompanyRepo, "listDirectory" | "listAllSectors">;
}

export async function listCompanies(
  deps: ListCompaniesDeps,
  query: { q?: string | undefined; sector?: string | undefined }
): Promise<CompanyDirectoryRow[]> {
  return deps.companies.listDirectory(query);
}

export async function listCompaniesPage(
  deps: ListCompaniesDeps,
  query: { q?: string | undefined; sector?: string | undefined }
): Promise<{ companies: CompanyDirectoryRow[]; allSectors: string[] }> {
  const [companies, allSectors] = await Promise.all([
    deps.companies.listDirectory(query),
    deps.companies.listAllSectors(),
  ]);
  return { companies, allSectors };
}
