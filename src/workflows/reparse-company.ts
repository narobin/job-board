import type { AppConfig } from "../shared/config.ts";
import type { CompanyConfig } from "../shared/types/company.ts";
import type {
  AtsClient,
  Clock,
  ConcurrencyRunner,
  JobReadRepo,
  JobWriteRepo,
  RawPayloadStore,
  RunRepo,
} from "../shared/types/deps.ts";
import { extractJobDeterministically } from "../steps/extract/job.ts";
import {
  buildDetailFromStoredPayload,
  mergePreservedProvenance,
} from "../steps/reparse/payload.ts";

export interface ReparseCompanyDeps {
  config: Pick<AppConfig["ingest"], "reparseConcurrency" | "defaultUiRoleFilter">;
  jobsRead: Pick<JobReadRepo, "listReparseCandidates">;
  jobsWrite: Pick<
    JobWriteRepo,
    "upsertExtracted" | "recordCompanyLocations" | "refreshCompanyRollups"
  >;
  runs: Pick<RunRepo, "create" | "finish">;
  rawStore: Pick<RawPayloadStore, "get">;
  ats: AtsClient;
  clock: Clock;
  runWithConcurrency: ConcurrencyRunner;
}

export async function reparseCompanyFromR2(
  deps: ReparseCompanyDeps,
  company: CompanyConfig
): Promise<{ reparsed: number; skipped: number; failed: number }> {
  const nowIso = deps.clock.nowIso();
  const runId = await deps.runs.create(company.slug, "reparse", nowIso);
  const candidates = await deps.jobsRead.listReparseCandidates(company.slug);

  let reparsed = 0;
  let skipped = 0;
  let failed = 0;
  const locationIdCache = new Map<string, number>();
  const seenLocationIds = new Set<number>();

  await deps.runWithConcurrency(candidates, deps.config.reparseConcurrency, async (row) => {
    try {
      const payload = await deps.rawStore.get(row.r2_key);
      if (!payload) {
        skipped++;
        return;
      }

      const detail = buildDetailFromStoredPayload(deps.ats, company, row, payload);
      if (!detail) {
        skipped++;
        return;
      }

      const extracted = await extractJobDeterministically(detail, deps.config.defaultUiRoleFilter);
      mergePreservedProvenance(extracted, row.extraction_meta_json, row);

      const { locationIds } = await deps.jobsWrite.upsertExtracted({
        companySlug: company.slug,
        companyName: company.name,
        job: extracted,
        r2Key: row.r2_key,
        seenAt: nowIso,
        existingId: row.id,
        locationIdCache,
      });
      for (const locId of locationIds) seenLocationIds.add(locId);
      reparsed++;
    } catch {
      failed++;
    }
  });

  if (reparsed > 0) {
    await deps.jobsWrite.recordCompanyLocations(company.slug, [...seenLocationIds], nowIso);
    await deps.jobsWrite.refreshCompanyRollups(company.slug, nowIso);
  }

  await deps.runs.finish(
    runId,
    {
      status: failed > 0 && reparsed === 0 ? "failed" : "complete",
      seenCount: candidates.length,
      usCount: reparsed,
      insertedCount: 0,
      updatedCount: reparsed,
      unchangedCount: skipped,
      archivedCount: 0,
    },
    deps.clock.nowIso()
  );

  return { reparsed, skipped, failed };
}
