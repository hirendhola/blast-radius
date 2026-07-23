import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSql } from "../src/sql.ts";

const fx = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");

describe("parseSql", () => {
  test("C1: rename column on the snowflake orders table", () => {
    const spec = parseSql(fx("c1_orders_rename.sql"), { platform: "snowflake" });
    expect(spec.dataset).toEqual({
      platform: "snowflake",
      name: "order_entry_db.order_entry.orders",
      env: "PROD",
    });
    expect(spec.operations).toEqual([
      { op: "rename_column", column: "order_total", newName: "order_amount" },
    ]);
    expect(spec.input.kind).toBe("sql");
    expect(spec.warnings).toHaveLength(0);
  });

  test("C2: alter column type (VARCHAR -> DATE)", () => {
    const spec = parseSql(fx("c2_orders_order_date.sql"), { platform: "snowflake" });
    expect(spec.operations).toEqual([
      { op: "alter_column_type", column: "order_date", newType: "DATE" },
    ]);
  });

  test("C3: drop column on order_items", () => {
    const spec = parseSql(fx("c3_order_items_drop_unit_price.sql"), { platform: "snowflake" });
    expect(spec.dataset.name).toBe("order_entry_db.order_entry.order_items");
    expect(spec.operations).toEqual([{ op: "drop_column", column: "unit_price" }]);
  });

  test("warns when platform is not supplied and defaults to snowflake", () => {
    const spec = parseSql("ALTER TABLE db.s.t RENAME COLUMN a TO b;");
    expect(spec.dataset.platform).toBe("snowflake");
    expect(spec.warnings.join(" ")).toContain("assumed");
  });

  test("RENAME TO renames the table, not a column", () => {
    const spec = parseSql("ALTER TABLE db.s.orders RENAME TO orders_v2;", { platform: "postgres" });
    expect(spec.operations).toEqual([{ op: "rename_table", newName: "orders_v2" }]);
  });

  test("DROP TABLE", () => {
    const spec = parseSql("DROP TABLE IF EXISTS db.s.orders;", { platform: "postgres" });
    expect(spec.operations).toEqual([{ op: "drop_table" }]);
  });

  test("ADD COLUMN captures the data type", () => {
    const spec = parseSql("ALTER TABLE db.s.t ADD COLUMN discount FLOAT;", { platform: "snowflake" });
    expect(spec.operations).toEqual([{ op: "add_column", column: "discount", dataType: "FLOAT" }]);
  });

  test("MODIFY COLUMN is treated as a type change", () => {
    const spec = parseSql("ALTER TABLE db.s.t MODIFY COLUMN amount NUMBER(38,2);", { platform: "snowflake" });
    expect(spec.operations).toEqual([
      { op: "alter_column_type", column: "amount", newType: "NUMBER(38,2)" },
    ]);
  });

  test("unquotes quoted / backticked identifiers", () => {
    const spec = parseSql('ALTER TABLE "db"."s"."orders" RENAME COLUMN "order_total" TO "order_amount";');
    expect(spec.dataset.name).toBe("db.s.orders");
    expect(spec.operations[0]).toEqual({
      op: "rename_column",
      column: "order_total",
      newName: "order_amount",
    });
  });

  test("collects multiple ops on one table", () => {
    const spec = parseSql(
      `ALTER TABLE db.s.orders DROP COLUMN promotion_id;
       ALTER TABLE db.s.orders RENAME COLUMN order_total TO order_amount;`,
      { platform: "snowflake" },
    );
    expect(spec.operations).toEqual([
      { op: "drop_column", column: "promotion_id" },
      { op: "rename_column", column: "order_total", newName: "order_amount" },
    ]);
  });

  test("warns and picks the first table when several appear", () => {
    const spec = parseSql(
      `ALTER TABLE db.s.orders DROP COLUMN a;
       ALTER TABLE db.s.order_items DROP COLUMN b;`,
      { platform: "snowflake" },
    );
    expect(spec.dataset.name).toBe("db.s.orders");
    expect(spec.operations).toEqual([{ op: "drop_column", column: "a" }]);
    expect(spec.warnings.join(" ")).toContain("Multiple tables");
  });

  test("records a warning for unrecognised statements", () => {
    const spec = parseSql(
      `CREATE INDEX foo ON db.s.orders(order_id);
       ALTER TABLE db.s.orders DROP COLUMN a;`,
      { platform: "snowflake" },
    );
    expect(spec.operations).toEqual([{ op: "drop_column", column: "a" }]);
    expect(spec.warnings.some((w) => w.includes("unrecognised"))).toBe(true);
  });

  test("throws when nothing parses", () => {
    expect(() => parseSql("SELECT 1;")).toThrow();
  });
});
