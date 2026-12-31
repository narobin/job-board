export { normalizePostedDate } from "../../shared/dates.ts";
import { normalizePostedDate } from "../../shared/dates.ts";
import type {
  ClassYear,
  ClearanceLevel,
  DegreeLevel,
  ExportControl,
  ExtractedJob,
  ExtractedTerm,
  ExtractionProvenance,
  MajorSlug,
  PayPeriod,
  RawJobDetail,
  RoleType,
  TermSeason,
  WorkMode,
} from "../../shared/types/domain.ts";
import { htmlToText } from "../../shared/extract/html.ts";
import { normalizeLocations } from "../../shared/locations.ts";

const MAJOR_PATTERNS: Array<{ slug: MajorSlug; regex: RegExp }> = [
  {
    slug: "aerospace",
    regex:
      /\b(?:aerospace\s+(?:eng(?:ineer(?:ing)?)?|sci(?:ences?)?|studies|degree|major|program|or\s+(?:mechanical|electrical|civil|industrial|materials)|and\s+(?:mechanical|electrical))|aeronautical\s+eng(?:ineer(?:ing)?)?|astronautical\s+eng(?:ineer(?:ing)?)?|aero\/astro)\b/i,
  },
  {
    slug: "mechanical",
    regex: /\b(?:mechanical\s+eng(?:ineer(?:ing)?)?|mech\s*e)\b/i,
  },
  {
    slug: "electrical",
    regex:
      /\b(?:electrical\s+eng(?:ineer(?:ing)?)?|electronics?\s+eng(?:ineer(?:ing)?)?|electrical\s+and\s+computer\s+eng(?:ineer(?:ing)?)?|ece)\b/i,
  },
  {
    slug: "computer_science",
    regex: /\b(?:computer\s+science|computer\s+eng(?:ineer(?:ing)?)?|cs\/ce)\b/i,
  },
  {
    slug: "software",
    regex:
      /\b(?:software\s+eng(?:ineer(?:ing)?)?|embedded\s+software\s+eng(?:ineer(?:ing)?)?|flight\s+software\s+eng(?:ineer(?:ing)?)?)\b/i,
  },
  {
    slug: "systems",
    regex:
      /\b(?:systems?\s+eng(?:ineer(?:ing)?)?|model[- ]based\s+systems\s+eng(?:ineer(?:ing)?)?)\b/i,
  },
  {
    slug: "materials",
    regex: /\bmaterials?\s+(?:science|eng(?:ineer(?:ing)?)?)\b/i,
  },
  {
    slug: "manufacturing",
    regex:
      /\b(?:manufacturing\s+eng(?:ineer(?:ing)?)?|production\s+eng(?:ineer(?:ing)?)?|weld(?:ing)?\s+eng(?:ineer(?:ing)?)?)\b/i,
  },
  {
    slug: "industrial",
    regex: /\bindustrial\s+eng(?:ineer(?:ing)?)?\b/i,
  },
  {
    slug: "chemical",
    regex: /\bchemical\s+eng(?:ineer(?:ing)?)?\b/i,
  },
  { slug: "physics", regex: /\b(?:applied\s+)?physics\b/i },
  {
    slug: "math",
    regex: /\b(?:applied\s+)?math(?:ematics)?\b/i,
  },
  {
    slug: "robotics",
    regex:
      /\b(?:mechatronics|controls?\s+eng(?:ineer(?:ing)?)?|robotics\s+eng(?:ineer(?:ing)?)?)\b/i,
  },
  {
    slug: "civil",
    regex: /\b(?:civil\s+eng(?:ineer(?:ing)?)?|structural\s+eng(?:ineer(?:ing)?)?)\b/i,
  },
];

const ACADEMIC_LINE_RE =
  /\b(?:degree|major|pursuing|enrolled|field\s+of\s+study|discipline|studying|bachelor'?s?|master'?s?|ph\.?d\.?(?=\W|$)|b\.s\.(?=\W|$)|m\.s\.(?=\W|$)|graduate\s+program|academic)\b/i;

