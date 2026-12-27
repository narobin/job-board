import type { AppConfig } from "../../shared/config.ts";
import type { Clock, ConcurrencyRunner, Logger } from "../../shared/types/deps.ts";
import type { ScrapeContext, ScrapeCredentials } from "../ats/types.ts";
import { createLogger, systemClock } from "../runtime.ts";

export class HttpError extends Error {
  status: number;
  url: string;
  retryAfterMs?: number | undefined;

  constructor(
    status: number,
    statusText: string,
    url: string,
    bodyPreview: string,
    retryAfterMs?: number
  ) {
    super(`HTTP ${status} ${statusText} for ${url}: ${bodyPreview.slice(0, 200)}`);
    this.name = "HttpError";
    this.status = status;
    this.url = url;
    this.retryAfterMs = retryAfterMs;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(header: string | null, maxRetryAfterMs: number): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(maxRetryAfterMs, Number.parseInt(trimmed, 10) * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.min(maxRetryAfterMs, Math.max(500, dateMs - Date.now()));
  }
  return undefined;
}

function computeBackoffMs(
  attempt: number,
  http: Pick<AppConfig["http"], "maxRetryAfterMs" | "retryBaseDelayMs">,
  status?: number,
  retryAfterMs?: number
): number {
  if (retryAfterMs !== undefined) return retryAfterMs;
  const base = status === 429 ? Math.max(2000, http.retryBaseDelayMs * 4) : http.retryBaseDelayMs;
  const exp = Math.min(http.maxRetryAfterMs, base * 2 ** attempt);
  const jitter = Math.floor(Math.random() * 400);
  return Math.min(http.maxRetryAfterMs, exp + jitter);
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const contentLengthHeader = response.headers.get("Content-Length");
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel();
      throw new Error(`Response exceeded max size of ${maxBytes} bytes`);
    }
  }

  const reader = response.body?.getReader() as ReadableStreamDefaultReader<Uint8Array> | undefined;
  if (!reader) return "";
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  try {
    for (let readResult = await reader.read(); !readResult.done; readResult = await reader.read()) {
      const chunk = readResult.value;
      if (!(chunk instanceof Uint8Array)) continue;
      total += chunk.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Response exceeded max size of ${maxBytes} bytes`);
      }
      text += decoder.decode(chunk, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  return text;
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  http: AppConfig["http"]
): Promise<Response> {
  let lastError: unknown;
  // Give 429 rate-limit responses extra patience while still bounding runtime.
  const maxAttempts = Math.max(http.retryAttempts + 1, 4);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers = new Headers(init.headers);
      if (!headers.has("User-Agent")) {
        headers.set("User-Agent", http.userAgent);
      }

      const res = await fetch(url, {
        ...init,
        headers,
        signal: controller.signal,
      });

      if (res.ok) return res;

      const retryAfterMs = parseRetryAfterMs(res.headers.get("Retry-After"), http.maxRetryAfterMs);
      const isRetryable = res.status === 429 || res.status >= 500;
      const allowedAttempts = res.status === 429 ? maxAttempts : http.retryAttempts + 1;

      if (isRetryable && attempt < allowedAttempts - 1) {
        await res.body?.cancel();
        await sleep(computeBackoffMs(attempt, http, res.status, retryAfterMs));
        continue;
      }

      const bodyPreview = await readBoundedText(res, 2000).catch(() => "");
      throw new HttpError(res.status, res.statusText, url, bodyPreview, retryAfterMs);
    } catch (err) {
      lastError = err;
      if (err instanceof HttpError) {
        throw err;
      }
      if (attempt < http.retryAttempts) {
        await sleep(computeBackoffMs(attempt, http));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export function createScrapeContext(
  credentials: ScrapeCredentials,
  companySlug: string,
  options: {
    http: AppConfig["http"];
    timeoutMs?: number | undefined;
    logger?: Logger | undefined;
    clock?: Clock | undefined;
  }
): ScrapeContext {
  const { http } = options;
  const timeoutMs = options.timeoutMs ?? http.timeoutMs;
  const logger = options.logger ?? createLogger({ companySlug }, options.clock ?? systemClock);

  return {
    credentials,
    userAgent: http.userAgent,
    pageDelayMs: http.pageDelayMs,
    async fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
      const headers = new Headers(init?.headers);
      if (!headers.has("Accept")) headers.set("Accept", "application/json");
      const res = await fetchWithRetry(url, { ...init, headers }, timeoutMs, http);
      const contentType = res.headers.get("Content-Type")?.toLowerCase() ?? "";
      const text = await readBoundedText(res, http.maxResponseBytes);
      const trimmed = text.trimStart();
      if (contentType.includes("text/html") || trimmed.startsWith("<")) {
        const title = trimmed.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim();
        const reason = title
          ? `Unexpected HTML instead of JSON (HTTP ${res.status}): ${title}`
          : `Unexpected HTML instead of JSON (HTTP ${res.status}) for ${url}`;
        throw new Error(reason);
      }
      return JSON.parse(text) as T;
    },
    async fetchText(url: string, init?: RequestInit): Promise<string> {
      const res = await fetchWithRetry(url, init ?? {}, timeoutMs, http);
      return readBoundedText(res, http.maxResponseBytes);
    },
    sleep,
    log(level, msg, meta) {
      logger[level](msg, meta);
    },
  };
}

/**
 * Runs async side-effect tasks with a fixed concurrency cap without retaining results.
 */
export const forEachWithConcurrency: ConcurrencyRunner = async (items, concurrency, fn) => {
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const i = nextIndex++;
      const item = items[i];
      if (item === undefined) return;
      await fn(item, i);
    }
  }

  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, () =>
    worker()
  );
  await Promise.all(workers);
};
