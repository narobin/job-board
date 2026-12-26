import type { CompanyConfig } from "../config/companies/schema.ts";
import { upsertExtractedJob } from "../db/jobs.ts";
import { createScrapeRun, finishScrapeRun } from "../db/runs.ts";
import { extractJobDeterministically } from "../extract/deterministic.ts";
import { forEachWithConcurrency } from "../scrapers/http.ts";
import { getRawPayload } from "../storage/r2.ts";
import type { PayPeriod, RawJobDetail } from "../types/domain.ts";
import type { AppEnv } from "../types/env.ts";
import {
  asFiniteNumber,
  asNonEmptyString,
  asRecord,
  isRecord,
  parseJsonRecord,
} from "../utils/json.ts";

function mapPayPeriod(raw: unknown): PayPeriod {
  if (typeof raw !== "string") return "unspecified";
  const v = raw.toLowerCase();
  if (v.includes("hour")) return "hourly";
  if (v.includes("month")) return "monthly";
  if (v.includes("year") || v.includes("ann")) return "annual";
  return "unspecified";
}

/**
 * Re-runs deterministic extraction from saved R2 raw payloads without
 * re-fetching external job boards, preserving ATS-provided metadata.
 */
export async function reparseCompanyFromR2(
  env: AppEnv,
  company: CompanyConfig
): Promise<{ reparsed: number; skipped: number; failed: number }> {
  const runId = await createScrapeRun(env.DB, company.slug, "reparse");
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

  await forEachWithConcurrency(rows.results, 6, async (row) => {
    try {
      const payload = await getRawPayload(env.RAW_BUCKET, row.r2_key);
      if (!payload) {
        skipped++;
        return;
      }

      const rawSummary = asRecord(payload.summary);
      const rawDetail = asRecord(payload.detail);
      const detailInfo = isRecord(rawDetail["jobPostingInfo"])
        ? rawDetail["jobPostingInfo"]
        : rawDetail;
      const jsonLd = isRecord(rawDetail["jsonLd"])
        ? rawDetail["jsonLd"]
        : rawDetail["@type"] === "JobPosting"
          ? rawDetail
          : undefined;
      const eightfoldData = isRecord(rawDetail["data"]) ? rawDetail["data"] : undefined;

      const descriptionHtml =
        asNonEmptyString(rawSummary["content"]) ??
        asNonEmptyString(rawDetail["content"]) ??
        asNonEmptyString(rawSummary["descriptionHtml"]) ??
        asNonEmptyString(detailInfo["jobDescription"]) ??
        asNonEmptyString(rawDetail["ExternalDescriptionStr"]) ??
        asNonEmptyString(eightfoldData?.["jobDescription"]) ??
        asNonEmptyString(jsonLd?.["description"]) ??
        asNonEmptyString(rawDetail["description"]);

      const qualificationsHtml =
        asNonEmptyString(rawDetail["ExternalQualificationsStr"]) ??
        asNonEmptyString(jsonLd?.["qualifications"]);

      const mlSkills = Array.isArray(rawSummary["ml_skills"])
        ? rawSummary["ml_skills"].filter((s): s is string => typeof s === "string")
        : [];
      const teaser = asNonEmptyString(rawSummary["descriptionTeaser"]);
      const skillsNote = mlSkills.length > 0 ? `\n\nSkills: ${mlSkills.join(", ")}` : "";

      const descriptionText = descriptionHtml
        ? undefined
        : (asNonEmptyString(rawSummary["descriptionPlain"]) ??
          (teaser ? `${teaser}${skillsNote}`.trim() : undefined) ??
          asNonEmptyString(rawSummary["ShortDescriptionStr"]));

      const rawCats = isRecord(rawSummary["categories"]) ? rawSummary["categories"] : undefined;
      const rawDepts = Array.isArray(rawSummary["departments"])
        ? rawSummary["departments"]
        : undefined;
      const firstDept = isRecord(rawDepts?.[0]) ? rawDepts[0] : undefined;
      const department =
        row.department ??
        asNonEmptyString(rawSummary["department"]) ??
        asNonEmptyString(rawSummary["team"]) ??
        asNonEmptyString(rawSummary["category"]) ??
        asNonEmptyString(rawSummary["JobFamily"]) ??
        asNonEmptyString(rawCats?.["department"]) ??
        asNonEmptyString(firstDept?.["name"]);

      const empRaw = jsonLd?.["employmentType"];
      const employmentType =
        asNonEmptyString(detailInfo["timeType"]) ??
        asNonEmptyString(rawDetail["JobSchedule"]) ??
        asNonEmptyString(rawSummary["JobSchedule"]) ??
        asNonEmptyString(rawSummary["employmentType"]) ??
        asNonEmptyString(rawSummary["timeType"]) ??
        asNonEmptyString(rawSummary["type"]) ??
        asNonEmptyString(rawCats?.["commitment"]) ??
        (Array.isArray(empRaw)
          ? empRaw.filter((e): e is string => typeof e === "string").join(", ")
          : asNonEmptyString(empRaw));

      const workModeHint =
        asNonEmptyString(detailInfo["remoteType"]) ??
        asNonEmptyString(rawSummary["workplaceType"]) ??
        asNonEmptyString(rawSummary["WorkplaceType"]) ??
        asNonEmptyString(rawSummary["workLocation"]) ??
        asNonEmptyString(rawSummary["workLocationOption"]) ??
        (rawSummary["isRemote"] === true ? "remote" : undefined) ??
        (jsonLd?.["jobLocationType"] === "TELECOMMUTE" ? "remote" : undefined);

      const compensation = isRecord(rawSummary["compensation"])
        ? rawSummary["compensation"]
        : undefined;
      const summaryComponents = Array.isArray(compensation?.["summaryComponents"])
        ? compensation["summaryComponents"]
        : undefined;
      const ashbyComp = isRecord(summaryComponents?.[0]) ? summaryComponents[0] : undefined;
      const jsonLdSalary = isRecord(jsonLd?.["baseSalary"]) ? jsonLd["baseSalary"] : undefined;
      const jsonLdSalaryVal = isRecord(jsonLdSalary?.["value"]) ? jsonLdSalary["value"] : undefined;
      const positionRemun = Array.isArray(rawSummary["PositionRemuneration"])
        ? rawSummary["PositionRemuneration"]
        : undefined;
      const usaPay = isRecord(positionRemun?.[0]) ? positionRemun[0] : undefined;

      const payMin =
        asFiniteNumber(ashbyComp?.["minValue"]) ??
        asFiniteNumber(jsonLdSalaryVal?.["minValue"]) ??
        asFiniteNumber(jsonLdSalaryVal?.["value"]) ??
        asFiniteNumber(usaPay?.["MinimumRange"]);
      const payMax =
        asFiniteNumber(ashbyComp?.["maxValue"]) ??
        asFiniteNumber(jsonLdSalaryVal?.["maxValue"]) ??
        asFiniteNumber(jsonLdSalaryVal?.["value"]) ??
        asFiniteNumber(usaPay?.["MaximumRange"]);
      const payCurrency =
        asNonEmptyString(ashbyComp?.["currencyCode"]) ??
        asNonEmptyString(jsonLdSalary?.["currency"]) ??
        (usaPay ? "USD" : undefined);
      const payPeriod = mapPayPeriod(
        ashbyComp?.["interval"] ?? jsonLdSalaryVal?.["unitText"] ?? usaPay?.["RateIntervalCode"]
      );

      const meta = parseJsonRecord(row.extraction_meta_json);
      const wasPending = meta["detailPending"] === true;

      const detail: RawJobDetail = {
        externalId: row.external_id,
        title: row.title,
        department,
        sourceUrl: row.source_url,
        applyUrl: row.apply_url ?? row.source_url,
        locationHints: row.locations_text ? row.locations_text.split(" • ") : [],
        postedAt: row.posted_at ?? undefined,
        expiresAt: row.expires_at ?? undefined,
        employmentType,
        workModeHint,
        descriptionHtml,
        descriptionText,
        qualificationsHtml,
        payMin,
        payMax,
        payCurrency,
        payPeriod,
        raw: rawSummary,
        rawDetail,
      };

      const extracted = await extractJobDeterministically(detail);
      if (wasPending) {
        (extracted.provenance as Record<string, unknown>)["detailPending"] = true;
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