const SKILL_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "CAD", regex: /\bCAD\b/ },
  { label: "SolidWorks", regex: /\bSolidWorks\b/i },
  { label: "CATIA", regex: /\bCATIA\b/i },
  { label: "Siemens NX", regex: /\b(Siemens\s+NX|Unigraphics)\b/i },
  { label: "Creo", regex: /\b(PTC\s+Creo|Creo|Pro\/E)\b/i },
  { label: "AutoCAD", regex: /\bAutoCAD\b/i },
  { label: "FEA", regex: /\b(FEA|finite\s+element|NASTRAN|PATRAN|Abaqus)\b/i },
  { label: "CFD", regex: /\b(CFD|computational\s+fluid|STAR-CCM\+?|OpenFOAM)\b/i },
  { label: "ANSYS", regex: /\bANSYS\b/i },
  { label: "MATLAB", regex: /\bMATLAB\b/i },
  { label: "Simulink", regex: /\bSimulink\b/i },
  { label: "Python", regex: /\bPython\b/i },
  { label: "C++", regex: /C\+\+/ },
  { label: "C", regex: /\bembedded\s+C\b|\bC\/C\+\+/i },
  { label: "Rust", regex: /\bRust\b/ },
  { label: "LabVIEW", regex: /\bLabVIEW\b/i },
  { label: "GD&T", regex: /\bGD&T\b|geometric\s+dimensioning/i },
  { label: "GNC", regex: /\bGNC\b|guidance,?\s+navigation/i },
  { label: "Propulsion", regex: /\bpropulsion|turbomachinery|jet\s+engine|turbine\b/i },
  { label: "Aerodynamics", regex: /\baerodynamics?\b/i },
  { label: "Avionics", regex: /\bavionics\b/i },
  { label: "Composites", regex: /\bcomposites?\b/i },
  { label: "Flight Test", regex: /\bflight\s+test\b/i },
  { label: "MBSE", regex: /\b(MBSE|SysML|Cameo)\b/i },
  { label: "DO-178C", regex: /\bDO-178[BC]?/i },
  { label: "AS9100", regex: /\bAS9100\b/i },
  { label: "Lean / Six Sigma", regex: /\b(lean\s+manufacturing|six\s+sigma|kaizen)\b/i },
  { label: "ROS", regex: /\b(ROS2?|Robot\s+Operating\s+System)\b/ },
  { label: "Linux", regex: /\bLinux\b/i },
  { label: "Git", regex: /\bGit\b/ },
  { label: "SQL", regex: /\bSQL\b/i },
  {
    label: "CNC / Machining",
    regex: /\b(CNC|machining|additive\s+manufacturing|3D\s+printing)\b/i,
  },
];

const TEXT_ENCODER = new TextEncoder();

