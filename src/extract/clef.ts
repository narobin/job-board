import { APP_CONFIG } from "../config/app.config.ts";
import type {
  ClearanceLevel,
  ExportControl,
  ExtractedJob,
  WorkMode,
} from "../types/domain.ts";

interface ClefNoulAnswer {
  probability?: number;
  yes?: number;
  value?: boolean;
}

interface ClefChoiceAnswer {
  choice?: string;
  selected?: string;
  probabilities?: Record<string, number>;
}

interface ClefResponse {
  answers?: Record<string, ClefNoulAnswer | ClefChoiceAnswer>;
  result?: {
    answers?: Record<string, ClefNoulAnswer | ClefChoiceAnswer>;
  };
}

export interface ClefEnrichmentPatch {
  workMode?: WorkMode;
  clearanceLevel?: ClearanceLevel;
  exportControl?: ExportControl;
  usCitizenshipRequired?: boolean;
  isInternshipOrCoop?: boolean;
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
export async function runClefEnrichment(
  ai: Ai,
  job: ExtractedJob
): Promise<ClefEnrichmentPatch> {
  const state = [
    `Title: ${job.title}`,
    `Locations: ${job.locations.map((l) => l.displayName).join("; ")}`,
    `Description:\n${job.descriptionText.slice(0, 6000)}`,
  ].join("\n\n");

  const questions: Record<string, unknown> = {};
  if (job.roleType === "other") {
    questions["is_internship_or_coop"] = {
      type: "noul",
      instructions:
        "Is this posting an internship, co-op, fellowship, or student trainee role?",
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
  const response = (await (ai.run as (model: string, input: unknown) => Promise<unknown>)(
    APP_CONFIG.ai.model,
    { state, questions }
  )) as ClefResponse;

  const answers = response.answers ?? response.result?.answers ?? {};
  const minConf = APP_CONFIG.ai.minConfidence;
  const patch: ClefEnrichmentPatch = { rawAnswers: answers };

  const choiceProb = (ans: ClefChoiceAnswer | undefined): { val: string | null; prob: number } => {
    if (!ans) return { val: null, prob: 0 };
    const val = ans.choice ?? ans.selected ?? null;
    if (!val) return { val: null, prob: 0 };
    const prob = ans.probabilities?.[val] ?? 0;
    return { val, prob };
  };

  const noulProb = (ans: ClefNoulAnswer | undefined): number | null => {
    if (!ans) return null;
    const p = ans.probability ?? ans.yes;
    return typeof p === "number" ? p : null;
  };

  const wm = choiceProb(answers["work_mode"] as ClefChoiceAnswer | undefined);
  if (wm.val && wm.val !== "unspecified" && wm.prob >= minConf) {
    patch.workMode = wm.val as WorkMode;
  }

  const cl = choiceProb(answers["clearance_level"] as ClefChoiceAnswer | undefined);
  if (cl.val && cl.val !== "unspecified" && cl.prob >= minConf) {
    patch.clearanceLevel = cl.val as ClearanceLevel;
  }

  const ec = choiceProb(answers["export_control"] as ClefChoiceAnswer | undefined);
  if (ec.val && ec.val !== "unspecified" && ec.prob >= minConf) {
    patch.exportControl = ec.val as ExportControl;
  }

  const cit = noulProb(answers["us_citizenship_required"] as ClefNoulAnswer | undefined);
  if (cit !== null) {
    if (cit >= minConf) patch.usCitizenshipRequired = true;
    else if (cit <= 1 - minConf) patch.usCitizenshipRequired = false;
  }

  const intern = noulProb(answers["is_internship_or_coop"] as ClefNoulAnswer | undefined);
  if (intern !== null && intern >= minConf) {
    patch.isInternshipOrCoop = true;
  }

  return patch;
}
