export interface D1MetricsAccumulator {
  rowsRead: number;
  rowsWritten: number;
}

export function createD1Metrics(): D1MetricsAccumulator {
  return { rowsRead: 0, rowsWritten: 0 };
}

export function recordD1Meta(
  metrics: D1MetricsAccumulator | undefined,
  meta: Pick<D1Meta, "rows_read" | "rows_written"> | undefined
): void {
  if (!metrics || !meta) return;
  metrics.rowsRead += meta.rows_read;
  metrics.rowsWritten += meta.rows_written;
}

export function recordD1BatchMeta(
  metrics: D1MetricsAccumulator | undefined,
  results: ReadonlyArray<
    { meta?: Pick<D1Meta, "rows_read" | "rows_written"> | undefined } | undefined
  >
): void {
  if (!metrics) return;
  for (const res of results) {
    recordD1Meta(metrics, res?.meta);
  }
}