async function sha256Hex(input: string): Promise<string> {
  const bytes = TEXT_ENCODER.encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function extractRoleType(
  title: string,
  employmentType?: string | null,
  body?: string
): { value: RoleType; confidence: number } {
  const titleLower = title.toLowerCase();
  const empLower = (employmentType ?? "").toLowerCase();

  if (/\b(co-?op|cooperative\s+education)\b/i.test(titleLower)) {
    return { value: "coop", confidence: 0.95 };
  }
  if (
    /\b(intern|internship|summer\s+associate|student\s+trainee|pathways?\s+intern)\b/i.test(
      titleLower
    )
  ) {
    return { value: "internship", confidence: 0.95 };
  }
  if (/\b(fellow|fellowship|postdoc|post-doctoral)\b/i.test(titleLower)) {
    return { value: "fellowship", confidence: 0.9 };
  }
  if (
    /\b(rotational|rotation\s+program|ldp|edp|leadership\s+development\s+program|edison\s+engineering|early\s+career\s+development)\b/i.test(
      titleLower
    )
  ) {
    return { value: "rotational", confidence: 0.85 };
  }
  if (
    /\b(new\s+grad(?:uate)?|university\s+grad(?:uate)?|entry[- ]level|campus\s+hire|college\s+grad|early[- ]career)\b/i.test(
      titleLower
    )
  ) {
    return { value: "new_grad", confidence: 0.85 };
  }
  if (/\b(intern|internship)\b/i.test(empLower)) {
    return { value: "internship", confidence: 0.85 };
  }
  if (/\b(co-?op)\b/i.test(empLower)) {
    return { value: "coop", confidence: 0.85 };
  }
  if (
    /\b(contract|temporary|temp)\b/i.test(empLower) ||
    /\b(contractor|fixed[- ]term)\b/i.test(titleLower)
  ) {
    return { value: "contract", confidence: 0.75 };
  }
  if (/\b(part[- ]?time)\b/i.test(empLower) || /\bpart[- ]?time\b/i.test(titleLower)) {
    return { value: "part_time", confidence: 0.75 };
  }
  if (
    body &&
    /\b(this\s+is\s+a\s+(?:paid\s+)?internship|summer\s+20\d{2}\s+intern)\b/i.test(body)
  ) {
    return { value: "internship", confidence: 0.7 };
  }
  if (/\b(full[- ]?time|regular|permanent)\b/i.test(empLower)) {
    return { value: "full_time", confidence: 0.75 };
  }
  return { value: "other", confidence: 0.4 };
}

const SEASON_PATTERNS: ReadonlyArray<{
  season: TermSeason;
  yearRegex: RegExp;
  bareRegex: RegExp;
  titleRegex: RegExp;
}> = [
  {
    season: "summer",
    yearRegex: /\bsummer\s+(20[2-3]\d)\b|\b(20[2-3]\d)\s+summer\b/gi,
    bareRegex: /\bsummer\s+(?:intern|co-?op|term|semester|session|program|20\d{2})/i,
    titleRegex: /\bsummer\b/i,
  },
  {
    season: "fall",
    yearRegex: /\bfall\s+(20[2-3]\d)\b|\b(20[2-3]\d)\s+fall\b/gi,
    bareRegex: /\b(?:fall|autumn)\s+(?:intern|co-?op|term|semester|session|20\d{2})/i,
    titleRegex: /\bfall\b/i,
  },
  {
    season: "spring",
    yearRegex: /\bspring\s+(20[2-3]\d)\b|\b(20[2-3]\d)\s+spring\b/gi,
    bareRegex: /\bspring\s+(?:intern|co-?op|term|semester|session|20\d{2})/i,
    titleRegex: /\bspring\b/i,
  },
  {
    season: "winter",
    yearRegex: /\bwinter\s+(20[2-3]\d)\b|\b(20[2-3]\d)\s+winter\b/gi,
    bareRegex: /\bwinter\s+(?:intern|co-?op|term|semester|session|20\d{2})/i,
    titleRegex: /\bwinter\b/i,
  },
];

function extractTerms(title: string, body: string): ExtractedTerm[] {
  const combined = `${title}\n${body.slice(0, 3000)}`;
  const found = new Map<string, ExtractedTerm>();

  const shortBody = body.slice(0, 2000);
  for (const { season, yearRegex, bareRegex } of SEASON_PATTERNS) {
    let matchedWithYear = false;
    yearRegex.lastIndex = 0;
    for (const m of combined.matchAll(yearRegex)) {
      const year = Number.parseInt(m[1] ?? m[2] ?? "0", 10);
      if (year >= 2024 && year <= 2032) {
        const key = `${season}:${year}`;
        found.set(key, { term: season, year });
        matchedWithYear = true;
      }
    }
    if (!matchedWithYear && (bareRegex.test(title) || bareRegex.test(shortBody))) {
      found.set(`${season}:0`, { term: season, year: 0 });
    }
  }

  if (/\b(year[- ]round|off[- ]cycle)\b/i.test(combined)) {
    found.set("year_round:0", { term: "year_round", year: 0 });
  }

  // Fallback: check title season bare word (e.g. "Intern - Summer")
  if (found.size === 0) {
    for (const { season, titleRegex } of SEASON_PATTERNS) {
      if (titleRegex.test(title)) {
        found.set(`${season}:0`, { term: season, year: 0 });
      }
    }
  }

  return [...found.values()];
}

function extractWorkMode(
  title: string,
  locationHints: string[],
  workModeHint: string | undefined,
  body: string
): { value: WorkMode; confidence: number } {
  const hint = `${workModeHint ?? ""} ${locationHints.join(" ")} ${title}`.toLowerCase();
  if (/\bhybrid\b/.test(hint)) return { value: "hybrid", confidence: 0.9 };
  if (/\b(on[- ]?site|in[- ]?person|in[- ]?office)\b/.test(hint)) {
    return { value: "onsite", confidence: 0.9 };
  }
  if (/\b(remote|telework|virtual)\b/.test(hint)) return { value: "remote", confidence: 0.9 };

  const sample = body.slice(0, 4000);
  if (
    /\b(hybrid\s+(?:work|schedule|role|environment|position)|hybrid\s+\d\s+days)\b/i.test(sample)
  ) {
    return { value: "hybrid", confidence: 0.7 };
  }
  if (/\b(fully\s+remote|100%\s+remote|work\s+remotely)\b/i.test(sample)) {
    return { value: "remote", confidence: 0.7 };
  }
  if (
    /\b(on[- ]?site\s+(?:role|position|requirement|at|work|in|co-?op|intern(?:ship)?)|must\s+work\s+(?:on[- ]?site|in[- ]?(?:person|office))|(?:in[- ]?person|in[- ]?office)(?!\s+(?:interviews?|meetings?|events?|visits?|tours?|orientation))\s+(?:co-?op|intern(?:ship)?|role|position|job|work|schedule|opportunity|program|at|in|full[- ]time|\d)|work(?:ing)?\s+(?:in[- ]?person|in[- ]?office))\b/i.test(
      sample
    )
  ) {
    return { value: "onsite", confidence: 0.7 };
  }
  return { value: "unspecified", confidence: 0.3 };
}

function extractPay(body: string): {
  min: number | null;
  max: number | null;
  currency: string | null;
  period: PayPeriod;
} {
  // Hourly range e.g. "$25.00 - $35.00 per hour" / "$28-$32/hr"
  const hourly = body.match(
    /\$\s*(\d{2}(?:\.\d{1,2})?)\s*(?:-|–|—|to)\s*\$?\s*(\d{2,3}(?:\.\d{1,2})?)\s*(?:\/\s*h(?:ou)?r|per\s+hour|an\s+hour|hourly)/i
  );
  if (hourly?.[1] && hourly[2]) {
    const min = Number.parseFloat(hourly[1]);
    const max = Number.parseFloat(hourly[2]);
    if (min >= 10 && max <= 200 && max >= min) {
      return { min, max, currency: "USD", period: "hourly" };
    }
  }

  // Single hourly e.g. "$30/hour"
  const singleHourly = body.match(
    /\$\s*(\d{2}(?:\.\d{1,2})?)\s*(?:\/\s*h(?:ou)?r|per\s+hour|an\s+hour)/i
  );
  if (singleHourly?.[1]) {
    const val = Number.parseFloat(singleHourly[1]);
    if (val >= 10 && val <= 200) {
      return { min: val, max: val, currency: "USD", period: "hourly" };
    }
  }

  // Hourly range with bare USD suffix (e.g. Anduril "$24 — $40 USD")
  const hourlyUsd = body.match(
    /\$\s*(\d{2,3}(?:\.\d{1,2})?)\s*(?:-|–|—|to)\s*\$?\s*(\d{2,3}(?:\.\d{1,2})?)\s*USD\b(?!\s*(?:per\s+year|\/\s*yr|\/\s*year|annually|a\s+year|per\s+month|\/\s*mo|monthly))/i
  );
  if (hourlyUsd?.[1] && hourlyUsd[2]) {
    const min = Number.parseFloat(hourlyUsd[1]);
    const max = Number.parseFloat(hourlyUsd[2]);
    if (min >= 10 && max <= 200 && max >= min) {
      return { min, max, currency: "USD", period: "hourly" };
    }
  }

  // Annual salary range with commas e.g. "$75,000 - $110,000"
  const annual = body.match(
    /\$\s*(\d{2,3},\d{3}(?:\.\d{2})?)\s*(?:-|–|—|to)\s*\$?\s*(\d{2,3},\d{3}(?:\.\d{2})?)/
  );
  if (annual?.[1] && annual[2]) {
    const min = Number.parseFloat(annual[1].replace(/,/g, ""));
    const max = Number.parseFloat(annual[2].replace(/,/g, ""));
    if (min >= 20_000 && max <= 600_000 && max >= min) {
      return { min, max, currency: "USD", period: "annual" };
    }
  }

  // Annual salary range without commas (e.g. Eaton "$130000 - $190000 a year")
  const annualNoComma = body.match(
    /\$\s*(\d{5,6}(?:\.\d{1,2})?)\s*(?:-|–|—|to)\s*\$?\s*(\d{5,6}(?:\.\d{1,2})?)\s*(?:USD\s+)?(?:\/\s*(?:yr|year)|per\s+year|a\s+year|annually)/i
  );
  if (annualNoComma?.[1] && annualNoComma[2]) {
    const min = Number.parseFloat(annualNoComma[1]);
    const max = Number.parseFloat(annualNoComma[2]);
    if (min >= 20_000 && max <= 600_000 && max >= min) {
      return { min, max, currency: "USD", period: "annual" };
    }
  }

  // Monthly range e.g. "$4,500 - $6,000 per month" or "$4500 - $6000 a month"
  const monthly = body.match(
    /\$\s*(\d{1,2},?\d{3})\s*(?:-|–|—|to)\s*\$?\s*(\d{1,2},?\d{3})\s*(?:\/\s*mo(?:nth)?|per\s+month|a\s+month|monthly)/i
  );
  if (monthly?.[1] && monthly[2]) {
    const min = Number.parseFloat(monthly[1].replace(/,/g, ""));
    const max = Number.parseFloat(monthly[2].replace(/,/g, ""));
    if (min >= 1000 && max <= 25_000 && max >= min) {
      return { min, max, currency: "USD", period: "monthly" };
    }
  }

  return { min: null, max: null, currency: null, period: "unspecified" };
}

function extractExportAndCitizenship(
  body: string,
  title?: string
): {
  usCitizenshipRequired: boolean | null;
  exportControl: ExportControl;
  clearanceLevel: ClearanceLevel;
} {
  const combined = title ? `${title}\n${body}` : body;

  let exportControl: ExportControl = "unspecified";
  if (/\bITAR\b|International\s+Traffic\s+in\s+Arms/i.test(combined)) {
    exportControl = "itar";
  } else if (/\bEAR\b|Export\s+Administration\s+Regulations/i.test(combined)) {
    exportControl = "ear";
  } else if (/\bU\.?S\.?\s+Person\b/i.test(combined)) {
    exportControl = "us_person";
  }

  let clearanceLevel: ClearanceLevel = "unspecified";
  if (
    /\b(?:ability|eligible|eligibility)\s+to\s+obtain\s+(?:and\s+maintain\s+)?(?:a\s+)?(?:U\.?S\.?\s+)?(?:DoD\s+)?(?:TS\/SCI|Top\s+Secret|Secret)?\s*(?:security\s+)?clearance/i.test(
      combined
    )
  ) {
    clearanceLevel = "eligible";
  } else if (/\bTS\/SCI\b|Top\s+Secret\s*\/\s*Sensitive\s+Compartmented/i.test(combined)) {
    clearanceLevel = "ts_sci";
  } else if (/\bTop\s+Secret\b/i.test(combined)) {
    clearanceLevel = "top_secret";
  } else if (/\bSecret\s+(?:security\s+)?clearance|active\s+Secret\b/i.test(combined)) {
    clearanceLevel = "secret";
  } else if (/\bPublic\s+Trust\b/i.test(combined)) {
    clearanceLevel = "public_trust";
  } else if (/\bno\s+(?:security\s+)?clearance\s+required\b/i.test(combined)) {
    clearanceLevel = "none";
  }

  let usCitizenshipRequired: boolean | null = null;
  if (
    /\b(must\s+be\s+a\s+U\.?S\.?\s+citizen|U\.?S\.?\s+citizenship\s+(?:is\s+)?required|requires?\s+U\.?S\.?\s+citizenship|U\.?S\.?\s+Citizen\s+only)\b/i.test(
      combined
    )
  ) {
    usCitizenshipRequired = true;
  } else if (
    clearanceLevel === "secret" ||
    clearanceLevel === "top_secret" ||
    clearanceLevel === "ts_sci"
  ) {
    usCitizenshipRequired = true;
  } else if (/\b(visa\s+sponsorship\s+(?:is\s+)?available|will\s+sponsor)\b/i.test(combined)) {
    usCitizenshipRequired = false;
  }

  return { usCitizenshipRequired, exportControl, clearanceLevel };
}

function filterAcademicLines(text: string): string {
  return text
    .split(/\n+/)
    .filter((line) => ACADEMIC_LINE_RE.test(line))
    .join("\n");
}

function extractDegrees(title: string, body: string, qualificationsText?: string): DegreeLevel[] {
  const quals = qualificationsText?.trim() ?? "";
  const source =
    quals.length >= 40 ? `${title}\n${quals}` : `${title}\n${filterAcademicLines(body)}`;
  const degrees = new Set<DegreeLevel>();

  if (/\bassociate'?s?\s+degree\b/i.test(source) || /\b(?:A\.S\.|A\.A\.)(?=\W|$)/.test(source)) {
    degrees.add("associate");
  }
  if (
    /\b(?:bachelor'?s?(?:\s+degree|\s+or\s+master'?s?|\s+in)?|four[- ]year\s+degree|undergraduate\s+degree|pursuing\s+a\s+(?:bachelor'?s?|BS|BA))\b/i.test(
      source
    ) ||
    /\b(?:B\.S\.|B\.A\.|BS\/MS)(?=\W|$)/.test(source)
  ) {
    degrees.add("bachelors");
  }
  if (
    /\b(?:master'?s?(?:\s+degree|\s+or\s+ph\.?d\.?|\s+in)?|graduate\s+degree|pursuing\s+a\s+(?:master'?s?|MS|M\.Eng\.?))\b/i.test(
      source
    ) ||
    /\b(?:M\.S\.|M\.Eng\.?|BS\/MS|MS\/PhD)(?=\W|$)/.test(source)
  ) {
    degrees.add("masters");
  }
  if (
    /\b(?:ph\.?d\.?(?:\s+degree|\s+candidate|\s+program|\s+in)?|doctorate|doctoral\s+degree)(?=\W|$)/i.test(
      source
    ) ||
    /\bMS\/PhD\b/.test(source)
  ) {
    degrees.add("phd");
  }

  return [...degrees];
}

