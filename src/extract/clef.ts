import { APP_CONFIG } from "../config/app.config.ts";
import type { ClearanceLevel, ExportControl, ExtractedJob, WorkMode } from "../types/domain.ts";
import { asRecord, isOneOf, isRecord } from "../utils/json.ts";

const WORK_MODES: readonly WorkMode[] = ["onsite", "hybrid", "remote", "unspecified"];
const CLEARANCE_LEVELS: readonly ClearanceLevel[] = [
  "none",
  "public_trust",
  "secret",
  "top_secret",
  "ts_sci",
  "eligible",
  "unspecified",
];
const EXPORT_CONTROLS: readonly ExportControl[] = [
  "none",
  "itar",
  "ear",
  "us_person",
  "unspecified",
];

function extractAnswers(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) return {};
  if (isRecord(raw["answers"])) return raw["answers"];
  if (isRecord(raw["result"]) && isRecord(raw["result"]["answers"])) {
    return raw["result"]["answers"];
  }
  return {};
}

function choiceProb(raw: unknown): { val: string | null; prob: number } {
  if (!isRecord(raw)) return { val: null, prob: 0 };
  const val =
    typeof raw["choice"] === "string"
      ? raw["choice"]
      : typeof raw["selected"] === "string"
        ? raw["selected"]
        : null;
  if (!val) return { val: null, prob: 0 };
  const probs = asRecord(raw["probabilities"]);
  const prob = typeof probs[val] === "number" ? probs[val] : 0;
  return { val, prob };
}

function noulProb(raw: unknown): number | null {
  if (!isRecord(raw)) return null;
  const p = raw["probability"] ?? raw["yes"];
  return typeof p === "number" ? p : null;
}

export interface ClefEnrichmentPatch {
  workMode?: WorkMode | undefined;
  clearanceLevel?: ClearanceLevel | undefined;
  exportControl?: ExportControl | undefined;
  usCitizenshipRequired?: boolean | undefined;
  isInternshipOrCoop?: boolean | undefined;
  rawAnswers: Record<string, unknown>;
}

/**
 * Determines whether a posting would benefit from Clef decision-model
 * enrichment (i.e., deterministic extraction left key fields ambiguous).
 */
export function needsClefEnrichment(job: ExtractedJob): boolean {
  return (
    job.workMode === "unspecified" ||
    job.clearanceLevel === "unspecified" ||
    job.usCitizenshipRequired === null ||
    job.roleType === "other"
  );
}

/**
 * Runs Cloudflare's Clef decision model (`@cf/cloudflare/clef-flash`) to
 * classify missing/ambiguous structured fields with explicit probabilities.
 *
 * Disabled by default via `APP_CONFIG.ai.enabled = false`.
 */
export async function runClefEnrichment(ai: Ai, job: ExtractedJob): Promise<ClefEnrichmentPatch> {
  const state = [
    `Title: ${job.title}`,
    `Locations: ${job.locations.map((l) => l.displayName).join("; ")}`,
    `Description:\n${job.descriptionText.slice(0, 6000)}`,
  ].join("\n\n");

  const questions: Record<string, unknown> = {};
  if (job.roleType === "other") {
    questions["is_internship_or_coop"] = {
      type: "noul",
      instructions: "Is this posting an internship, co-op, fellowship, or student trainee role?",
    };
  }
  if (job.workMode === "unspecified") {
    questions["work_mode"] = {
      type: "choice",
      instructions: "What is the primary work arrangement for this role?",
      options: ["onsite", "hybrid", "remote", "unspecified"],
    };
  }
  if (job.clearanceLevel === "unspecified") {
    questions["clearance_level"] = {
      type: "choice",
      instructions: "What US security clearance level is required or eligible?",
      options: [
        "none",
        "public_trust",
        "secret",
        "top_secret",
        "ts_sci",
        "eligible",
        "unspecified",
      ],
    };
  }
  if (job.exportControl === "unspecified") {
    questions["export_control"] = {
      type: "choice",
      instructions: "Does the posting require ITAR, EAR, or U.S. Person status?",
      options: ["none", "itar", "ear", "us_person", "unspecified"],
    };
  }
  if (job.usCitizenshipRequired === null) {
    questions["us_citizenship_required"] = {
      type: "noul",
      instructions: "Does this role explicitly require U.S. citizenship?",
    };
  }

  if (Object.keys(questions).length === 0) {
    return { rawAnswers: {} };
  }

  // Workers AI Clef model signature uses { state, questions }.
  const runModel: (model: string, input: unknown) => Promise<unknown> = (model, input) =>
    (ai.run as unknown as (m: string, body: unknown) => Promise<unknown>)(model, input);
  const response = await runModel(APP_CONFIG.ai.model, { state, questions });

  const answers = extractAnswers(response);
  const minConf = APP_CONFIG.ai.minConfidence;
  const patch: ClefEnrichmentPatch = { rawAnswers: answers };

  const wm = choiceProb(answers["work_mode"]);
  if (isOneOf(WORK_MODES, wm.val) && wm.val !== "unspecified" && wm.prob >= minConf) {
    patch.workMode = wm.val;
  }

  const cl = choiceProb(answers["clearance_level"]);
  if (isOneOf(CLEARANCE_LEVELS, cl.val) && cl.val !== "unspecified" && cl.prob >= minConf) {
    patch.clearanceLevel = cl.val;
  }

  const ec = choiceProb(answers["export_control"]);
  if (isOneOf(EXPORT_CONTROLS, ec.val) && ec.val !== "unspecified" && ec.prob >= minConf) {
    patch.exportControl = ec.val;
  }

  const cit = noulProb(answers["us_citizenship_required"]);
  if (cit !== null) {
    if (cit >= minConf) patch.usCitizenshipRequired = true;
    else if (cit <= 1 - minConf) patch.usCitizenshipRequired = false;
  }

  const intern = noulProb(answers["is_internship_or_coop"]);
  if (intern !== null && intern >= minConf) {
    patch.isInternshipOrCoop = true;
  }

  return patch;
}
