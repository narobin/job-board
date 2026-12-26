import { APP_CONFIG } from "../config/app.config.ts";
import type { AppEnv } from "../types/env.ts";
import type { ScrapeContext } from "./types.ts";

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

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(APP_CONFIG.http.maxRetryAfterMs, Number.parseInt(trimmed, 10) * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.min(APP_CONFIG.http.maxRetryAfterMs, Math.max(500, dateMs - Date.now()));
  }
  return undefined;
}

function computeBackoffMs(attempt: number, status?: number, retryAfterMs?: number): number {
  if (retryAfterMs !== undefined) return retryAfterMs;
  const base =
    status === 429
      ? Math.max(2000, APP_CONFIG.http.retryBaseDelayMs * 4)
      : APP_CONFIG.http.retryBaseDelayMs;
  const exp = Math.min(APP_CONFIG.http.maxRetryAfterMs, base * 2 ** attempt);
  const jitter = Math.floor(Math.random() * 400);
  return Math.min(APP_CONFIG.http.maxRetryAfterMs, exp + jitter);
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
  init: RequestInit = {},
  timeoutMs = APP_CONFIG.http.timeoutMs
): Promise<Response> {
  let lastError: unknown;
  // Give 429 rate-limit responses extra patience while still bounding runtime.
  const maxAttempts = Math.max(APP_CONFIG.http.retryAttempts + 1, 4);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers = new Headers(init.headers);
      if (!headers.has("User-Agent")) {
        headers.set("User-Agent", APP_CONFIG.http.userAgent);
      }

      const res = await fetch(url, {
        ...init,
        headers,
        signal: controller.signal,
      });

      if (res.ok) return res;

      const retryAfterMs = parseRetryAfterMs(res.headers.get("Retry-After"));
      const isRetryable = res.status === 429 || res.status >= 500;
      const allowedAttempts = res.status === 429 ? maxAttempts : APP_CONFIG.http.retryAttempts + 1;

      if (isRetryable && attempt < allowedAttempts - 1) {
        await res.body?.cancel();
        await sleep(computeBackoffMs(attempt, res.status, retryAfterMs));
        continue;
      }

      const bodyPreview = await readBoundedText(res, 2000).catch(() => "");
      throw new HttpError(res.status, res.statusText, url, bodyPreview, retryAfterMs);
    } catch (err) {
      lastError = err;
      if (err instanceof HttpError) {
        // Non-retryable HTTP status or already exhausted retries above.
        throw err;
      }
      if (attempt < APP_CONFIG.http.retryAttempts) {
        await sleep(computeBackoffMs(attempt));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export function createScrapeContext(
  env: AppEnv,
  companySlug: string,
  options?: { timeoutMs?: number | undefined }
): ScrapeContext {
  const timeoutMs = options?.timeoutMs ?? APP_CONFIG.http.timeoutMs;
  return {
    env,
    async fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
      const headers = new Headers(init?.headers);
      if (!headers.has("Accept")) headers.set("Accept", "application/json");
      const res = await fetchWithRetry(url, { ...init, headers }, timeoutMs);
      const contentType = res.headers.get("Content-Type")?.toLowerCase() ?? "";
      const text = await readBoundedText(res, APP_CONFIG.http.maxResponseBytes);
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
      const res = await fetchWithRetry(url, init, timeoutMs);
      return readBoundedText(res, APP_CONFIG.http.maxResponseBytes);
    },
    sleep,
    log(level, msg, meta) {
      const entry = JSON.stringify({
        ts: new Date().toISOString(),
        level,
        companySlug,
        msg,
        ...meta,
      });
      if (level === "error") console.error(entry);
      else if (level === "warn") console.warn(entry);
      else console.log(entry);
    },
  };
}

/**
 * Runs async side-effect tasks with a fixed concurrency cap without retaining results.
 */
export async function forEachWithConcurrency<T>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<void>
): Promise<void> {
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
}
