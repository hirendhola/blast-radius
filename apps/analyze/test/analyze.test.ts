import { describe, expect, test } from "bun:test";
import type { ChangeSpec } from "@blast-radius/change-spec";
import { analyze } from "../src/analyze.ts";
import { makeFakeDataHub, URNS } from "./fake-datahub.ts";

const fixedNow = () => new Date("2026-07-23T12:00:00Z");

/** C1 flagship: rename orders.order_total -> order_amount. */
const c1Spec: ChangeSpec = {
  dataset: { platform: "snowflake", name: "order_entry_db.order_entry.orders", env: "PROD" },
  operations: [{ op: "rename_column", column: "order_total", newName: "order_amount" }],
  input: { kind: "sql", raw: "ALTER TABLE ... RENAME COLUMN order_total TO order_amount;" },
  warnings: [],
};

describe("analyze — C1 rename order_total", () => {
  test("resolves the URN and records it on the spec", async () => {
    const report = await analyze(c1Spec, makeFakeDataHub(), { now: fixedNow });
    expect(report.changeSpec.dataset.urn).toBe(URNS.ordersSnow);
    expect(report.status).toBe("pending");
  });

  test("flags the two Tableau dashboards that SUM(order_total) as breaking", async () => {
    const report = await analyze(c1Spec, makeFakeDataHub(), { now: fixedNow });
    const orderMode = report.affected.find((a) => a.urn === URNS.tableauOrderMode)!;
    const promotions = report.affected.find((a) => a.urn === URNS.tableauPromotions)!;

    expect(orderMode.severity).toBe("breaking");
    expect(promotions.severity).toBe("breaking");

    // Breaking must carry stored-query evidence citing the real SQL.
    const sqEv = orderMode.evidence.find((e) => e.kind === "stored-query");
    expect(sqEv).toBeDefined();
    expect(sqEv!.sql).toContain("SUM(order_total)");
  });

  test("does NOT flag Top Product Category (its SQL uses line_total, not order_total)", async () => {
    const report = await analyze(c1Spec, makeFakeDataHub(), { now: fixedNow });
    const topCat = report.affected.find((a) => a.urn === URNS.tableauTopCategory);
    // It's downstream but its stored SQL doesn't reference order_total, and it
    // isn't a column-level carrier → needs-review, never breaking.
    expect(topCat?.severity).not.toBe("breaking");
  });

  test("column-level lineage marks order_details as breaking", async () => {
    const report = await analyze(c1Spec, makeFakeDataHub(), { now: fixedNow });
    const od = report.affected.find((a) => a.urn === URNS.orderDetailsSnow)!;
    expect(od.severity).toBe("breaking");
    expect(od.evidence.some((e) => e.kind === "lineage-path")).toBe(true);
  });

  test("generates a rewrite-sql fix for the Tableau dashboards", async () => {
    const report = await analyze(c1Spec, makeFakeDataHub(), { now: fixedNow });
    const orderMode = report.affected.find((a) => a.urn === URNS.tableauOrderMode)!;
    expect(orderMode.generatedFix?.strategy).toBe("rewrite-sql");
    expect(orderMode.generatedFix?.patch).toContain("order_amount");
    expect(orderMode.generatedFix?.patch).not.toContain("order_total");
  });

  test("summary counts add up and the report leads with breaking", async () => {
    const report = await analyze(c1Spec, makeFakeDataHub(), { now: fixedNow });
    const { breaking, needsReview, safe, totalDownstream } = report.summary;
    expect(breaking + needsReview + safe).toBe(totalDownstream);
    expect(totalDownstream).toBe(report.affected.length);
    expect(breaking).toBeGreaterThanOrEqual(3); // 2 tableau + order_details(s)
    expect(report.affected[0]!.severity).toBe("breaking");
  });

  test("every breaking asset satisfies the evidence invariant", async () => {
    const report = await analyze(c1Spec, makeFakeDataHub(), { now: fixedNow });
    for (const a of report.affected) {
      if (a.severity === "breaking") expect(a.evidence.length).toBeGreaterThan(0);
    }
  });

  test("throws on an unresolvable dataset", async () => {
    const bad: ChangeSpec = { ...c1Spec, dataset: { platform: "snowflake", name: "nope.nope", env: "PROD" } };
    await expect(analyze(bad, makeFakeDataHub(), { now: fixedNow })).rejects.toThrow(/resolve/i);
  });
});
