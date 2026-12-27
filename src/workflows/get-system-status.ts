import { APP_CONFIG } from "../config/app.config.ts";
import type { CompanyDirectoryRow } from "../shared/types/company.ts";
import type { CompanyRepo, RunRepo } from "../shared/types/deps.ts";
import type { ScrapeRunRow } from "../shared/types/runs.ts";

export interface GetSystemStatusDeps {
  companies: Pick<CompanyRepo, "listDirectory">;
  runs: Pick<RunRepo, "listRecent">;
}

export async function getSystemStatus(
  deps: GetSystemStatusDeps
): Promise<{ companies: CompanyDirectoryRow[]; runs: ScrapeRunRow[] }> {
  const [companies, runs] = await Promise.all([
    deps.companies.listDirectory(),
    deps.runs.listRecent(APP_CONFIG.db.recentRunsLimit),
  ]);
  return { companies, runs };
}
