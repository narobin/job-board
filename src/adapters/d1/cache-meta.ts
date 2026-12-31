let cachedVersion: { value: number; expiresAtMs: number } | null = null;

export async function getDataVersion(
  db: D1Database | D1DatabaseSession,
  versionTtlMs: number,
  nowMs = Date.now()
): Promise<number> {
  if (cachedVersion && nowMs < cachedVersion.expiresAtMs) {
    return cachedVersion.value;
  }
  try {
    const row = await db
      .prepare(`SELECT data_version FROM cache_meta WHERE id = 1`)
      .first<{ data_version: number }>();
    const value = row?.data_version ?? 1;
    cachedVersion = { value, expiresAtMs: nowMs + versionTtlMs };
    return value;
  } catch (error) {
    if (cachedVersion) {
      cachedVersion = {
        value: cachedVersion.value,
        expiresAtMs: nowMs + versionTtlMs,
      };
      return cachedVersion.value;
    }
    throw error;
  }
}

export function prepareBumpDataVersion(db: D1Database, nowIso: string): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO cache_meta (id, data_version, updated_at)
       VALUES (1, 2, ?)
       ON CONFLICT(id) DO UPDATE SET
         data_version = cache_meta.data_version + 1,
         updated_at = excluded.updated_at`
    )
    .bind(nowIso);
}
