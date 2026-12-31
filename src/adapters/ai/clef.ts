import type { AppConfig } from "../../shared/config.ts";
import { isQualificationsDuplicate } from "../../shared/extract/html.ts";
import { asRecord, isOneOf, isRecord } from "../../shared/json.ts";
import {
  CLASS_YEARS,
  CLEARANCE_LEVELS,
  DEGREE_LEVELS,
  EXPORT_CONTROLS,
  MAJOR_SLUGS,
  ROLE_TYPES,
  WORK_MODES,
  type ClassYear,
  type ClearanceLevel,
  type DegreeLevel,
  type ExportControl,
  type MajorSlug,
  type RoleType,
  type WorkMode,
} from "../../shared/enums.ts";
import type { AiEnricher } from "../../shared/types/deps.ts";
import type {
  ClefEnrichmentPatch,
  ClefFieldConfidence,
  ExtractedJob,
} from "../../shared/types/domain.ts";

const ROLE_TYPE_CRITERIA: Record<RoleType, string> = {
  internship: "Short-term student internship (often summer or single semester).",
  coop: "Student co-op / cooperative education program (alternating or multi-term).",
  fellowship: "Formal fellowship, research fellow, or graduate fellow program.",
  rotational: "Rotational leadership or engineering development program.",
  new_grad: "Full-time entry-level role targeting recent college graduates.",
  full_time: "Standard full-time permanent position (non-student, non-new-grad).",
  part_time: "Part-time employment role.",
  contract: "Temporary, fixed-term, or contractor engagement.",
  other: "Unclear or does not fit any specific category above.",
};

const WORK_MODE_CRITERIA: Record<WorkMode, string> = {
  onsite: "Requires working primarily in person at a physical site or facility.",
  hybrid: "Mix of in-person onsite days and remote work from home.",
  remote: "Fully remote / telework; no regular in-person attendance required.",
  unspecified: "Work arrangement is not clearly stated in the posting.",
};

const CLEARANCE_LEVEL_CRITERIA: Record<ClearanceLevel, string> = {
  none: "Explicitly states no security clearance is required.",
  public_trust: "Requires or involves a Public Trust suitability clearance.",
  secret: "Requires an active Secret clearance.",
  top_secret: "Requires an active Top Secret clearance (without SCI).",
  ts_sci: "Requires an active TS/SCI clearance.",
  eligible: "No active clearance required now, but must be eligible / able to obtain one.",
  unspecified: "Security clearance requirements are not clearly stated.",
};

const EXPORT_CONTROL_CRITERIA: Record<ExportControl, string> = {
  none: "Explicitly states no ITAR/EAR/export-control restriction applies.",
  itar: "Explicitly cites ITAR (International Traffic in Arms Regulations).",
  ear: "Explicitly cites EAR (Export Administration Regulations).",
  us_person: "Requires U.S. Person status (citizen, green card, or protected individual).",
  unspecified: "Export control requirements are not clearly stated.",
};

const DEGREE_LABELS_FOR_CLEF: Record<DegreeLevel, string> = {
  associate: "Associate degree (A.S./A.A.)",
  bachelors: "Bachelor's degree (B.S./B.A.)",
  masters: "Master's degree (M.S./M.Eng.)",
  phd: "PhD / doctorate",
};

const CLASS_YEAR_LABELS_FOR_CLEF: Record<ClassYear, string> = {
  freshman: "freshmen (1st-year undergraduates)",
  sophomore: "sophomores (2nd-year undergraduates)",
  junior: "juniors (3rd-year undergraduates / rising juniors)",
  senior: "seniors (4th-year undergraduates / rising seniors)",
  grad: "currently enrolled graduate students (Master's or PhD)",
};

const MAJOR_LABELS_FOR_CLEF: Record<Exclude<MajorSlug, "other">, string> = {
  aerospace: "Aerospace / Aeronautical / Astronautical Engineering",
  mechanical: "Mechanical Engineering",
  electrical: "Electrical / Electronics / Computer-Electrical Engineering (ECE)",
  computer_science: "Computer Science or Computer Engineering",
  software: "Software Engineering",
  systems: "Systems Engineering",
  materials: "Materials Science / Materials Engineering / Metallurgy",
  manufacturing: "Manufacturing / Production / Welding Engineering",
  industrial: "Industrial Engineering / Operations Research",
  chemical: "Chemical Engineering",
  physics: "Physics / Applied Physics / Optics",
  math: "Mathematics / Applied Math / Statistics",
  robotics: "Robotics / Mechatronics / Controls Engineering",
  civil: "Civil / Structural Engineering",
};

