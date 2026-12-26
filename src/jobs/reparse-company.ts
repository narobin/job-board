import { APP_CONFIG } from "../config/app.config.ts";
import type { CompanyConfig } from "../types/company.ts";
import { upsertExtractedJob } from "../db/jobs.ts";
import { createScrapeRun, finishScrapeRun } from "../db/runs.ts";
import { extractJobDeterministically } from "../extract/deterministic.ts";
import { forEachWithConcurrency } from "../scrapers/http.ts";
import { getAdapter } from "../scrapers/registry.ts";
import { getRawPayload } from "../storage/r2.ts";
import type { RawJobDetail, RawJobSummary } from "../types/domain.ts";
import type { AppEnv } from "../types/env.ts";
import { asRecord, parseJsonRecord } from "../utils/json.ts";

/**
 * Re-runs deterministic extraction from saved R2 raw payloads without
 * re-fetching external job boards, delegating format normalization to each adapter.
 */
export async function reparseCompanyFromR2(
  env: AppEnv,
  company: CompanyConfig
): Promise<{ reparsed: number; skipped: number; failed: number }> {
  const runId = await createScrapeRun(env.DB, company.slug, "reparse");
  const adapter = getAdapter(company.adapter.type);
  const rows = await env.DB.prepare(
    `SELECT id, external_id, title, department, source_url, apply_url, locations_text,
            r2_key, posted_at, expires_at, extraction_meta_json
     FROM jobs WHERE company_slug = ? AND status = 'active' AND r2_key IS NOT NULL`
  )
    .bind(company.slug)
    .all<{
      id: number;
      external_id: string;
      title: string;
      department: string | null;
      source_url: string;
      apply_url: string | null;
      locations_text: string;
      r2_key: string;
      posted_at: string | null;
      expires_at: string | null;
      extraction_meta_json: string;
    }>();

  let reparsed = 0;
  let skipped = 0;
  let failed = 0;
  const now = new Date().toISOString();
  const locationIdCache = new Map<string, number>();

  await forEachWithConcurrency(rows.results, APP_CONFIG.ingest.reparseConcurrency, async (row) => {
    try {
      const payload = await getRawPayload(env.RAW_BUCKET, row.r2_key);
      if (!payload) {
        skipped++;
        return;
      }

      const rawSummary = asRecord(payload.summary);
      const rawDetail = asRecord(payload.detail);
      if (rawSummary["truncated"] === true || rawDetail["truncated"] === true) {
        skipped++;
        return;
      }

      const baseSummary: RawJobSummary = {
        externalId: row.external_id,
        title: row.title,
        department: row.department ?? undefined,
        sourceUrl: row.source_url,
        applyUrl: row.apply_url ?? row.source_url,
        locationHints: row.locations_text ? row.locations_text.split(" • ") : [],
        postedAt: row.posted_at ?? undefined,
        expiresAt: row.expires_at ?? undefined,
        raw: rawSummary,
      };

      const detail: RawJobDetail = adapter.parseRawPayload(baseSummary, rawSummary, rawDetail);

      const meta = parseJsonRecord(row.extraction_meta_json);
      const wasPending = meta["detailPending"] === true;

      const extracted = await extractJobDeterministically(detail);
      const outMeta = extracted.provenance as Record<string, unknown>;
      if (wasPending) outMeta["detailPending"] = true;
      for (const key of [
        "detailGone",
        "detailAttempts",
        "detailFetchedAt",
        "sourceUpdatedAt",
        "rawFp",
      ]) {
        if (meta[key] !== undefined) outMeta[key] = meta[key];
      }
      await upsertExtractedJob(env.DB, company.slug, company.name, extracted, row.r2_key, now, {
        existingId: row.id,
        locationIdCache,
      });
      reparsed++;
    } catch {
      failed++;
    }
  });

  await finishScrapeRun(env.DB, runId, {
    status: failed > 0 && reparsed === 0 ? "failed" : "complete",
    seenCount: rows.results.length,
    usCount: reparsed,
    insertedCount: 0,
    updatedCount: reparsed,
    unchangedCount: skipped,
    archivedCount: 0,
  });

  return { reparsed, skipped, failed };
}