function extractMajors(title: string, body: string, qualificationsText?: string): MajorSlug[] {
  const quals = qualificationsText?.trim() ?? "";
  // Prefer qualifications directly; when absent, scan only academic-context lines
  // so company boilerplate or job-duty keywords do not pollute majors.
  const source =
    quals.length >= 40 ? `${title}\n${quals}` : `${title}\n${filterAcademicLines(body)}`;
  const found: MajorSlug[] = [];
  const seen = new Set<MajorSlug>();

  for (const entry of MAJOR_PATTERNS) {
    if (seen.has(entry.slug)) continue;
    if (entry.regex.test(source)) {
      seen.add(entry.slug);
      found.push(entry.slug);
    }
  }
  return found;
}

function extractGradAndClassYears(
  body: string,
  qualificationsText?: string
): {
  gradYearMin: number | null;
  gradYearMax: number | null;
  classYears: ClassYear[];
} {
  const quals = qualificationsText?.trim() ?? "";
  const classSource = quals.length >= 40 ? quals : body;
  const classYears = new Set<ClassYear>();

  // Always require explicit academic/standing phrasing even on student roles so
  // "mentor junior engineers", "senior leadership", or "first-year program" never false-positive.
  const hasAcademicList = (pattern: RegExp) => pattern.test(classSource);

  if (
    hasAcademicList(
      /\b(?:must\s+be|currently|rising|college|undergrad(?:uate)?|enrolled)\s+(?:a\s+)?freshm[ae]n\b|\bfreshm[ae]n\s+(?:standing|year|student|or\s+sophomore|,\s*sophomore)\b|\b1st[- ]year\s+(?:student|undergrad(?:uate)?)\b/i
    )
  ) {
    classYears.add("freshman");
  }
  if (
    hasAcademicList(
      /\b(?:must\s+be|currently|rising|college|undergrad(?:uate)?|enrolled)\s+(?:a\s+)?sophomore\b|\bsophomore\s+(?:standing|year|student|or\s+junior|,\s*junior)\b|\b2nd[- ]year\s+(?:student|undergrad(?:uate)?)\b/i
    )
  ) {
    classYears.add("sophomore");
  }
  if (
    hasAcademicList(
      /\b(?:must\s+be|currently|rising|college|undergrad(?:uate)?|enrolled)\s+(?:a\s+)?junior\b|\bjunior\s+(?:standing|year|student|or\s+senior|,\s*senior)\b|\bsophomore,?\s+junior,?\s+(?:or|and)\s+senior\b|\b3rd[- ]year\s+(?:student|undergrad(?:uate)?)\b/i
    )
  ) {
    classYears.add("junior");
  }
  if (
    hasAcademicList(
      /\b(?:must\s+be|currently|rising|college|undergrad(?:uate)?|enrolled)\s+(?:a\s+)?senior\b|\bsenior\s+(?:standing|year|student)\b|\b(?:junior|sophomore,?\s+junior),?\s+(?:or|and)\s+senior\b|\b4th[- ]year\s+(?:student|undergrad(?:uate)?)\b/i
    )
  ) {
    classYears.add("senior");
  }
  if (
    hasAcademicList(
      /\b(?:currently\s+enrolled\s+in|pursuing)\s+(?:a\s+|an\s+)?(?:graduate|master'?s|ph\.?d\.?|doctoral)(?:\s+level)?\s+(?:degree|program)\b|\b(?:must\s+be|open\s+to|seeking)\s+(?:a\s+)?(?:graduate|master'?s)\s+student\b|\bph\.?d\.?\s+candidates?\b/i
    )
  ) {
    classYears.add("grad");
  }

  const gradMatches = [
    ...body.matchAll(
      /graduat(?:e|ing|ion)\s+(?:date\s+)?(?:of\s+|in\s+|between\s+|no\s+earlier\s+than\s+|by\s+)?(?:[a-z]+\s+)?(20[2-3]\d)(?:\s*(?:-|–|to|and|or|\/)\s*(?:[a-z]+\s+)?(20[2-3]\d))?/gi
    ),
  ];

  const years: number[] = [];
  for (const m of gradMatches) {
    const y1 = m[1] ? Number.parseInt(m[1], 10) : NaN;
    const y2 = m[2] ? Number.parseInt(m[2], 10) : NaN;
    if (y1 >= 2025 && y1 <= 2033) years.push(y1);
    if (y2 >= 2025 && y2 <= 2033) years.push(y2);
  }

  return {
    gradYearMin: years.length > 0 ? Math.min(...years) : null,
    gradYearMax: years.length > 0 ? Math.max(...years) : null,
    classYears: [...classYears],
  };
}