const CONCRETE_MAJORS = MAJOR_SLUGS.filter(
  (slug): slug is Exclude<MajorSlug, "other"> => slug !== "other"
);

function resolveClefModelSelector(modelId: string): "clef" | "clef-flash" {
  const trimmed = modelId.trim();
  if (trimmed === "clef" || trimmed.endsWith("/clef")) return "clef";
  return "clef-flash";
}

function extractAnswers(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) return {};
  if (isRecord(raw["answers"])) return raw["answers"];
  if (isRecord(raw["result"]) && isRecord(raw["result"]["answers"])) {
    return raw["result"]["answers"];
  }
  return {};
}

function choiceProb(raw: unknown): { val: string | null; prob: number } {
  if (!isRecord(raw) || raw["type"] !== "choice") return { val: null, prob: 0 };
  const val = typeof raw["choice"] === "string" ? raw["choice"] : null;
  if (!val) return { val: null, prob: 0 };
  const probs = asRecord(raw["probabilities"]);
  const prob =
    typeof probs[val] === "number"
      ? probs[val]
      : typeof raw["confidence"] === "number"
        ? raw["confidence"]
        : 0;
  return { val, prob };
}

function noulProb(raw: unknown): number | null {
  if (!isRecord(raw) || raw["type"] !== "noul") return null;
  return typeof raw["noul"] === "number" ? raw["noul"] : null;
}

function collectAcceptedLabels<T extends string>(
  values: readonly T[],
  prefix: string,
  answers: Record<string, unknown>,
  minConf: number
): { labels: T[]; confidence?: number | undefined } {
  const labels: T[] = [];
  let minAccepted = 1;
  for (const val of values) {
    const prob = noulProb(answers[`${prefix}${val}`]);
    if (prob !== null && prob >= minConf) {
      labels.push(val);
      if (prob < minAccepted) minAccepted = prob;
    }
  }
  return labels.length > 0 ? { labels, confidence: minAccepted } : { labels };
}

/**
 * Runs Cloudflare's Clef decision model (`@cf/cloudflare/clef-flash`) to
 * classify missing/ambiguous structured fields with explicit probabilities.
 */
