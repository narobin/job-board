import { APP_CONFIG } from "../../config/app.config.ts";
import { isRecord, parseJsonUnknown } from "../../shared/json.ts";
import type { RawPayloadStore } from "../../shared/types/deps.ts";
import type { StoredRawPayload } from "../../shared/types/domain.ts";

function isStoredRawPayload(value: unknown): value is StoredRawPayload {
  return (
    isRecord(value) &&
    typeof value["companySlug"] === "string" &&
    typeof value["externalId"] === "string" &&
    typeof value["fetchedAt"] === "string" &&
    typeof value["sourceUrl"] === "string" &&
    "summary" in value
  );
}

/**
 * Deterministic key per active job so re-scrapes overwrite in place
 * instead of accumulating timestamped duplicates.
 */
export function buildRawObjectKey(companySlug: string, externalId: string): string {
  const safeCompany = companySlug.replace(/[^a-zA-Z0-9._-]/g, "_");
  const safeId = externalId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 140);
  return `${APP_CONFIG.r2.rawPrefix}${safeCompany}/${safeId}.json.gz`;
}

async function gzipString(input: string): Promise<ArrayBuffer> {
  const stream = new Blob([input]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

async function gunzipToString(data: ArrayBuffer | ReadableStream): Promise<string> {
  const source = data instanceof ReadableStream ? data : new Blob([data]).stream();
  const stream = source.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

const TEXT_ENCODER = new TextEncoder();

async function putRawPayload(bucket: R2Bucket, payload: StoredRawPayload): Promise<string | null> {
  const json = JSON.stringify(payload);
  const byteLength =
    json.length > APP_CONFIG.r2.maxPayloadBytes / 3
      ? TEXT_ENCODER.encode(json).byteLength
      : json.length;
  if (byteLength > APP_CONFIG.r2.maxPayloadBytes) {
    const trimmed = JSON.stringify({
      ...payload,
      detail: { truncated: true, originalLength: byteLength },
      summary: { truncated: true },
    });
    const key = buildRawObjectKey(payload.companySlug, payload.externalId);
    const gz = await gzipString(trimmed);
    await bucket.put(key, gz, {
      httpMetadata: {
        contentType: "application/json",
        contentEncoding: "gzip",
      },
      customMetadata: {
        companySlug: payload.companySlug,
        fetchedAt: payload.fetchedAt,
        truncated: "true",
      },
    });
    return key;
  }

  const key = buildRawObjectKey(payload.companySlug, payload.externalId);
  const gz = await gzipString(json);
  await bucket.put(key, gz, {
    httpMetadata: {
      contentType: "application/json",
      contentEncoding: "gzip",
    },
    customMetadata: {
      companySlug: payload.companySlug,
      fetchedAt: payload.fetchedAt,
    },
  });
  return key;
}

async function getRawPayload(bucket: R2Bucket, key: string): Promise<StoredRawPayload | null> {
  const obj = await bucket.get(key);
  if (!obj) return null;
  const text = await gunzipToString(obj.body);
  const parsed = parseJsonUnknown(text);
  return isStoredRawPayload(parsed) ? parsed : null;
}

async function deleteRawPayloads(bucket: R2Bucket, keys: string[]): Promise<void> {
  const nonEmpty = keys.filter((k) => k.length > 0);
  for (let i = 0; i < nonEmpty.length; i += APP_CONFIG.r2.maxDeleteBatch) {
    await bucket.delete(nonEmpty.slice(i, i + APP_CONFIG.r2.maxDeleteBatch));
  }
}

export function createRawPayloadStore(bucket: R2Bucket): RawPayloadStore {
  return {
    put: (payload) => putRawPayload(bucket, payload),
    get: (key) => getRawPayload(bucket, key),
    deleteMany: (keys) => deleteRawPayloads(bucket, keys),
  };
}
