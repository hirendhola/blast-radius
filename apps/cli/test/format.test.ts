import { describe, expect, test } from "bun:test";
import type { AffectedAsset, BlastRadiusReport } from "@blast-radius/change-spec";
import { formatSummary, decideExitCode } from "../src/format.ts";

function makeReport(summary: BlastRadiusReport["summary"]): BlastRadiusReport {
  const affected: AffectedAsset[] =
    summary.breaking > 0
      ? [{ urn: "x", name: "X", platform: "tableau", type: "DATASET", hops: 1, severity: "breaking", evidence: [{ kind: "stored-query", detail: "d" }] }]
      : [];
  return {
    id: "blast-1",
    createdAt: "2026-07-24T00:00:00.000Z",
    changeSpec: {
      dataset: { platform: "snowflake", name: "db.s.orders", env: "PROD" },
      operations: [{ op: "rename_column", column: "order_total", newName: "order_amount" }],
      input: { kind: "sql", raw: "..." },
      warnings: [],
    },
    summary,
    affected,
    status: "pending",
  };
}

describe("formatSummary", () => {
  test("plain text has no ANSI codes when color is false", () => {
    const out = formatSummary(makeReport({ breaking: 1, needsReview: 0, safe: 0, totalDownstream: 1 }), { color: false });
    expect(out).not.toContain("\x1b[");
    expect(out).toContain("1 breaking");
  });

  test("includes ANSI codes when color is true", () => {
    const out = formatSummary(makeReport({ breaking: 1, needsReview: 0, safe: 0, totalDownstream: 1 }), { color: true });
    expect(out).toContain("\x1b[31m"); // red
  });

  test("reports a clean bill when nothing is actionable", () => {
    const out = formatSummary(makeReport({ breaking: 0, needsReview: 0, safe: 3, totalDownstream: 3 }), { color: false });
    expect(out).toContain("No breaking or needs-review consumers found");
  });
});

describe("decideExitCode", () => {
  const breaking = { breaking: 1, needsReview: 0, safe: 0, totalDownstream: 1 };
  const reviewOnly = { breaking: 0, needsReview: 1, safe: 0, totalDownstream: 1 };
  const safeOnly = { breaking: 0, needsReview: 0, safe: 1, totalDownstream: 1 };
  const clean = { breaking: 0, needsReview: 0, safe: 0, totalDownstream: 0 };

  test("--fail-on breaking (default): fails only on breaking", () => {
    expect(decideExitCode(breaking, "breaking")).toBe(1);
    expect(decideExitCode(reviewOnly, "breaking")).toBe(0);
    expect(decideExitCode(safeOnly, "breaking")).toBe(0);
  });

  test("--fail-on needs-review: fails on breaking or needs-review", () => {
    expect(decideExitCode(breaking, "needs-review")).toBe(1);
    expect(decideExitCode(reviewOnly, "needs-review")).toBe(1);
    expect(decideExitCode(safeOnly, "needs-review")).toBe(0);
  });

  test("--fail-on safe: fails on any downstream impact at all", () => {
    expect(decideExitCode(safeOnly, "safe")).toBe(1);
    expect(decideExitCode(clean, "safe")).toBe(0);
  });

  test("--fail-on never: always 0", () => {
    expect(decideExitCode(breaking, "never")).toBe(0);
  });

  test("a fully clean report never fails regardless of threshold", () => {
    expect(decideExitCode(clean, "breaking")).toBe(0);
    expect(decideExitCode(clean, "needs-review")).toBe(0);
  });
});
