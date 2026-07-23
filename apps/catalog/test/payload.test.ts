import { describe, expect, test } from "bun:test";
import type { BlastRadiusReport } from "@blast-radius/change-spec";
import { embedReportPayload, extractReportPayload } from "../src/payload.ts";

const report: BlastRadiusReport = {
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
    {
      urn: "urn:li:dataset:(x)",
      name: "x",
      platform: "tableau",
      type: "DATASET",
      hops: 1,
      severity: "breaking",
      evidence: [{ kind: "stored-query", detail: "d", sql: "SELECT order_total" }],
    },
  ],
  status: "pending",
};

describe("embed/extractReportPayload", () => {
  test("round-trips the exact report through the Markdown body", () => {
    const md = embedReportPayload("# Some Report\n\nhuman text here", report);
    expect(md).toContain("# Some Report");
    const back = extractReportPayload(md);
    expect(back).toEqual(report);
  });

  test("returns null when no payload is embedded", () => {
    expect(extractReportPayload("just some markdown, no comment block")).toBeNull();
  });

  test("returns null on malformed JSON instead of throwing", () => {
    expect(extractReportPayload("<!--blast-radius-report\n{not json\n-->")).toBeNull();
  });
});
