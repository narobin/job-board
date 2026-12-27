import { err, ok, type Result } from "../shared/errors.ts";
import type { JobReadRepo } from "../shared/types/deps.ts";
import type { JobDetailRecord } from "../shared/types/domain.ts";

export interface GetJobDetailDeps {
  jobsRead: Pick<JobReadRepo, "getDetailById">;
}

export async function getJobDetail(
  deps: GetJobDetailDeps,
  rawId: string
): Promise<Result<JobDetailRecord, "invalid_id" | "not_found">> {
  const id = Number.parseInt(rawId, 10);
  if (!Number.isFinite(id) || id <= 0) {
    return err("invalid_id");
  }
  const job = await deps.jobsRead.getDetailById(id);
  if (!job) {
    return err("not_found");
  }
  return ok(job);
}
