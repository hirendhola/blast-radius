/**
 * Embed/extract the full structured BlastRadiusReport inside a Document's
 * Markdown body. DataHub Documents only expose a single text field, so the
 * exact JSON is appended as a hidden comment block after the human-readable
 * Markdown — the dashboard (Phase 6) and PR bot (Phase 7) read it back
 * losslessly instead of re-parsing prose. The report is still 100% stored in
 * DataHub; this just avoids a second, out-of-band data store.
 */
import type { BlastRadiusReport } from "@blast-radius/change-spec";

/**
 * Exported so callers that can only grep for a substring (e.g. the
 * dashboard's grep_documents-based read path, which has no way to fetch full
 * Document content directly) can search for the exact same marker.
 */
export const PAYLOAD_MARKER = "<!--blast-radius-report";
const START = PAYLOAD_MARKER;
const END = "-->";

/** Append the report's JSON payload to a rendered Markdown body. */
export function embedReportPayload(markdown: string, report: BlastRadiusReport): string {
  return `${markdown}\n\n${START}\n${JSON.stringify(report)}\n${END}\n`;
}

/** True if a parsed JSON value has the minimal shape of a real BlastRadiusReport. */
function isBlastRadiusReport(value: unknown): value is BlastRadiusReport {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  const spec = v.changeSpec as Record<string, unknown> | undefined;
  return (
    typeof v.id === "string" &&
    typeof v.createdAt === "string" &&
    typeof spec?.dataset === "object" &&
    typeof v.summary === "object" &&
    Array.isArray(v.affected)
  );
}

/**
 * Recover the exact BlastRadiusReport from a Document body, or null if
 * absent, malformed, or — since any Document can carry our marker text —
 * shaped like something other than a real report (defends the dashboard
 * against unrelated/foreign documents that happen to share our tag).
 */
export function extractReportPayload(text: string): BlastRadiusReport | null {
  const start = text.indexOf(START);
  if (start === -1) return null;
  const jsonStart = start + START.length;
  const end = text.indexOf(END, jsonStart);
  if (end === -1) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(jsonStart, end).trim());
  } catch {
    return null;
  }
  return isBlastRadiusReport(parsed) ? parsed : null;
}
