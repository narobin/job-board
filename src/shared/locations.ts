import type { NormalizedLocation } from "./types/domain.ts";

export const US_STATES: Record<string, string> = {
  alabama: "AL",
  alaska: "AK",
  arizona: "AZ",
  arkansas: "AR",
  california: "CA",
  colorado: "CO",
  connecticut: "CT",
  delaware: "DE",
  "district of columbia": "DC",
  florida: "FL",
  georgia: "GA",
  hawaii: "HI",
  idaho: "ID",
  illinois: "IL",
  indiana: "IN",
  iowa: "IA",
  kansas: "KS",
  kentucky: "KY",
  louisiana: "LA",
  maine: "ME",
  maryland: "MD",
  massachusetts: "MA",
  michigan: "MI",
  minnesota: "MN",
  mississippi: "MS",
  missouri: "MO",
  montana: "MT",
  nebraska: "NE",
  nevada: "NV",
  "new hampshire": "NH",
  "new jersey": "NJ",
  "new mexico": "NM",
  "new york": "NY",
  "north carolina": "NC",
  "north dakota": "ND",
  ohio: "OH",
  oklahoma: "OK",
  oregon: "OR",
  pennsylvania: "PA",
  "rhode island": "RI",
  "south carolina": "SC",
  "south dakota": "SD",
  tennessee: "TN",
  texas: "TX",
  utah: "UT",
  vermont: "VT",
  virginia: "VA",
  washington: "WA",
  "west virginia": "WV",
  wisconsin: "WI",
  wyoming: "WY",
  "puerto rico": "PR",
};

export const STATE_CODES = new Set(Object.values(US_STATES));

const STATE_CODE_TO_NAME: Record<string, string> = Object.fromEntries(
  Object.entries(US_STATES).map(([name, code]) => [
    code,
    name.replace(/\b\w/g, (c) => c.toUpperCase()),
  ])
);

const OHIO_METROS: Array<{ metro: string; cities: string[] }> = [
  {
    metro: "Dayton / Wright-Patterson",
    cities: [
      "dayton",
      "beavercreek",
      "fairborn",
      "wright-patterson",
      "wright-patterson afb",
      "wpafb",
      "vandalia",
      "kettering",
      "centerville",
      "miamisburg",
      "huber heights",
      "troy",
      "tipp city",
      "springfield",
      "xenia",
      "enon",
      "moraine",
      "oakwood",
      "englewood",
      "piqua",
      "sidney",
      "urbana",
    ],
  },
  {
    metro: "Cincinnati / Evendale",
    cities: [
      "cincinnati",
      "evendale",
      "west chester",
      "blue ash",
      "mason",
      "sharonville",
      "springdale",
      "fairfield",
      "hamilton",
      "middletown",
      "lebanon",
      "loveland",
      "batavia",
      "milford",
      "norwood",
      "peebles",
    ],
  },
  {
    metro: "Cleveland / Northeast Ohio",
    cities: [
      "cleveland",
      "beachwood",
      "euclid",
      "mayfield heights",
      "mayfield",
      "independence",
      "strongsville",
      "parma",
      "westlake",
      "solon",
      "brook park",
      "middleburg heights",
      "wickliffe",
      "mentor",
      "willoughby",
      "highland heights",
      "elyria",
      "lorain",
      "lakewood",
      "rocky river",
      "geneva",
      "twinsburg",
      "berea",
      "north olmsted",
    ],
  },
  {
    metro: "Columbus / Central Ohio",
    cities: [
      "columbus",
      "dublin",
      "westerville",
      "grove city",
      "hilliard",
      "new albany",
      "gahanna",
      "reynoldsburg",
      "upper arlington",
      "west jefferson",
      "pickaway county",
      "ashville",
      "circleville",
      "lockbourne",
      "heath",
      "newark",
      "marysville",
      "delaware",
      "powell",
      "worthington",
      "lancaster",
    ],
  },
  {
    metro: "Akron / Canton",
    cities: [
      "akron",
      "barberton",
      "canton",
      "north canton",
      "cuyahoga falls",
      "stow",
      "kent",
      "hudson",
      "orrville",
      "wooster",
      "medina",
      "brunswick",
      "massillon",
      "alliance",
      "tallmadge",
      "niles",
      "youngstown",
      "warren",
    ],
  },
  {
    metro: "Toledo / Northwest Ohio",
    cities: ["toledo", "perrysburg", "maumee", "findlay", "lima", "bowling green"],
  },
];

