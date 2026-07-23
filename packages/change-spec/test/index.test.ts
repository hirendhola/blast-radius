import { describe, expect, test } from "bun:test";
import {
  datasetUrn,
  summarize,
  assertEvidenceInvariant,
  describeOp,
  type AffectedAsset,
} from "../src/index.ts";

describe("datasetUrn", () => {
  test("builds a DataHub dataset URN with the datapack prefix intact", () => {
    expect(datasetUrn("snowflake", "b2fd91.order_entry_db.order_entry.orders")).toBe(
      "urn:li:dataset:(urn:li:dataPlatform:snowflake,b2fd91.order_entry_db.order_entry.orders,PROD)",
    );
  });
});

const asset = (severity: AffectedAsset["severity"], evidence: AffectedAsset["evidence"] = []): AffectedAsset => ({
  urn: "urn:li:dataset:(x)",
  name: "x",
  platform: "tableau",
  type: "DATASET",
  hops: 2,
  severity,
  evidence,
});

describe("summarize", () => {
  test("counts by severity", () => {
    const s = summarize([asset("breaking", [{ kind: "stored-query", detail: "q" }]), asset("needs-review"), asset("safe")]);
    expect(s).toEqual({ breaking: 1, needsReview: 1, safe: 1, totalDownstream: 3 });
  });
});

describe("assertEvidenceInvariant", () => {
  test("passes when breaking assets cite evidence", () => {
    expect(() =>
      assertEvidenceInvariant([asset("breaking", [{ kind: "lineage-path", detail: "edge" }])]),
    ).not.toThrow();
  });
  test("throws when a breaking asset has no evidence", () => {
    expect(() => assertEvidenceInvariant([asset("breaking")])).toThrow(/invariant/i);
  });
});

describe("describeOp", () => {
  test("renders a rename", () => {
    expect(describeOp({ op: "rename_column", column: "order_total", newName: "order_amount" })).toContain(
      "order_total",
    );
  });
});
