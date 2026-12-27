export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

export function parseJsonUnknown(raw: string | null | undefined): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

export function parseJsonStringArray(raw: string | null | undefined): string[] {
  const parsed = parseJsonUnknown(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is string => typeof item === "string");
}

export function parseJsonRecord(raw: string | null | undefined): Record<string, unknown> {
  const parsed = parseJsonUnknown(raw);
  return isRecord(parsed) ? parsed : {};
}

export function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

export function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

export function isOneOf<T extends string>(
  allowed: readonly T[],
  value: string | null | undefined
): value is T {
  return typeof value === "string" && allowed.some((item) => item === value);
}
