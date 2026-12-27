export type ScrapeRunStatus = "running" | "complete" | "failed" | "skipped_sanity";
export type ScrapeTrigger = "cron" | "queue" | "dev" | "reparse";

export interface ScrapeRunRow {
  id: number;
  company_slug: string;
  trigger: ScrapeTrigger;
  started_at: string;
  finished_at: string | null;
  status: ScrapeRunStatus;
  seen_count: number;
  us_count: number;
  inserted_count: number;
  updated_count: number;
  unchanged_count: number;
  archived_count: number;
  pending_details_count: number;
  truncated: number;
  truncation_reason: string | null;
  filtered_non_us_count: number;
  unknown_location_count: number;
  detail_errors_count: number;
  teaser_fallback_count: number;
  refreshed_count: number;
  duration_ms: number | null;
  error_message: string | null;
}

export interface FinishScrapeRunInput {
  status: Exclude<ScrapeRunStatus, "running">;
  seenCount: number;
  usCount: number;
  insertedCount: number;
  updatedCount: number;
  unchangedCount: number;
  archivedCount: number;
  pendingDetailsCount?: number | undefined;
  truncated?: boolean | undefined;
  truncationReason?: string | null | undefined;
  filteredNonUsCount?: number | undefined;
  unknownLocationCount?: number | undefined;
  detailErrorsCount?: number | undefined;
  teaserFallbackCount?: number | undefined;
  refreshedCount?: number | undefined;
  durationMs?: number | null | undefined;
  errorMessage?: string | null | undefined;
}
