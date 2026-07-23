import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseDbtDiff } from "../src/dbt.ts";

const fx = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");

describe("parseDbtDiff", () => {
  test("C1 (schema.yml): rename order_total -> order_amount", () => {
    const spec = parseDbtDiff(fx("c1_order_details.schema.yml.diff"));
    expect(spec.dataset.platform).toBe("dbt");
    expect(spec.dataset.name).toBe("order_details");
    expect(spec.operations).toEqual([
      { op: "rename_column", column: "order_total", newName: "order_amount" },
    ]);
    expect(spec.input.kind).toBe("dbt");
  });

  test("C1 (model .sql): SELECT alias rename order_total -> order_amount", () => {
    const spec = parseDbtDiff(fx("c1_order_details.model.sql.diff"));
    expect(spec.dataset.name).toBe("order_details");
    expect(spec.operations).toEqual([
      { op: "rename_column", column: "order_total", newName: "order_amount" },
    ]);
  });

  test("drop: a removed-only column with no replacement", () => {
    const diff = `--- a/models/order_details.yml
+++ b/models/order_details.yml
       - name: order_id
-      - name: promotion_id
       - name: customer_class`;
    const spec = parseDbtDiff(diff);
    expect(spec.operations).toEqual([{ op: "drop_column", column: "promotion_id" }]);
  });

  test("add: an added-only column", () => {
    const diff = `--- a/models/order_details.yml
+++ b/models/order_details.yml
       - name: order_id
+      - name: net_total
       - name: customer_class`;
    const spec = parseDbtDiff(diff);
    expect(spec.operations).toEqual([{ op: "add_column", column: "net_total", dataType: undefined }]);
  });

  test("type change via schema.yml data_type", () => {
    const diff = `--- a/models/order_details.yml
+++ b/models/order_details.yml
-      - name: order_date
-        data_type: varchar
+      - name: order_date
+        data_type: date`;
    const spec = parseDbtDiff(diff);
    expect(spec.operations).toEqual([
      { op: "alter_column_type", column: "order_date", newType: "date", oldType: "varchar" },
    ]);
  });

  test("type change via SQL cast", () => {
    const diff = `--- a/models/order_details.sql
+++ b/models/order_details.sql
-    order_total::float as order_total,
+    order_total::number(38,2) as order_total,`;
    const spec = parseDbtDiff(diff);
    expect(spec.operations).toEqual([
      { op: "alter_column_type", column: "order_total", newType: "number(38,2)", oldType: "float" },
    ]);
  });

  test("explicit { model } overrides the path-derived name", () => {
    const diff = `--- a/x.sql
+++ b/x.sql
-    order_total,
+    order_total as order_amount,`;
    const spec = parseDbtDiff(diff, { model: "order_history" });
    expect(spec.dataset.name).toBe("order_history");
  });

  test("throws when the model name cannot be determined", () => {
    expect(() => parseDbtDiff("-    order_total,\n+    order_amount,")).toThrow(/model name/);
  });

  test("throws when there are no column-level changes", () => {
    const diff = `--- a/models/order_details.sql
+++ b/models/order_details.sql
-from {{ ref('a') }}
+from {{ ref('b') }}`;
    expect(() => parseDbtDiff(diff)).toThrow(/no column-level changes/i);
  });
});
