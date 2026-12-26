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

function collectLocationHints(
  fallbackLocationsText: string,
  rawSummary: Record<string, unknown>,
  rawDetail: Record<string, unknown>,
  detailInfo: Record<string, unknown>,
  jsonLd: Record<string, unknown> | undefined,
  eightfoldData: Record<string, unknown> | undefined
): string[] {
  const hints = new Set<string>();
  const add = (val: unknown) => {
    const s = asNonEmptyString(val);
    if (s) hints.add(s);
  };
  const addArray = (val: unknown) => {
    if (!Array.isArray(val)) return;
    for (const item of val) {
      if (typeof item === "string") add(item);
      else if (isRecord(item)) add(item["Name"] ?? item["LocationName"] ?? item["location"]);
    }
  };

  add(detailInfo["location"]);
  addArray(detailInfo["additionalLocations"]);
  add(rawSummary["PrimaryLocation"]);
  addArray(rawSummary["secondaryLocations"]);
  addArray(rawSummary["PositionLocation"]);
  add(rawSummary["PositionLocationDisplay"]);
  addArray(eightfoldData?.["standardizedLocations"]);
  addArray(eightfoldData?.["locations"]);
  addArray(rawSummary["standardizedLocations"]);
  addArray(rawSummary["locations"]);
  add(rawSummary["cityState"]);
  add(rawSummary["location"]);
  addArray(rawSummary["multi_location"]);
  addArray(rawDetail["locationHints"]);

  const rawJsonLdLocs = jsonLd?.["jobLocation"];
  const locList = Array.isArray(rawJsonLdLocs)
    ? rawJsonLdLocs
    : isRecord(rawJsonLdLocs)
      ? [rawJsonLdLocs]
      : [];
  for (const l of locList) {
    if (!isRecord(l) || !isRecord(l["address"])) continue;
    const addr = l["address"];
    const country =
      typeof addr["addressCountry"] === "string"
        ? addr["addressCountry"]
        : isRecord(addr["addressCountry"])
          ? asNonEmptyString(addr["addressCountry"]["name"])
          : undefined;
    const joined = [
      asNonEmptyString(addr["addressLocality"]),
      asNonEmptyString(addr["addressRegion"]),
      country,
    ]
      .filter(Boolean)
      .join(", ");
    if (joined) hints.add(joined);
  }

  if (hints.size > 0) return [...hints];
  return fallbackLocationsText ? fallbackLocationsText.split(" • ") : [];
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
      if (rawSummary["truncated"] === true || rawDetail["truncated"] === true) {
        skipped++;
        return;
      }

      const detailInfo = isRecord(rawDetail["jobPostingInfo"])
        ? rawDetail["jobPostingInfo"]
        : rawDetail;
      const jsonLd = isRecord(rawDetail["jsonLd"])
        ? rawDetail["jsonLd"]
        : rawDetail["@type"] === "JobPosting"
          ? rawDetail
          : undefined;
      const eightfoldData = isRecord(rawDetail["data"]) ? rawDetail["data"] : undefined;

      const leverLists = Array.isArray(rawSummary["lists"])
        ? rawSummary["lists"]
            .filter(isRecord)
            .map(
              (l) =>
                `<h3>${asNonEmptyString(l["text"]) ?? ""}</h3>${asNonEmptyString(l["content"]) ?? ""}`
            )
            .join("\n")
        : "";
      const leverHtml =
        asNonEmptyString(rawSummary["description"]) ||
        leverLists ||
        asNonEmptyString(rawSummary["additional"])
          ? [
              asNonEmptyString(rawSummary["description"]) ?? "",
              leverLists,
              asNonEmptyString(rawSummary["additional"]) ?? "",
            ]
              .filter(Boolean)
              .join("\n")
          : undefined;

      const usaDetails =
        isRecord(rawSummary["UserArea"]) && isRecord(rawSummary["UserArea"]["Details"])
          ? rawSummary["UserArea"]["Details"]
          : undefined;
      const usaDuties = Array.isArray(usaDetails?.["MajorDuties"])
        ? usaDetails["MajorDuties"].filter((d): d is string => typeof d === "string")
        : [];
      const usaDescriptionText = usaDetails
        ? [
            asNonEmptyString(usaDetails["JobSummary"]) ?? "",
            usaDuties.length > 0 ? `\nDuties:\n${usaDuties.join("\n")}` : "",
            asNonEmptyString(usaDetails["SecurityClearance"])
              ? `\nSecurity Clearance: ${asNonEmptyString(usaDetails["SecurityClearance"])}`
              : "",
          ]
            .filter(Boolean)
            .join("\n")
        : undefined;

      const descriptionHtml =
        asNonEmptyString(rawSummary["content"]) ??
        asNonEmptyString(rawDetail["content"]) ??
        asNonEmptyString(rawSummary["descriptionHtml"]) ??
        asNonEmptyString(rawDetail["descriptionHtml"]) ??
        asNonEmptyString(detailInfo["jobDescription"]) ??
        asNonEmptyString(rawDetail["ExternalDescriptionStr"]) ??
        asNonEmptyString(eightfoldData?.["jobDescription"]) ??
        asNonEmptyString(jsonLd?.["description"]) ??
        asNonEmptyString(rawDetail["description"]) ??
        leverHtml;

      const qualificationsHtml =
        asNonEmptyString(rawDetail["ExternalQualificationsStr"]) ??
        asNonEmptyString(rawDetail["qualificationsHtml"]) ??
        asNonEmptyString(jsonLd?.["qualifications"]);
      const qualificationsText = qualificationsHtml
        ? undefined
        : asNonEmptyString(rawSummary["QualificationSummary"]);

      const mlSkills = Array.isArray(rawSummary["ml_skills"])
        ? rawSummary["ml_skills"].filter((s): s is string => typeof s === "string")
        : [];
      const teaser = asNonEmptyString(rawSummary["descriptionTeaser"]);
      const skillsNote = mlSkills.length > 0 ? `\n\nSkills: ${mlSkills.join(", ")}` : "";

      const descriptionText = descriptionHtml
        ? undefined
        : (asNonEmptyString(rawDetail["descriptionText"]) ??
          asNonEmptyString(rawSummary["descriptionPlain"]) ??
          (usaDescriptionText && usaDescriptionText.length > 0 ? usaDescriptionText : undefined) ??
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
        asNonEmptyString(rawSummary["OrganizationName"]) ??
        asNonEmptyString(rawCats?.["department"]) ??
        asNonEmptyString(firstDept?.["name"]);

      const empRaw = jsonLd?.["employmentType"];
      const posSched = Array.isArray(rawSummary["PositionSchedule"])
        ? rawSummary["PositionSchedule"]
        : undefined;
      const firstSched = isRecord(posSched?.[0]) ? posSched[0] : undefined;
      const employmentType =
        asNonEmptyString(detailInfo["timeType"]) ??
        asNonEmptyString(rawDetail["JobSchedule"]) ??
        asNonEmptyString(rawSummary["JobSchedule"]) ??
        asNonEmptyString(rawSummary["employmentType"]) ??
        asNonEmptyString(rawSummary["timeType"]) ??
        asNonEmptyString(rawSummary["type"]) ??
        asNonEmptyString(firstSched?.["Name"]) ??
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
        (usaDetails?.["TeleworkEligible"] === true ? "hybrid" : undefined) ??
        (rawSummary["isRemote"] === true ? "remote" : undefined) ??
        (jsonLd?.["jobLocationType"] === "TELECOMMUTE" ? "remote" : undefined);

      const compensation = isRecord(rawSummary["compensation"])
        ? rawSummary["compensation"]
        : undefined;
      const summaryComponents = Array.isArray(compensation?.["summaryComponents"])
        ? compensation["summaryComponents"]
        : undefined;
      const ashbyComp =
        summaryComponents?.filter(isRecord).find((c) => {
          const t = asNonEmptyString(c["compensationType"])?.toLowerCase() ?? "";
          return t === "salary" || t === "hourly" || c["interval"] !== undefined;
        }) ?? (isRecord(summaryComponents?.[0]) ? summaryComponents[0] : undefined);
      const leverSalary = isRecord(rawSummary["salaryRange"])
        ? rawSummary["salaryRange"]
        : undefined;
      const jsonLdSalary = isRecord(jsonLd?.["baseSalary"]) ? jsonLd["baseSalary"] : undefined;
      const jsonLdSalaryVal = isRecord(jsonLdSalary?.["value"]) ? jsonLdSalary["value"] : undefined;
      const positionRemun = Array.isArray(rawSummary["PositionRemuneration"])
        ? rawSummary["PositionRemuneration"]
        : undefined;
      const usaPay = isRecord(positionRemun?.[0]) ? positionRemun[0] : undefined;

      const payMin =
        asFiniteNumber(ashbyComp?.["minValue"]) ??
        asFiniteNumber(leverSalary?.["min"]) ??
        asFiniteNumber(jsonLdSalaryVal?.["minValue"]) ??
        asFiniteNumber(jsonLdSalaryVal?.["value"]) ??
        asFiniteNumber(usaPay?.["MinimumRange"]);
      const payMax =
        asFiniteNumber(ashbyComp?.["maxValue"]) ??
        asFiniteNumber(leverSalary?.["max"]) ??
        asFiniteNumber(jsonLdSalaryVal?.["maxValue"]) ??
        asFiniteNumber(jsonLdSalaryVal?.["value"]) ??
        asFiniteNumber(usaPay?.["MaximumRange"]);
      const payCurrency =
        asNonEmptyString(ashbyComp?.["currencyCode"]) ??
        asNonEmptyString(leverSalary?.["currency"]) ??
        asNonEmptyString(jsonLdSalary?.["currency"]) ??
        (usaPay ? "USD" : undefined);
      const payPeriod = mapPayPeriod(
        ashbyComp?.["interval"] ??
          leverSalary?.["interval"] ??
          jsonLdSalaryVal?.["unitText"] ??
          usaPay?.["RateIntervalCode"]
      );

      const meta = parseJsonRecord(row.extraction_meta_json);
      const wasPending = meta["detailPending"] === true;

      const detail: RawJobDetail = {
        externalId: row.external_id,
        title: row.title,
        department,
        sourceUrl: row.source_url,
        applyUrl: row.apply_url ?? row.source_url,
        locationHints: collectLocationHints(
          row.locations_text,
          rawSummary,
          rawDetail,
          detailInfo,
          jsonLd,
          eightfoldData
        ),
        postedAt: row.posted_at ?? undefined,
        expiresAt: row.expires_at ?? undefined,
        employmentType,
        workModeHint,
        descriptionHtml,
        descriptionText,
        qualificationsHtml,
        qualificationsText,
        payMin,
        payMax,
        payCurrency,
        payPeriod,
        raw: rawSummary,
        rawDetail,
      };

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
