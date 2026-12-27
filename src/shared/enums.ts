export const ADAPTER_TYPES = [
  "greenhouse",
  "ashby",
  "lever",
  "workday",
  "oracle_hcm",
  "phenom",
  "eightfold",
  "usajobs",
  "successfactors",
  "radancy",
  "icims",
  "json_ld_html",
] as const;
export type AdapterType = (typeof ADAPTER_TYPES)[number];

export const SECTOR_TAGS = [
  "propulsion",
  "defense",
  "autonomy",
  "uas",
  "space",
  "avionics",
  "structures",
  "materials",
  "manufacturing",
  "research",
  "evtol",
  "robotics",
  "systems",
] as const;

export const ROLE_TYPES = [
  "internship",
  "coop",
  "fellowship",
  "rotational",
  "new_grad",
  "full_time",
  "part_time",
  "contract",
  "other",
] as const;
export type RoleType = (typeof ROLE_TYPES)[number];

export const ROLE_LABELS: Record<RoleType, string> = {
  internship: "Internship",
  coop: "Co-op",
  fellowship: "Fellowship",
  rotational: "Rotational",
  new_grad: "New Grad",
  full_time: "Full-time",
  part_time: "Part-time",
  contract: "Contract",
  other: "Other",
};

export const WORK_MODES = ["onsite", "hybrid", "remote", "unspecified"] as const;
export type WorkMode = (typeof WORK_MODES)[number];

export const WORK_MODE_LABELS: Record<WorkMode, string> = {
  onsite: "On-site",
  hybrid: "Hybrid",
  remote: "Remote",
  unspecified: "Unspecified",
};

export const PAY_PERIODS = ["hourly", "monthly", "annual", "unspecified"] as const;
export type PayPeriod = (typeof PAY_PERIODS)[number];

export const EXPORT_CONTROLS = ["none", "itar", "ear", "us_person", "unspecified"] as const;
export type ExportControl = (typeof EXPORT_CONTROLS)[number];

export const EXPORT_CONTROL_LABELS: Record<ExportControl, string> = {
  none: "None",
  itar: "ITAR",
  ear: "EAR",
  us_person: "U.S. Person",
  unspecified: "Unspecified",
};

export const CLEARANCE_LEVELS = [
  "none",
  "public_trust",
  "secret",
  "top_secret",
  "ts_sci",
  "eligible",
  "unspecified",
] as const;
export type ClearanceLevel = (typeof CLEARANCE_LEVELS)[number];

export const CLEARANCE_LABELS: Record<ClearanceLevel, string> = {
  none: "None required",
  public_trust: "Public Trust",
  secret: "Secret",
  top_secret: "Top Secret",
  ts_sci: "TS/SCI",
  eligible: "Clearance Eligible",
  unspecified: "Unspecified",
};

export const TERM_SEASONS = ["summer", "fall", "spring", "winter", "year_round"] as const;
export type TermSeason = (typeof TERM_SEASONS)[number];

export const TERM_LABELS: Record<TermSeason, string> = {
  summer: "Summer",
  fall: "Fall",
  spring: "Spring",
  winter: "Winter",
  year_round: "Year-round",
};

export const DEGREE_LEVELS = ["associate", "bachelors", "masters", "phd"] as const;
export type DegreeLevel = (typeof DEGREE_LEVELS)[number];

export const DEGREE_LABELS: Record<DegreeLevel, string> = {
  associate: "Associate",
  bachelors: "Bachelor's",
  masters: "Master's",
  phd: "PhD",
};

export const MAJOR_SLUGS = [
  "aerospace",
  "mechanical",
  "electrical",
  "computer_science",
  "software",
  "systems",
  "materials",
  "manufacturing",
  "industrial",
  "chemical",
  "physics",
  "math",
  "robotics",
  "civil",
  "other",
] as const;
export type MajorSlug = (typeof MAJOR_SLUGS)[number];

export const MAJOR_LABELS: Record<MajorSlug, string> = {
  aerospace: "Aerospace",
  mechanical: "Mechanical",
  electrical: "Electrical",
  computer_science: "Computer Science",
  software: "Software",
  systems: "Systems",
  materials: "Materials",
  manufacturing: "Manufacturing",
  industrial: "Industrial",
  chemical: "Chemical",
  physics: "Physics",
  math: "Math / Stats",
  robotics: "Robotics / Controls",
  civil: "Civil / Structural",
  other: "Other",
};

export const CLASS_YEARS = ["freshman", "sophomore", "junior", "senior", "grad"] as const;
export type ClassYear = (typeof CLASS_YEARS)[number];

export const CITIZENSHIP_FILTERS = ["required", "not_required", "unspecified"] as const;
export const SORT_OPTIONS = ["relevance", "newest", "pay"] as const;

export function lookupLabel(map: Record<string, string>, key: string): string {
  return map[key] ?? key;
}
