import type { Clock, Logger } from "../shared/types/deps.ts";

export const systemClock: Clock = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

export function createLogger(
  scope: Record<string, unknown> = {},
  clock: Clock = systemClock
): Logger {
  const emit = (level: "info" | "warn" | "error", msg: string, meta?: Record<string, unknown>) => {
    const entry = JSON.stringify({
      ts: clock.nowIso(),
      level,
      ...scope,
      msg,
      ...meta,
    });
    if (level === "error") console.error(entry);
    else if (level === "warn") console.warn(entry);
    else console.log(entry);
  };

  return {
    info: (msg, meta) => emit("info", msg, meta),
    warn: (msg, meta) => emit("warn", msg, meta),
    error: (msg, meta) => emit("error", msg, meta),
  };
}
