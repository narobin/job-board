import type { JsonLdJobPosting } from "../../shared/extract/html.ts";
import type { PayPeriod, RawJobDetail, RawJobSummary } from "../../shared/types/domain.ts";
import { asFiniteNumber, asNonEmptyString, asRecord, isRecord } from "../../shared/json.ts";

export function mapPayPeriod(raw: unknown): PayPeriod {
  if (typeof raw !== "string") return "unspecified";
  const u = raw.toLowerCase();
  if (u.includes("hour")) return "hourly";
  if (u.includes("month")) return "monthly";
  if (u.includes("year") || u.includes("ann")) return "annual";
  return "unspecified";
}

export function extractJsonLdLocationHints(jobLocation: unknown): string[] {
  const list = Array.isArray(jobLocation)
    ? jobLocation
    : isRecord(jobLocation)
      ? [jobLocation]
      : [];
  const hints: string[] = [];
  for (const item of list) {
    if (!isRecord(item) || !isRecord(item["address"])) continue;
    const addr = item["address"];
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
    if (joined) hints.push(joined);
  }
  return hints;
}

export function mergeLocationHints(
  ...groups: Array<Array<string | undefined> | undefined>
): string[] {
  const out = new Set<string>();
  for (const group of groups) {
    if (!group) continue;
    for (const item of group) {
      const cleaned = asNonEmptyString(item);
      if (cleaned) out.add(cleaned);
    }
  }
  return [...out];
}

export function buildDetailFromJsonLd(
  summary: RawJobSummary,
  posting: JsonLdJobPosting | Record<string, unknown>,
  options?: {
    fallbackDescriptionText?: string | undefined;
    postedAt?: string | undefined;
    rawDetail?: unknown;
    preferSummaryEmploymentType?: boolean | undefined;
    preferSummaryWorkMode?: boolean | undefined;
  }
): RawJobDetail {
  const p = asRecord(posting);
  const jsonLdLocs = extractJsonLdLocationHints(p["jobLocation"]);
  const mergedLocs = mergeLocationHints(summary.locationHints, jsonLdLocs);
  const empRaw = p["employmentType"];
  const empType = Array.isArray(empRaw)
    ? empRaw.filter((e): e is string => typeof e === "string").join(", ")
    : asNonEmptyString(empRaw);
  const ldWorkMode = p["jobLocationType"] === "TELECOMMUTE" ? "remote" : undefined;
  const baseSalary = isRecord(p["baseSalary"]) ? p["baseSalary"] : undefined;
  const salaryValue = isRecord(baseSalary?.["value"]) ? baseSalary["value"] : undefined;
  const descriptionHtml = asNonEmptyString(p["description"]);

  return {
    ...summary,
    title: asNonEmptyString(p["title"]) ?? summary.title,
    locationHints: mergedLocs,
    postedAt: options?.postedAt ?? asNonEmptyString(p["datePosted"]) ?? summary.postedAt,
    expiresAt: asNonEmptyString(p["validThrough"]) ?? summary.expiresAt,
    employmentType: options?.preferSummaryEmploymentType
      ? (summary.employmentType ?? empType)
      : (empType ?? summary.employmentType),
    workModeHint: options?.preferSummaryWorkMode
      ? (summary.workModeHint ?? ldWorkMode)
      : (ldWorkMode ?? summary.workModeHint),
    descriptionHtml,
    descriptionText: descriptionHtml ? undefined : options?.fallbackDescriptionText,
    qualificationsHtml: asNonEmptyString(p["qualifications"]),
    payMin: asFiniteNumber(salaryValue?.["minValue"]) ?? asFiniteNumber(salaryValue?.["value"]),
    payMax: asFiniteNumber(salaryValue?.["maxValue"]) ?? asFiniteNumber(salaryValue?.["value"]),
    payCurrency: asNonEmptyString(baseSalary?.["currency"]),
    payPeriod: mapPayPeriod(salaryValue?.["unitText"]),
    rawDetail: options?.rawDetail ?? { jsonLd: posting, locationHints: mergedLocs },
  };
}

export function extractArrayLocationStrings(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  for (const item of val) {
    if (typeof item === "string") {
      const cleaned = asNonEmptyString(item);
      if (cleaned) out.push(cleaned);
    } else if (isRecord(item)) {
      const cleaned =
        asNonEmptyString(item["Name"]) ??
        asNonEmptyString(item["LocationName"]) ??
        asNonEmptyString(item["location"]);
      if (cleaned) out.push(cleaned);
    }
  }
  return out;
}
