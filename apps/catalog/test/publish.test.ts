import { describe, expect, test } from "bun:test";
import type { BlastRadiusReport } from "@blast-radius/change-spec";
import type { CatalogWriter, DocumentInput, StructuredPropertyDef } from "../src/writer.ts";
import { publishReport } from "../src/publish.ts";
import { renderReportMarkdown, renderHeadline } from "../src/render.ts";

/** A fake writer that records every mutation for assertion. */
class RecordingWriter implements CatalogWriter {
  tags: { id: string }[] = [];
  tagged: { tagUrns: string[]; resourceUrn: string; column?: string }[] = [];
  props: StructuredPropertyDef[] = [];
  severities: { assetUrn: string; value: string }[] = [];
  documents: DocumentInput[] = [];
  /** Optional: asset URNs whose severity write should fail (BI-type reject). */
  failSeverityFor = new Set<string>();

  async ensureTag(id: string): Promise<string> {
    this.tags.push({ id });
    return `urn:li:tag:${id}`;
  }
  async addTags(tagUrns: string[], resourceUrn: string, column?: string): Promise<void> {
    this.tagged.push({ tagUrns, resourceUrn, column });
  }
  async ensureStructuredProperty(def: StructuredPropertyDef): Promise<string> {
    this.props.push(def);
    return `urn:li:structuredProperty:${def.qualifiedName}`;
  }
  async setStructuredProperty(assetUrn: string, _propertyUrn: string, value: string): Promise<void> {
    if (this.failSeverityFor.has(assetUrn)) throw new Error("not attachable");
    this.severities.push({ assetUrn, value });
  }
  async saveDocument(input: DocumentInput): Promise<string> {
    this.documents.push(input);
    return `urn:li:document:${input.id}`;
  }
}

const report: BlastRadiusReport = {
  id: "blast-orders-1",
  createdAt: "2026-07-23T12:00:00.000Z",
  changeSpec: {
    dataset: { platform: "snowflake", name: "order_entry_db.order_entry.orders", env: "PROD", urn: "urn:li:dataset:(x,orders,PROD)" },
    operations: [{ op: "rename_column", column: "order_total", newName: "order_amount" }],
    input: { kind: "sql", raw: "ALTER TABLE ... RENAME COLUMN order_total TO order_amount;" },
    warnings: [],
  },
  summary: { breaking: 2, needsReview: 1, safe: 1, totalDownstream: 4 },
  affected: [
    {
      urn: "urn:li:dataset:(tableau,ordermode,PROD)",
      name: "Order Mode",
      platform: "tableau",
      type: "DATASET",
      hops: 2,
      severity: "breaking",
      evidence: [{ kind: "stored-query", detail: "SUM(order_total)", sql: "SELECT SUM(order_total) FROM t" }],
      generatedFix: { strategy: "rewrite-sql", description: "rewrite", patch: "SELECT SUM(order_amount) FROM t" },
    },
    {
      urn: "urn:li:dataset:(snowflake,orderdetails,PROD)",
      name: "ORDER_DETAILS",
      platform: "snowflake",
      type: "DATASET",
      hops: 1,
      severity: "breaking",
      evidence: [{ kind: "lineage-path", detail: "column lineage" }],
    },
    {
      urn: "urn:li:dataset:(tableau,topcat,PROD)",
      name: "Top Product Category",
      platform: "tableau",
      type: "DATASET",
      hops: 2,
      severity: "needs-review",
      evidence: [],
    },
    {
      urn: "urn:li:dataset:(x,safe,PROD)",
      name: "Safe Thing",
      platform: "s3",
      type: "DATASET",
      hops: 3,
      severity: "safe",
      evidence: [],
    },
  ],
  status: "pending",
};

describe("publishReport", () => {
  test("creates the review:pending + blast-radius tags and severity property", async () => {
    const w = new RecordingWriter();
    await publishReport(report, w);
    expect(w.tags.map((t) => t.id).sort()).toEqual(["blast-radius", "review:pending"]);
    expect(w.props[0]!.qualifiedName).toBe("blastRadius.severity");
    expect(w.props[0]!.allowedValues?.map((a) => a.value)).toContain("breaking");
  });

  test("writes one Document linked to the non-safe affected assets", async () => {
    const w = new RecordingWriter();
    const res = await publishReport(report, w);
    expect(w.documents).toHaveLength(1);
    expect(res.documentUrn).toBe("urn:li:document:blast-orders-1");
    // safe asset excluded by default
    expect(w.documents[0]!.relatedAssets).toHaveLength(3);
    expect(w.documents[0]!.relatedAssets).not.toContain("urn:li:dataset:(x,safe,PROD)");
    expect(w.documents[0]!.text).toContain("SUM(order_total)");
  });

  test("tags and stamps severity on each non-safe asset by default", async () => {
    const w = new RecordingWriter();
    const res = await publishReport(report, w);
    expect(res.taggedAssets).toBe(3);
    expect(res.severitiesSet).toBe(3);
    expect(w.severities.find((s) => s.assetUrn.includes("ordermode"))!.value).toBe("breaking");
    expect(w.severities.find((s) => s.assetUrn.includes("topcat"))!.value).toBe("needs-review");
    // each asset got both tags in one call
    expect(w.tagged[0]!.tagUrns).toEqual(["urn:li:tag:review:pending", "urn:li:tag:blast-radius"]);
  });

  test("includeSafe:true annotates safe assets too", async () => {
    const w = new RecordingWriter();
    const res = await publishReport(report, w, { includeSafe: true });
    expect(res.taggedAssets).toBe(4);
    expect(w.documents[0]!.relatedAssets).toHaveLength(4);
  });

  test("a per-asset severity failure is collected as a warning, not fatal", async () => {
    const w = new RecordingWriter();
    w.failSeverityFor.add("urn:li:dataset:(tableau,ordermode,PROD)");
    const res = await publishReport(report, w);
    expect(res.severitiesSet).toBe(2);
    expect(res.taggedAssets).toBe(3); // tagging still succeeded
    expect(res.warnings.some((warn) => warn.includes("ordermode"))).toBe(true);
  });
});

describe("renderReportMarkdown", () => {
  test("includes summary, evidence SQL, and the generated fix", () => {
    const md = renderReportMarkdown(report);
    expect(md).toContain("# Blast Radius Report");
    expect(md).toContain("| 2 | 1 | 1 | 4 |");
    expect(md).toContain("SELECT SUM(order_total) FROM t");
    expect(md).toContain("SELECT SUM(order_amount) FROM t");
    expect(md).toContain("not applied");
  });
  test("renderHeadline is a one-liner", () => {
    expect(renderHeadline(report)).toBe(
      "Blast Radius: 2 breaking, 1 needs-review across 4 downstream assets",
    );
  });
});