async function runClefEnrichment(
  ai: Ai,
  job: ExtractedJob,
  config: Pick<AppConfig["ai"], "model" | "minConfidence">,
  studentRoleSet: ReadonlySet<RoleType>
): Promise<ClefEnrichmentPatch> {
  const stateParts = [
    `Title: ${job.title}`,
    `Role Type: ${job.roleType}`,
    `Locations: ${job.locations.map((l) => l.displayName).join("; ")}`,
  ];
  const quals = job.qualificationsText.trim();
  if (quals && !isQualificationsDuplicate(quals, job.descriptionText)) {
    stateParts.push(`Qualifications:\n${quals.slice(0, 3000)}`);
  }
  stateParts.push(`Description:\n${job.descriptionText.slice(0, 6000)}`);
  const state = stateParts.join("\n\n");

  const questions: Record<string, unknown> = {};
  if (job.roleType === "other") {
    questions["role_type"] = {
      type: "choice",
      instructions: "What employment/role category best describes this posting?",
      criteria: ROLE_TYPE_CRITERIA,
    };
  }
  if (job.workMode === "unspecified") {
    questions["work_mode"] = {
      type: "choice",
      instructions: "What is the primary work arrangement for this role?",
      criteria: WORK_MODE_CRITERIA,
    };
  }
  if (job.clearanceLevel === "unspecified") {
    questions["clearance_level"] = {
      type: "choice",
      instructions: "What US security clearance level is required or eligible?",
      criteria: CLEARANCE_LEVEL_CRITERIA,
    };
  }
  if (job.exportControl === "unspecified") {
    questions["export_control"] = {
      type: "choice",
      instructions: "Does the posting require ITAR, EAR, or U.S. Person status?",
      criteria: EXPORT_CONTROL_CRITERIA,
    };
  }
  if (job.usCitizenshipRequired === null) {
    questions["us_citizenship_required"] = {
      type: "noul",
      instructions: "Does this role explicitly require U.S. citizenship?",
      criteria: {
        true: "Explicitly requires U.S. citizenship (e.g., citizen-only contract or security clearance; not satisfied by green card/U.S. Person).",
        false:
          "Does not strictly require U.S. citizenship (e.g., U.S. Person / permanent resident eligible, or no citizenship restriction).",
      },
    };
  }

  const askDegrees = job.degreeLevels.length === 0;
  if (askDegrees) {
    for (const deg of DEGREE_LEVELS) {
      const label = DEGREE_LABELS_FOR_CLEF[deg];
      questions[`degree_${deg}`] = {
        type: "noul",
        instructions: `Does this posting require, prefer, or accept candidates holding or pursuing a ${label}?`,
        criteria: {
          true: `Explicitly requires, prefers, or accepts candidates holding or currently pursuing a ${label}.`,
          false: `Does not require, prefer, or target a ${label} (or degree requirement is not stated).`,
        },
      };
    }
  }

  const askClassYears =
    job.classYears.length === 0 && (studentRoleSet.has(job.roleType) || job.roleType === "other");
  if (askClassYears) {
    for (const cy of CLASS_YEARS) {
      const label = CLASS_YEAR_LABELS_FOR_CLEF[cy];
      questions[`class_year_${cy}`] = {
        type: "noul",
        instructions: `Is this student posting explicitly open to or targeting ${label}?`,
        criteria: {
          true: `Explicitly open to or targeting currently enrolled ${label} (not merely mentioning senior staff or junior coworkers).`,
          false: `Not targeting currently enrolled ${label}, not a student posting, or class year is not stated.`,
        },
      };
    }
  }

  const askMajors = job.majors.length === 0;
  if (askMajors) {
    for (const major of CONCRETE_MAJORS) {
      const label = MAJOR_LABELS_FOR_CLEF[major];
      questions[`major_${major}`] = {
        type: "noul",
        instructions: `Does this posting seek candidates studying or holding a degree in ${label}?`,
        criteria: {
          true: `Candidates with a degree or major in ${label} are explicitly requested or directly match the role's academic discipline.`,
          false: `Not targeting a ${label} major/degree (ignore generic company industry descriptions such as "aerospace company").`,
        },
      };
    }
  }

  if (Object.keys(questions).length === 0) {
    return { rawAnswers: {} };
  }

  // `@cf/cloudflare/clef-flash` is not yet in workerd's generated `AiModels` type.
  const runModel: (model: string, input: unknown) => Promise<unknown> = (model, input) =>
    (ai.run as unknown as (m: string, body: unknown) => Promise<unknown>)(model, input);
  const response = await runModel(config.model, {
    model: resolveClefModelSelector(config.model),
    state,
    questions,
  });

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

  if (askDegrees) {
    const deg = collectAcceptedLabels(DEGREE_LEVELS, "degree_", answers, minConf);
    if (deg.labels.length > 0) {
      patch.degreeLevels = deg.labels;
      confidence.degreeLevels = deg.confidence;
    }
  }

  if (askClassYears) {
    const cy = collectAcceptedLabels(CLASS_YEARS, "class_year_", answers, minConf);
    if (cy.labels.length > 0) {
      patch.classYears = cy.labels;
      confidence.classYears = cy.confidence;
    }
  }

  if (askMajors) {
    const maj = collectAcceptedLabels(CONCRETE_MAJORS, "major_", answers, minConf);
    if (maj.labels.length > 0) {
      patch.majors = maj.labels;
      confidence.majors = maj.confidence;
    }
  }

  if (Object.keys(confidence).length > 0) {
    patch.confidence = confidence;
  }

  return patch;
}

export function createAiEnricher(
  ai: Ai | undefined,
  config: Pick<AppConfig["ai"], "model" | "minConfidence">,
  studentRoleTypes: readonly RoleType[]
): AiEnricher {
  const studentRoleSet = new Set<RoleType>(studentRoleTypes);
  return {
    isAvailable: Boolean(ai),
    async enrich(job: ExtractedJob): Promise<ClefEnrichmentPatch> {
      if (!ai) {
        return { rawAnswers: {} };
      }
      return runClefEnrichment(ai, job, config, studentRoleSet);
    },
  };
}
