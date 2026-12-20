import type { CompanyConfig } from "../config/companies/schema.ts";
import { upsertExtractedJob } from "../db/jobs.ts";
import { createScrapeRun, finishScrapeRun } from "../db/runs.ts";
import { extractJobDeterministically } from "../extract/deterministic.ts";
import { getRawPayload } from "../storage/r2.ts";
import type { PayPeriod, RawJobDetail } from "../types/domain.ts";
import type { AppEnv } from "../types/env.ts";

function mapPayPeriod(raw: unknown): PayPeriod {
  if (typeof raw !== "string") return "unspecified";
  const v = raw.toLowerCase();
  if (v.includes("hour")) return "hourly";
  if (v.includes("month")) return "monthly";
  if (v.includes("year") || v.includes("ann")) return "annual";
  return "unspecified";
}

function asString(val: unknown): string | undefined {
  return typeof val === "string" && val.trim().length > 0 ? val : undefined;
}

function asNumber(val: unknown): number | undefined {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const parsed = Number.parseFloat(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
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
      const jsonLd = (rawDetail["jsonLd"] ?? (rawDetail["@type"] === "JobPosting" ? rawDetail : undefined)) as
        | Record<string, unknown>
        | undefined;
      const eightfoldData = (rawDetail["data"] ?? undefined) as Record<string, unknown> | undefined;

      const descriptionHtml =
        asString(rawSummary["content"]) ??
        asString(rawDetail["content"]) ??
        asString(rawSummary["descriptionHtml"]) ??
        asString(detailInfo["jobDescription"]) ??
        asString(rawDetail["ExternalDescriptionStr"]) ??
        asString(eightfoldData?.["jobDescription"]) ??
        asString(jsonLd?.["description"]) ??
        asString(rawDetail["description"]);

      const qualificationsHtml =
        asString(rawDetail["ExternalQualificationsStr"]) ??
        asString(jsonLd?.["qualifications"]);

      const mlSkills = Array.isArray(rawSummary["ml_skills"])
        ? rawSummary["ml_skills"].filter((s): s is string => typeof s === "string")
        : [];
      const teaser = asString(rawSummary["descriptionTeaser"]);
      const skillsNote = mlSkills.length > 0 ? `\n\nSkills: ${mlSkills.join(", ")}` : "";

      const descriptionText = descriptionHtml
        ? undefined
        : asString(rawSummary["descriptionPlain"]) ??
          (teaser ? `${teaser}${skillsNote}`.trim() : undefined) ??
          asString(rawSummary["ShortDescriptionStr"]);

      const rawCats = rawSummary["categories"] as Record<string, unknown> | undefined;
      const rawDepts = rawSummary["departments"] as Array<{ name?: string }> | undefined;
      const department =
        row.department ??
        asString(rawSummary["department"]) ??
        asString(rawSummary["team"]) ??
        asString(rawSummary["category"]) ??
        asString(rawSummary["JobFamily"]) ??
        asString(rawCats?.["department"]) ??
        asString(rawDepts?.[0]?.name);

      const empRaw = jsonLd?.["employmentType"];
      const employmentType =
        asString(detailInfo["timeType"]) ??
        asString(rawDetail["JobSchedule"]) ??
        asString(rawSummary["JobSchedule"]) ??
        asString(rawSummary["employmentType"]) ??
        asString(rawSummary["timeType"]) ??
        asString(rawSummary["type"]) ??
        asString(rawCats?.["commitment"]) ??
        (Array.isArray(empRaw) ? empRaw.join(", ") : asString(empRaw));

      const workModeHint =
        asString(detailInfo["remoteType"]) ??
        asString(rawSummary["workplaceType"]) ??
        asString(rawSummary["WorkplaceType"]) ??
        asString(rawSummary["workLocation"]) ??
        asString(rawSummary["workLocationOption"]) ??
        (rawSummary["isRemote"] === true ? "remote" : undefined) ??
        (jsonLd?.["jobLocationType"] === "TELECOMMUTE" ? "remote" : undefined);

      // Recover ATS compensation when present (Ashby, JSON-LD, USAJobs).
      const ashbyComp = (
        rawSummary["compensation"] as
          | { summaryComponents?: Array<Record<string, unknown>> }
          | undefined
      )?.summaryComponents?.[0];
      const jsonLdSalary = jsonLd?.["baseSalary"] as
        | { currency?: string; value?: Record<string, unknown> }
        | undefined;
      const usaPay = (
        rawSummary["PositionRemuneration"] as Array<Record<string, unknown>> | undefined
      )?.[0];

      const payMin =
        asNumber(ashbyComp?.["minValue"]) ??
        asNumber(jsonLdSalary?.value?.["minValue"]) ??
        asNumber(jsonLdSalary?.value?.["value"]) ??
        asNumber(usaPay?.["MinimumRange"]);
      const payMax =
        asNumber(ashbyComp?.["maxValue"]) ??
        asNumber(jsonLdSalary?.value?.["maxValue"]) ??
        asNumber(jsonLdSalary?.value?.["value"]) ??
        asNumber(usaPay?.["MaximumRange"]);
      const payCurrency =
        asString(ashbyComp?.["currencyCode"]) ??
        asString(jsonLdSalary?.currency) ??
        (usaPay ? "USD" : undefined);
      const payPeriod = mapPayPeriod(
        ashbyComp?.["interval"] ?? jsonLdSalary?.value?.["unitText"] ?? usaPay?.["RateIntervalCode"]
      );

      let wasPending = false;
      try {
        const meta = JSON.parse(row.extraction_meta_json || "{}") as Record<string, unknown>;
        wasPending = meta["detailPending"] === true;
      } catch {
        wasPending = false;
      }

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
