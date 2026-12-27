import { STATE_CODES, US_STATES } from "../shared/locations.ts";

export interface ParsedLocationDisplay {
  displayName: string;
  label: string;
  state: string | null;
}

export interface LocationStateGroup {
  key: string;
  label: string;
  isFocus: boolean;
  isOhio: boolean;
  entries: string[];
}

export interface LocationSummary {
  visible: ParsedLocationDisplay[];
  hiddenCount: number;
  totalCount: number;
  stateCount: number;
  groups: LocationStateGroup[];
  focusState: string;
}

const CITY_STATE_RE = /^(.+),\s*([A-Z]{2})(?:\s+\((Remote)\))?$/;
const REMOTE_STATE_RE = /^Remote,\s*([A-Z]{2})$/i;

export function parseLocationDisplay(displayName: string): ParsedLocationDisplay {
  const trimmed = displayName.trim();
  const cityState = trimmed.match(CITY_STATE_RE);
  if (cityState && cityState[1] && cityState[2] && STATE_CODES.has(cityState[2])) {
    const suffix = cityState[3] ? ` (${cityState[3]})` : "";
    return {
      displayName: trimmed,
      label: `${cityState[1].trim()}${suffix}`,
      state: cityState[2],
    };
  }

  const remoteState = trimmed.match(REMOTE_STATE_RE);
  if (remoteState && remoteState[1]) {
    const code = remoteState[1].toUpperCase();
    if (STATE_CODES.has(code)) {
      return { displayName: trimmed, label: "Remote", state: code };
    }
  }

  const fullState = US_STATES[trimmed.toLowerCase()];
  if (fullState) {
    return { displayName: trimmed, label: trimmed, state: fullState };
  }

  return { displayName: trimmed, label: trimmed, state: null };
}

export function groupLocationsByState<T>(
  items: T[],
  extract: (item: T) => { label: string; state: string | null },
  focusState = "OH"
): { groups: LocationStateGroup[]; stateCount: number } {
  const target = focusState.toUpperCase();
  const byKey = new Map<string, { label: string; isState: boolean; entries: string[] }>();
  const distinctStates = new Set<string>();

  for (const item of items) {
    const { label, state } = extract(item);
    const trimmed = label.trim();
    if (!trimmed) continue;
    if (state && STATE_CODES.has(state)) {
      distinctStates.add(state);
      const existing = byKey.get(state);
      if (existing) existing.entries.push(trimmed);
      else byKey.set(state, { label: state, isState: true, entries: [trimmed] });
    } else {
      const key = "other";
      const existing = byKey.get(key);
      if (existing) existing.entries.push(trimmed);
      else byKey.set(key, { label: "Other", isState: false, entries: [trimmed] });
    }
  }

  const groups: LocationStateGroup[] = [...byKey.entries()]
    .toSorted(([keyA, a], [keyB, b]) => {
      if (keyA === target) return -1;
      if (keyB === target) return 1;
      if (a.isState !== b.isState) return a.isState ? -1 : 1;
      return a.label.localeCompare(b.label);
    })
    .map(([key, g]) => ({
      key,
      label: g.label,
      isFocus: key === target,
      isOhio: key === "OH",
      entries: g.entries,
    }));

  return { groups, stateCount: distinctStates.size };
}

export function summarizeLocationsText(
  locationsText: string,
  options?: {
    maxVisible?: number | undefined;
    focusState?: string | undefined;
  }
): LocationSummary {
  const focusState = (options?.focusState ?? "OH").toUpperCase();
  const maxVisible = options?.maxVisible ?? 2;

  const seen = new Set<string>();
  const parsed: ParsedLocationDisplay[] = [];
  for (const raw of locationsText.split(" • ")) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    parsed.push(parseLocationDisplay(trimmed));
  }

  const matching: ParsedLocationDisplay[] = [];
  const rest: ParsedLocationDisplay[] = [];
  for (const item of parsed) {
    if (item.state === focusState) matching.push(item);
    else rest.push(item);
  }
  const prioritized = [...matching, ...rest];
  const { groups, stateCount } = groupLocationsByState(prioritized, (p) => p, focusState);

  let visibleCount: number;
  if (prioritized.length <= 3) {
    visibleCount = prioritized.length;
  } else if (matching.length === 1) {
    visibleCount = 1;
  } else {
    visibleCount = Math.min(maxVisible, prioritized.length);
  }

  return {
    visible: prioritized.slice(0, visibleCount),
    hiddenCount: prioritized.length - visibleCount,
    totalCount: prioritized.length,
    stateCount,
    groups,
    focusState,
  };
}
