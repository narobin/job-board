import { raw } from "hono/html";
import type { HtmlEscapedString } from "hono/utils/html";
import { sanitizeFtsSnippet } from "./format.ts";

/**
 * Sole module allowed to import `raw` from `hono/html`.
 * Strictly escapes everything except SQLite FTS5 `<mark>`/`</mark>` tags.
 */
export function renderFtsSnippet(snippet: string): HtmlEscapedString | Promise<HtmlEscapedString> {
  return raw(sanitizeFtsSnippet(snippet));
}

export function renderJsonLd(data: unknown): HtmlEscapedString | Promise<HtmlEscapedString> {
  return raw(JSON.stringify(data).replaceAll("<", "\\u003c"));
}