function extractSkills(body: string): string[] {
  const found: string[] = [];
  for (const skill of SKILL_PATTERNS) {
    if (skill.regex.test(body)) {
      found.push(skill.label);
    }
  }
  return found;
}

function extractQualificationsSection(descriptionText: string): string {
  const match = descriptionText.match(
    /(?:(?:basic|minimum|required)\s+(?:qualifications|requirements|skills)|qualifications\s+you\s+must\s+have|you\s+must\s+have|what\s+you(?:'ll|\s+will)\s+need)[:\s]*\n([\s\S]{40,2500}?)(?:\n(?:preferred|desired|bonus|additional|qualifications\s+we\s+(?:prefer|value)|we\s+value|essential\s+functions|important\s+notice|about\s+us|benefits|compensation|pay\s+range|salary|what\s+we\s+offer|equal\s+opportunity|eeo)|$)/i
  );
  if (match?.[1]) return match[1].trim();
  const fallback = descriptionText.match(
    /(?:qualifications|requirements)[:\s]*\n([\s\S]{40,2000}?)(?:\n\n[A-Z][A-Za-z\s]{2,40}:|$)/i
  );
  return fallback?.[1]?.trim() ?? "";
}

const SNIPPET_ROLE_HEADING_RE =
  /(?:^|\n)[ \t]*(?:ABOUT\s+THE\s+(?:JOB|ROLE|POSITION|OPPORTUNITY)|THE\s+(?:ROLE|OPPORTUNITY)|ROLE\s+(?:SUMMARY|OVERVIEW)|POSITION\s+SUMMARY|JOB\s+SUMMARY|SUMMARY\s+OF\s+ROLE|WHAT\s+YOU(?:'LL|\s+WILL)\s+DO|YOUR\s+IMPACT|RESPONSIBILITIES|KEY\s+RESPONSIBILITIES)[: \t]*\n+/i;

const SNIPPET_BOILERPLATE_RE =
  /^(?:about\s+[a-z0-9 &.,'-]{2,40}$|company\s+overview:?$|who\s+we\s+are:?$|job\s+description(?:\s+summary)?\.?$|role\s+description\.?$|position\s+description\.?$|come\s+start\s+your\s+career\b|are\s+you\s+(?:ready|passionate)\b|at\s+[a-z0-9 &.,'-]{2,40},\s+we\s+believe\b|through\s+hands-on\s+learning\s+experiences\b|skills:\s|[a-z0-9 &.,'-]{2,50}\s+is\s+(?:a|an|the)\s+(?:defense|aerospace|global|leading|premier|nonprofit|innovative|national|world(?:'s)?|technology|engineering)\b)/i;

function cleanSnippetText(text: string): string {
  return text
    .replace(/^[•\-–—*]\s+/, "")
    .replace(/\s+/g, " ")
    .replace(/[:;]\s*$/, "")
    .trim();
}

function truncateAtWord(text: string, maxLen: number): string {
  const cleaned = cleanSnippetText(text);
  if (cleaned.length <= maxLen) return cleaned;
  const cut = cleaned.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxLen * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[,:;]\s*$/, "").trim()}…`;
}

function buildSummarySnippet(descriptionText: string, maxLen = 240): string {
  if (!descriptionText) return "";

  // Strip trailing Phenom "Skills: ..." appendix when real prose precedes it.
  const withoutTrailingSkills = descriptionText.replace(/\n{1,2}Skills:\s[^\n]+$/i, "").trim();
  const baseText = withoutTrailingSkills.length >= 40 ? withoutTrailingSkills : descriptionText;

  // Prefer the first substantive paragraph right after an explicit role heading
  // (e.g. Anduril's "ABOUT THE JOB").
  const headingMatch = baseText.match(SNIPPET_ROLE_HEADING_RE);
  if (headingMatch && headingMatch.index !== undefined) {
    const after = baseText.slice(headingMatch.index + headingMatch[0].length).trim();
    const firstPara = after.split(/\n{2,}/)[0]?.trim() ?? "";
    if (firstPara.length >= 40) {
      return truncateAtWord(firstPara, maxLen);
    }
    if (after.length >= 40) {
      return truncateAtWord(after, maxLen);
    }
  }

  // Strip leading generic labels like "Job Description Summary. Job Description."
  const stripped = baseText
    .replace(/^(?:\s*(?:job|role|position)\s+description(?:\s+summary)?\.?\s*)+/i, "")
    .replace(/^\s*about\s+[a-z0-9 &.,'-]{2,40}\s*\n+/i, "")
    .trim();

  // If still starting with a generic opener sentence ("Come start your career...!"), skip it.
  const paragraphs = stripped
    .split(/\n{2,}|\n(?=[A-Z])/)
    .map((p) => p.replace(/^about\s+[a-z0-9 &.,'-]{2,40}\s+/i, "").trim())
    .filter((p) => p.length > 0);

  const nonBoilerplate = paragraphs.find((p) => p.length >= 45 && !SNIPPET_BOILERPLATE_RE.test(p));
  if (nonBoilerplate) {
    return truncateAtWord(nonBoilerplate, maxLen);
  }

  // Skip an enthusiastic single-sentence opener when substantive text follows it.
  const openerSkipped = stripped
    .replace(
      /^(?:come\s+start\s+your\s+career[^.!?]*[.!?]\s*|through\s+hands-on\s+learning[^.!?]*[.!?]\s*|are\s+you\s+(?:ready|passionate)[^.!?]*[.!?]\s*)/i,
      ""
    )
    .trim();
  if (openerSkipped.length >= 45) {
    return truncateAtWord(openerSkipped, maxLen);
  }

  return truncateAtWord(stripped || baseText, maxLen);
}

export async function extractJobDeterministically(
  detail: RawJobDetail,
  _studentRoleTypes: readonly RoleType[]
): Promise<ExtractedJob> {
  const descriptionText = detail.descriptionText?.trim() || htmlToText(detail.descriptionHtml);
  const explicitQuals = detail.qualificationsText?.trim() || htmlToText(detail.qualificationsHtml);
  const qualificationsText = explicitQuals || extractQualificationsSection(descriptionText);
  // Include separate ATS qualifications (e.g. Oracle HCM ExternalQualificationsStr)
  // when extracting degrees, grad years, skills, pay, and compliance fields.
  const fullText = explicitQuals ? `${descriptionText}\n\n${explicitQuals}` : descriptionText;
  const locations = normalizeLocations(detail.locationHints ?? []);
  const isUs = locations.length === 0 ? false : locations.some((l) => l.isUs);

  const roleResult = extractRoleType(detail.title, detail.employmentType, descriptionText);
  const workModeResult = extractWorkMode(
    detail.title,
    detail.locationHints ?? [],
    detail.workModeHint,
    fullText
  );
  const payExtracted = extractPay(fullText);
  const payMin = detail.payMin ?? payExtracted.min;
  const payMax = detail.payMax ?? payExtracted.max;
  const payCurrency = detail.payCurrency ?? payExtracted.currency;
  const payPeriod =
    detail.payPeriod && detail.payPeriod !== "unspecified" ? detail.payPeriod : payExtracted.period;

  const { usCitizenshipRequired, exportControl, clearanceLevel } = extractExportAndCitizenship(
    fullText,
    detail.title
  );
  const degreeLevels = extractDegrees(detail.title, fullText, qualificationsText);
  const majors = extractMajors(detail.title, descriptionText, qualificationsText);
  const terms = extractTerms(detail.title, fullText);
  const { gradYearMin, gradYearMax, classYears } = extractGradAndClassYears(
    fullText,
    qualificationsText
  );
  const skills = extractSkills(fullText);

  const postedAt = normalizePostedDate(detail.postedAt);
  const expiresAt = normalizePostedDate(detail.expiresAt);

  const hashInput = JSON.stringify({
    title: detail.title,
    locations: locations.map((l) => l.canonicalKey).toSorted(),
    descriptionText: descriptionText.slice(0, 12_000),
    qualificationsText: qualificationsText.slice(0, 4_000),
    payMin,
    payMax,
  });
  const contentHash = await sha256Hex(hashInput);

  const provenance: Record<string, ExtractionProvenance> = {
    roleType: {
      source: detail.employmentType ? "ats" : "regex",
      confidence: roleResult.confidence,
    },
    workMode: {
      source: detail.workModeHint ? "ats" : "regex",
      confidence: workModeResult.confidence,
    },
    pay: {
      source: detail.payMin != null || detail.payMax != null ? "ats" : "regex",
      confidence: payMin != null || payMax != null ? 0.9 : 0,
    },
    exportControl: { source: "regex", confidence: exportControl === "unspecified" ? 0 : 0.85 },
    clearanceLevel: { source: "regex", confidence: clearanceLevel === "unspecified" ? 0 : 0.85 },
    degreeLevels: { source: "regex", confidence: degreeLevels.length > 0 ? 0.85 : 0 },
    classYears: { source: "regex", confidence: classYears.length > 0 ? 0.85 : 0 },
    majors: { source: "regex", confidence: majors.length > 0 ? 0.85 : 0 },
  };

  return {
    externalId: detail.externalId,
    title: detail.title.trim(),
    department: detail.department?.trim() || null,
    sourceUrl: detail.sourceUrl,
    applyUrl: detail.applyUrl ?? detail.sourceUrl,
    roleType: roleResult.value,
    workMode: workModeResult.value,
    payMin,
    payMax,
    payCurrency,
    payPeriod,
    usCitizenshipRequired,
    exportControl,
    clearanceLevel,
    gradYearMin,
    gradYearMax,
    classYears,
    degreeLevels,
    majors,
    terms,
    skills,
    locations,
    isUs,
    descriptionText,
    qualificationsText,
    summarySnippet: buildSummarySnippet(descriptionText),
    postedAt,
    expiresAt,
    contentHash,
    provenance,
  };
}
