/**
 * Report listing/filtering logic, decoupled from HTTP and from the raw
 * DataHub client so it's directly unit-testable.
 */
import type { BlastRadiusReport, Severity } from "@blast-radius/change-spec";
import { extractReportPayload } from "@blast-radius/catalog";
import type { ReportSearchClient } from "./datahub-search.ts";

/** A report as shown in the list view — summary only, no per-asset detail. */
export interface ReportSummaryView {
  documentUrn: string;
  reportId: string;
  title: string;
  createdAt: string;
  status: BlastRadiusReport["status"];
  dataset: { platform: string; name: string };
  summary: BlastRadiusReport["summary"];
  /** The single highest severity present, for the list's badge/sort. */
  topSeverity: Severity;
}

const SEVERITY_RANK: Record<Severity, number> = { breaking: 0, "needs-review": 1, safe: 2 };

function topSeverityOf(summary: BlastRadiusReport["summary"]): Severity {
  if (summary.breaking > 0) return "breaking";
  if (summary.needsReview > 0) return "needs-review";
  return "safe";
}

/** Every published report, newest first, as list-view summaries. */
export async function listReports(client: ReportSearchClient): Promise<ReportSummaryView[]> {
  const docs = await client.listReportDocuments();
  const views: ReportSummaryView[] = [];
  for (const doc of docs) {
    const report = extractReportPayload(doc.text);
    if (!report) continue; // malformed/legacy document — skip rather than crash the list
    views.push({
      documentUrn: doc.urn,
      reportId: report.id,
      title: doc.title,
      createdAt: report.createdAt,
      status: report.status,
      dataset: { platform: report.changeSpec.dataset.platform, name: report.changeSpec.dataset.name },
      summary: report.summary,
      topSeverity: topSeverityOf(report.summary),
    });
  }
  return views.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Optional filter for the list view. */
export interface ReportFilter {
  severity?: Severity;
  status?: BlastRadiusReport["status"];
}

export function filterReports(views: ReportSummaryView[], filter: ReportFilter): ReportSummaryView[] {
  return views.filter((v) => {
    if (filter.status && v.status !== filter.status) return false;
    if (filter.severity) {
      if (filter.severity === "breaking" && v.summary.breaking === 0) return false;
      if (filter.severity === "needs-review" && v.summary.needsReview === 0) return false;
      if (filter.severity === "safe" && v.summary.safe === 0) return false;
    }
    return true;
  });
}

/** The full report for the detail/drill-down view, by DataHub Document URN. */
export async function getReportDetail(
  client: ReportSearchClient,
  documentUrn: string,
): Promise<BlastRadiusReport | null> {
  const doc = await client.getReportDocument(documentUrn);
  if (!doc) return null;
  return extractReportPayload(doc.text);
}

/** Affected assets for a report, sorted by severity then hops (worst first). */
export function sortedAffected(report: BlastRadiusReport) {
  return [...report.affected].sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.hops - b.hops,
  );
}
