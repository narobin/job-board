import type { AppConfig } from "../shared/config.ts";
import type { CompanyDirectoryRow } from "../shared/types/company.ts";
import type { CompanyRepo, RunRepo } from "../shared/types/deps.ts";
import type { ScrapeRunRow } from "../shared/types/runs.ts";

export interface GetSystemStatusDeps {
  config: AppConfig;
  companies: Pick<CompanyRepo, "listDirectory">;
  runs: Pick<RunRepo, "listRecent">;
}

export async function getSystemStatus(
  deps: GetSystemStatusDeps
): Promise<{ companies: CompanyDirectoryRow[]; runs: ScrapeRunRow[] }> {
  const [companies, runs] = await Promise.all([
    deps.companies.listDirectory(),
    deps.runs.listRecent(deps.config.db.recentRunsLimit),
  ]);
  return { companies, runs };
}