const NON_US_COUNTRIES = [
  "canada",
  "united kingdom",
  "uk",
  "germany",
  "france",
  "india",
  "mexico",
  "china",
  "japan",
  "singapore",
  "australia",
  "ireland",
  "poland",
  "czech",
  "brazil",
  "israel",
  "italy",
  "spain",
  "netherlands",
  "switzerland",
  "austria",
  "sweden",
  "norway",
  "denmark",
  "finland",
  "belgium",
  "korea",
  "taiwan",
  "malaysia",
  "philippines",
  "hungary",
  "romania",
  "turkey",
  "uae",
  "saudi arabia",
  "new zealand",
  "south africa",
  "colombia",
  "costa rica",
  "argentina",
  "chile",
];

const NON_US_COUNTRY_RE = new RegExp(`\\b(?:${NON_US_COUNTRIES.join("|")})\\b`, "i");

const OHIO_CITY_TO_METRO = new Map<string, string>();
const OHIO_METRO_ENTRIES: Array<{ metro: string; cities: string[] }> = [];
for (const entry of OHIO_METROS) {
  OHIO_METRO_ENTRIES.push(entry);
  for (const city of entry.cities) {
    OHIO_CITY_TO_METRO.set(city, entry.metro);
  }
}

function slugifyPart(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function titleCaseCity(city: string): string {
  return city
    .trim()
    .replace(/\bafb\b/gi, "AFB")
    .replace(/\s+/g, " ")
    .replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

function resolveOhioMetro(city: string | null): string | null {
  if (!city) return null;
  const normalized = city.toLowerCase().trim();
  const exact = OHIO_CITY_TO_METRO.get(normalized);
  if (exact) return exact;
  for (const entry of OHIO_METRO_ENTRIES) {
    if (entry.cities.some((c) => normalized.includes(c))) {
      return entry.metro;
    }
  }
  return null;
}

/**
 * Normalizes a single raw location string (e.g. "Dayton, Ohio, USA, 45402"
 * or "Evendale, OH" or "Remote - US") into a canonical location record.
 */
export function normalizeLocation(rawInput: string): NormalizedLocation | null {
  const raw = rawInput.trim().replace(/\s+/g, " ");
  if (!raw) return null;

  const lower = raw.toLowerCase();
  const isRemote = /\b(remote|virtual|telework|work from home|anywhere)\b/i.test(raw);

  // Strip trailing zip codes and noise like "USA, 44122" or "United States of America"
  const parts = raw
    .split(/[,;/|]/)
    .map((p) => p.trim())
    .filter((p) => p && !/^\d{5}(-\d{4})?$/.test(p));

  const explicitlyUs = /\b(united states|u\.s\.a\.?|usa|\bus\b)\b/i.test(raw);
  const explicitlyNonUs = NON_US_COUNTRY_RE.test(lower);

  // Attempt to identify US state
  let state: string | null = null;
  let stateIndex = -1;

  for (let i = parts.length - 1; i >= 0; i--) {
    const rawPart = parts[i];
    if (!rawPart) continue;
    const part = rawPart.replace(/\b\d{5}(-\d{4})?\b/g, "").trim();
    const upper = part.toUpperCase();
    const lowerPart = part.toLowerCase();

    // ISO 3166-2 subdivision format, e.g. "US-OH"
    const isoSub = upper.match(/^US-([A-Z]{2})$/);
    if (isoSub && isoSub[1] && STATE_CODES.has(isoSub[1])) {
      state = isoSub[1];
      stateIndex = i;
      break;
    }

    const mappedState = US_STATES[lowerPart];
    if (mappedState) {
      state = mappedState;
      stateIndex = i;
      break;
    }
    if (STATE_CODES.has(upper) && part.length === 2) {
      state = upper;
      stateIndex = i;
      break;
    }
    // Match patterns like "OH 45402" or "Ohio USA"
    const embedded = part.match(/\b([A-Z]{2})\b/);
    if (embedded && embedded[1] && STATE_CODES.has(embedded[1]) && !explicitlyNonUs) {
      // Avoid matching "IN" or "OR" inside generic phrases unless clearly trailing
      if (i >= 1 || /\d{5}/.test(part)) {
        state = embedded[1];
        stateIndex = i;
        break;
      }
    }
  }

  // Handle "Remote" with no state
  if (isRemote && !state) {
    if (explicitlyNonUs && !explicitlyUs) {
      return {
        canonicalKey: `nonus|remote|${slugifyPart(raw)}`,
        city: null,
        state: null,
        country: "INTL",
        metroArea: null,
        displayName: raw,
        isUs: false,
        isRemote: true,
        raw,
      };
    }
    return {
      canonicalKey: "us|__remote__|remote",
      city: null,
      state: null,
      country: "US",
      metroArea: null,
      displayName: "Remote (US)",
      isUs: true,
      isRemote: true,
      raw,
    };
  }

  if (explicitlyNonUs && !state && !explicitlyUs) {
    return {
      canonicalKey: `intl|${slugifyPart(raw)}`,
      city: parts[0] ? titleCaseCity(parts[0]) : null,
      state: null,
      country: "INTL",
      metroArea: null,
      displayName: raw,
      isUs: false,
      isRemote,
      raw,
    };
  }

  // Guess city from part preceding state
  let city: string | null = null;
  if (stateIndex > 0) {
    const rawCity = parts[stateIndex - 1];
    const candidate = (rawCity ?? "")
      .replace(/\b(remote|hybrid|onsite|on-site|usa|us|united states|metro|area)\b/gi, "")
      .replace(/^[-–—\s]+|[-–—\s]+$/g, "")
      .trim();
    if (candidate && candidate.length >= 2 && candidate.length <= 60) {
      city = titleCaseCity(candidate);
    }
  }

  const isUs = Boolean(state || explicitlyUs);
  if (!isUs && !state) {
    // Unknown format (e.g. "2 Locations" or non-US city only)
    return {
      canonicalKey: `unknown|${slugifyPart(raw)}`,
      city: null,
      state: null,
      country: "UNKNOWN",
      metroArea: null,
      displayName: raw,
      isUs: false,
      isRemote,
      raw,
    };
  }

  const metroArea = state === "OH" ? resolveOhioMetro(city) : null;

  const canonicalKey = state
    ? `us|${state.toLowerCase()}|${city ? slugifyPart(city) : isRemote ? "__remote__" : "__state__"}`
    : isRemote
      ? "us|__remote__|remote"
      : "us|__unspecified__|us";

  const displayName =
    city && state
      ? isRemote
        ? `${city}, ${state} (Remote)`
        : `${city}, ${state}`
      : state
        ? isRemote
          ? `Remote, ${state}`
          : (STATE_CODE_TO_NAME[state] ?? state)
        : isRemote
          ? "Remote (US)"
          : "United States";

  return {
    canonicalKey,
    city,
    state,
    country: "US",
    metroArea,
    displayName,
    isUs: true,
    isRemote,
    raw,
  };
}

const PLACEHOLDER_LOCATION_RE =
  /^(?:\d+\s+locations?|multiple\s+locations?|various\s+locations?|tbd|n\/a)$/i;

export function isPlaceholderLocation(raw: string): boolean {
  return PLACEHOLDER_LOCATION_RE.test(raw.trim());
}

/**
 * Deduplicates and normalizes a list of raw location strings.
 */
export function normalizeLocations(rawList: string[]): NormalizedLocation[] {
  const byKey = new Map<string, NormalizedLocation>();
  const subItemsAll: string[] = [];
  for (const item of rawList) {
    // Split multi-location strings separated by semicolons or pipes
    const subItems =
      item.includes(";") || item.includes("|")
        ? item
            .split(/[;|]/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [item];
    subItemsAll.push(...subItems);
  }

  const concrete = subItemsAll.filter((s) => !isPlaceholderLocation(s));
  const toProcess = concrete.length > 0 ? concrete : subItemsAll;

  for (const sub of toProcess) {
    const normalized = normalizeLocation(sub);
    if (normalized && !byKey.has(normalized.canonicalKey)) {
      byKey.set(normalized.canonicalKey, normalized);
    }
  }
  return [...byKey.values()];
}
