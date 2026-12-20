import type { CompanyConfig } from "../config/companies/schema.ts";
import { upsertExtractedJob } from "../db/jobs.ts";
import { createScrapeRun, finishScrapeRun } from "../db/runs.ts";
import { extractJobDeterministically } from "../extract/deterministic.ts";
import { getRawPayload } from "../storage/r2.ts";
import type { RawJobDetail } from "../types/domain.ts";
import type { AppEnv } from "../types/env.ts";

/**
 * Re-runs deterministic extraction from saved R2 raw payloads without
 * re-fetching external job boards.
 */
export async function reparseCompanyFromR2(
  env: AppEnv,
  company: CompanyConfig
): Promise<{ reparsed: number; skipped: number; failed: number }> {
  const runId = await createScrapeRun(env.DB, company.slug, "reparse");
  const rows = await env.DB.prepare(
    `SELECT id, external_id, title, source_url, apply_url, locations_text, r2_key, posted_at
     FROM jobs WHERE company_slug = ? AND status = 'active' AND r2_key IS NOT NULL`
  )
    .bind(company.slug)
    .all<{
      id: number;
      external_id: string;
      title: string;
      source_url: string;
      apply_url: string | null;
      locations_text: string;
      r2_key: string;
      posted_at: string | null;
    }>();

  let reparsed = 0;
  let skipped = 0;
  let failed = 0;
  const now = new Date().toISOString();

  for (const row of rows.results ?? []) {
    try {
      const payload = await getRawPayload(env.RAW_BUCKET, row.r2_key);
      if (!payload) {
        skipped++;
        continue;
      }

      const rawSummary = (payload.summary ?? {}) as Record<string, unknown>;
      const rawDetail = (payload.detail ?? {}) as Record<string, unknown>;
      const detailInfo = (rawDetail["jobPostingInfo"] ?? rawDetail) as Record<string, unknown>;

      const descriptionHtml =
        typeof rawSummary["content"] === "string"
          ? rawSummary["content"]
          : typeof rawDetail["content"] === "string"
            ? rawDetail["content"]
            : typeof rawSummary["descriptionHtml"] === "string"
              ? rawSummary["descriptionHtml"]
              : typeof detailInfo["jobDescription"] === "string"
                ? detailInfo["jobDescription"]
                : typeof rawDetail["ExternalDescriptionStr"] === "string"
                  ? rawDetail["ExternalDescriptionStr"]
                  : typeof rawDetail["description"] === "string"
                    ? rawDetail["description"]
                    : undefined;

      const descriptionText =
        typeof rawSummary["descriptionPlain"] === "string"
          ? rawSummary["descriptionPlain"]
          : typeof rawSummary["descriptionTeaser"] === "string"
            ? rawSummary["descriptionTeaser"]
            : typeof rawSummary["ShortDescriptionStr"] === "string"
              ? rawSummary["ShortDescriptionStr"]
              : undefined;

      const detail: RawJobDetail = {
        externalId: row.external_id,
        title: row.title,
        sourceUrl: row.source_url,
        applyUrl: row.apply_url ?? row.source_url,
        locationHints: row.locations_text ? row.locations_text.split(" • ") : [],
        postedAt: row.posted_at ?? undefined,
        descriptionHtml,
        descriptionText,
        raw: rawSummary,
        rawDetail,
      };

      const extracted = await extractJobDeterministically(detail);
      await upsertExtractedJob(env.DB, company.slug, company.name, extracted, row.r2_key, now);
      reparsed++;
    } catch {
      failed++;
    }
  }

  await finishScrapeRun(env.DB, runId, {
    status: failed > 0 && reparsed === 0 ? "failed" : "complete",
    seenCount: (rows.results ?? []).length,
    usCount: reparsed,
    insertedCount: 0,
    updatedCount: reparsed,
    unchangedCount: skipped,
    archivedCount: 0,
  });

  return { reparsed, skipped, failed };
}
