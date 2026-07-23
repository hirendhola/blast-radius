import { describe, expect, test } from "bun:test";
import type { BlastRadiusReport } from "@blast-radius/change-spec";
import { embedReportPayload, renderReportMarkdown } from "@blast-radius/catalog";
import type { ReportDocument, ReportSearchClient } from "../src/datahub-search.ts";
import { listReports, filterReports, getReportDetail, sortedAffected } from "../src/reports.ts";

function makeReport(overrides: Partial<BlastRadiusReport>): BlastRadiusReport {
  return {
    id: "blast-1",
    createdAt: "2026-07-24T00:00:00.000Z",
    changeSpec: {
      dataset: { platform: "snowflake", name: "db.s.orders", env: "PROD" },
      operations: [{ op: "rename_column", column: "order_total", newName: "order_amount" }],
      input: { kind: "sql", raw: "..." },
      warnings: [],
    },
    summary: { breaking: 1, needsReview: 0, safe: 0, totalDownstream: 1 },
    affected: [
      { urn: "urn:li:dataset:(a)", name: "a", platform: "tableau", type: "DATASET", hops: 1, severity: "breaking", evidence: [{ kind: "stored-query", detail: "d" }] },
    ],
    status: "pending",
    ...overrides,
  };
}

function docFor(report: BlastRadiusReport, urn = `urn:li:document:${report.id}`): ReportDocument {
  const text = embedReportPayload(renderReportMarkdown(report), report);
  return { urn, title: `Blast Radius — ${report.changeSpec.dataset.name}`, createdAtMs: Date.parse(report.createdAt), text };
}

class FakeSearchClient implements ReportSearchClient {
  constructor(private docs: ReportDocument[]) {}
  async listReportDocuments() { return this.docs; }
  async getReportDocument(urn: string) { return this.docs.find((d) => d.urn === urn) ?? null; }
}

describe("listReports", () => {
  test("extracts summary views from embedded payloads, newest first", async () => {
    const older = makeReport({ id: "old", createdAt: "2026-07-20T00:00:00.000Z" });
    const newer = makeReport({ id: "new", createdAt: "2026-07-24T00:00:00.000Z" });
    const client = new FakeSearchClient([docFor(older), docFor(newer)]);
    const views = await listReports(client);
    expect(views.map((v) => v.reportId)).toEqual(["new", "old"]);
    expect(views[0]!.topSeverity).toBe("breaking");
  });

  test("skips documents with no (or malformed) embedded payload", async () => {
    const good = docFor(makeReport({ id: "good" }));
    const bad: ReportDocument = { urn: "urn:li:document:bad", title: "bad", createdAtMs: 0, text: "no payload here" };
    const client = new FakeSearchClient([good, bad]);
    const views = await listReports(client);
    expect(views).toHaveLength(1);
    expect(views[0]!.reportId).toBe("good");
  });

  test("topSeverity reflects the worst severity present", async () => {
    const safeOnly = makeReport({
      id: "s",
      summary: { breaking: 0, needsReview: 0, safe: 2, totalDownstream: 2 },
      affected: [],
    });
    const client = new FakeSearchClient([docFor(safeOnly)]);
    const [view] = await listReports(client);
    expect(view!.topSeverity).toBe("safe");
  });
});

describe("filterReports", () => {
  test("severity filter keeps only reports with that severity present", async () => {
    const breaking = makeReport({ id: "b", summary: { breaking: 1, needsReview: 0, safe: 0, totalDownstream: 1 } });
    const reviewOnly = makeReport({ id: "r", summary: { breaking: 0, needsReview: 1, safe: 0, totalDownstream: 1 } });
    const client = new FakeSearchClient([docFor(breaking), docFor(reviewOnly)]);
    const all = await listReports(client);
    expect(filterReports(all, { severity: "breaking" }).map((v) => v.reportId)).toEqual(["b"]);
    expect(filterReports(all, { severity: "needs-review" }).map((v) => v.reportId)).toEqual(["r"]);
  });

  test("status filter", async () => {
    const pending = makeReport({ id: "p", status: "pending" });
    const cleared = makeReport({ id: "c", status: "cleared" });
    const client = new FakeSearchClient([docFor(pending), docFor(cleared)]);
    const all = await listReports(client);
    expect(filterReports(all, { status: "cleared" }).map((v) => v.reportId)).toEqual(["c"]);
  });
});

describe("getReportDetail", () => {
  test("returns the exact report for a known document urn", async () => {
    const report = makeReport({ id: "x" });
    const client = new FakeSearchClient([docFor(report, "urn:li:document:x")]);
    const back = await getReportDetail(client, "urn:li:document:x");
    expect(back).toEqual(report);
  });

  test("returns null for an unknown urn", async () => {
    const client = new FakeSearchClient([]);
    expect(await getReportDetail(client, "urn:li:document:missing")).toBeNull();
  });
});

describe("sortedAffected", () => {
  test("orders breaking before needs-review before safe, then by hops", () => {
    const report = makeReport({
      affected: [
        { urn: "1", name: "a", platform: "x", type: "DATASET", hops: 3, severity: "safe", evidence: [] },
        { urn: "2", name: "b", platform: "x", type: "DATASET", hops: 2, severity: "breaking", evidence: [{ kind: "lineage-path", detail: "d" }] },
        { urn: "3", name: "c", platform: "x", type: "DATASET", hops: 1, severity: "breaking", evidence: [{ kind: "lineage-path", detail: "d" }] },
        { urn: "4", name: "d", platform: "x", type: "DATASET", hops: 1, severity: "needs-review", evidence: [] },
      ],
    });
    expect(sortedAffected(report).map((a) => a.urn)).toEqual(["3", "2", "4", "1"]);
  });
});
