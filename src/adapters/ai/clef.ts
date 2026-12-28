import type { AppConfig } from "../../shared/config.ts";
import { asRecord, isOneOf, isRecord } from "../../shared/json.ts";
import { CLEARANCE_LEVELS, EXPORT_CONTROLS, ROLE_TYPES, WORK_MODES } from "../../shared/enums.ts";
import type { AiEnricher } from "../../shared/types/deps.ts";
import type {
  ClefEnrichmentPatch,
  ClefFieldConfidence,
  ExtractedJob,
} from "../../shared/types/domain.ts";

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
    typeof raw["value"] === "string"
      ? raw["value"]
      : typeof raw["choice"] === "string"
        ? raw["choice"]
        : typeof raw["selected"] === "string"
          ? raw["selected"]
          : null;
  if (!val) return { val: null, prob: 0 };
  const probs = asRecord(raw["probabilities"]);
  const prob =
    typeof raw["confidence"] === "number"
      ? raw["confidence"]
      : typeof probs[val] === "number"
        ? probs[val]
        : 0;
  return { val, prob };
}

function noulProb(raw: unknown): number | null {
  if (!isRecord(raw)) return null;
  const p = raw["probability"] ?? raw["yes"];
  return typeof p === "number" ? p : null;
}

/**
 * Runs Cloudflare's Clef decision model (`@cf/cloudflare/clef-flash`) to
 * classify missing/ambiguous structured fields with explicit probabilities.
 */
async function runClefEnrichment(
  ai: Ai,
  job: ExtractedJob,
  config: Pick<AppConfig["ai"], "model" | "minConfidence">
): Promise<ClefEnrichmentPatch> {
  const state = [
    `Title: ${job.title}`,
    `Locations: ${job.locations.map((l) => l.displayName).join("; ")}`,
    `Description:\n${job.descriptionText.slice(0, 6000)}`,
  ].join("\n\n");

  const questions: Record<string, unknown> = {};
  if (job.roleType === "other") {
    questions["role_type"] = {
      type: "choice",
      instructions: "What employment/role category best describes this posting?",
      options: ROLE_TYPES,
    };
  }
  if (job.workMode === "unspecified") {
    questions["work_mode"] = {
      type: "choice",
      instructions: "What is the primary work arrangement for this role?",
      options: WORK_MODES,
    };
  }
  if (job.clearanceLevel === "unspecified") {
    questions["clearance_level"] = {
      type: "choice",
      instructions: "What US security clearance level is required or eligible?",
      options: CLEARANCE_LEVELS,
    };
  }
  if (job.exportControl === "unspecified") {
    questions["export_control"] = {
      type: "choice",
      instructions: "Does the posting require ITAR, EAR, or U.S. Person status?",
      options: EXPORT_CONTROLS,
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

  // `@cf/cloudflare/clef-flash` is not yet in workerd's generated `AiModels` type.
  const runModel: (model: string, input: unknown) => Promise<unknown> = (model, input) =>
    (ai.run as unknown as (m: string, body: unknown) => Promise<unknown>)(model, input);
  const response = await runModel(config.model, { state, questions });

  const answers = extractAnswers(response);
  const minConf = config.minConfidence;
  const confidence: ClefFieldConfidence = {};
  const patch: ClefEnrichmentPatch = { rawAnswers: answers };

  const rt = choiceProb(answers["role_type"]);
  if (isOneOf(ROLE_TYPES, rt.val) && rt.val !== "other" && rt.prob >= minConf) {
    patch.roleType = rt.val;
    confidence.roleType = rt.prob;
  }

  const wm = choiceProb(answers["work_mode"]);
  if (isOneOf(WORK_MODES, wm.val) && wm.val !== "unspecified" && wm.prob >= minConf) {
    patch.workMode = wm.val;
    confidence.workMode = wm.prob;
  }

  const cl = choiceProb(answers["clearance_level"]);
  if (isOneOf(CLEARANCE_LEVELS, cl.val) && cl.val !== "unspecified" && cl.prob >= minConf) {
    patch.clearanceLevel = cl.val;
    confidence.clearanceLevel = cl.prob;
  }

  const ec = choiceProb(answers["export_control"]);
  if (isOneOf(EXPORT_CONTROLS, ec.val) && ec.val !== "unspecified" && ec.prob >= minConf) {
    patch.exportControl = ec.val;
    confidence.exportControl = ec.prob;
  }

  const cit = noulProb(answers["us_citizenship_required"]);
  if (cit !== null) {
    if (cit >= minConf) {
      patch.usCitizenshipRequired = true;
      confidence.usCitizenshipRequired = cit;
    } else if (cit <= 1 - minConf) {
      patch.usCitizenshipRequired = false;
      confidence.usCitizenshipRequired = 1 - cit;
    }
  }

  if (Object.keys(confidence).length > 0) {
    patch.confidence = confidence;
  }

  return patch;
}

export function createAiEnricher(
  ai: Ai | undefined,
  config: Pick<AppConfig["ai"], "model" | "minConfidence">
): AiEnricher {
  return {
    isAvailable: Boolean(ai),
    async enrich(job: ExtractedJob): Promise<ClefEnrichmentPatch> {
      if (!ai) {
        return { rawAnswers: {} };
      }
      return runClefEnrichment(ai, job, config);
    },
  };
}
