/**
 * Embed/extract the full structured BlastRadiusReport inside a Document's
 * Markdown body. DataHub Documents only expose a single text field, so the
 * exact JSON is appended as a hidden comment block after the human-readable
 * Markdown — the dashboard (Phase 6) and PR bot (Phase 7) read it back
 * losslessly instead of re-parsing prose. The report is still 100% stored in
 * DataHub; this just avoids a second, out-of-band data store.
 */
import type { BlastRadiusReport } from "@blast-radius/change-spec";

const START = "<!--blast-radius-report";
const END = "-->";

/** Append the report's JSON payload to a rendered Markdown body. */
export function embedReportPayload(markdown: string, report: BlastRadiusReport): string {
  return `${markdown}\n\n${START}\n${JSON.stringify(report)}\n${END}\n`;
}

/** Recover the exact BlastRadiusReport from a Document body, or null if absent/malformed. */
export function extractReportPayload(text: string): BlastRadiusReport | null {
  const start = text.indexOf(START);
  if (start === -1) return null;
  const jsonStart = start + START.length;
  const end = text.indexOf(END, jsonStart);
  if (end === -1) return null;
  try {
    return JSON.parse(text.slice(jsonStart, end).trim()) as BlastRadiusReport;
  } catch {
    return null;
  }
}
