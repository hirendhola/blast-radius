import { describe, expect, test } from "bun:test";
import { sqlReferencesColumn, columnsReferenced } from "../src/evidence.ts";
import { rewriteColumnInSql } from "../src/fix.ts";

describe("sqlReferencesColumn", () => {
  test("matches a bare identifier", () => {
    expect(sqlReferencesColumn("SELECT SUM(order_total) FROM t", "order_total")).toBe(true);
  });
  test("matches a table-qualified identifier", () => {
    expect(sqlReferencesColumn("SELECT o.order_total FROM orders o", "order_total")).toBe(true);
  });
  test("matches a quoted identifier", () => {
    expect(sqlReferencesColumn('SELECT "order_total" FROM t', "order_total")).toBe(true);
  });
  test("does NOT match a longer name containing the column", () => {
    expect(sqlReferencesColumn("SELECT order_total_amount FROM t", "order_total")).toBe(false);
  });
  test("does NOT match a different column", () => {
    expect(sqlReferencesColumn("SELECT line_total FROM t", "order_total")).toBe(false);
  });
});

describe("columnsReferenced", () => {
  test("returns only the referenced columns", () => {
    const sql = "SELECT SUM(order_total), AVG(discount_percent) FROM t";
    expect(columnsReferenced(sql, ["order_total", "line_total", "discount_percent"]).sort()).toEqual([
      "discount_percent",
      "order_total",
    ]);
  });
});

describe("rewriteColumnInSql", () => {
  test("rewrites every identifier occurrence, preserving others", () => {
    const sql = "SELECT SUM(order_total) AS total, AVG(order_total) FROM t GROUP BY order_mode";
    const out = rewriteColumnInSql(sql, "order_total", "order_amount");
    expect(out).toBe("SELECT SUM(order_amount) AS total, AVG(order_amount) FROM t GROUP BY order_mode");
  });
  test("does not touch a longer name", () => {
    expect(rewriteColumnInSql("SELECT order_total_amount FROM t", "order_total", "order_amount")).toBe(
      "SELECT order_total_amount FROM t",
    );
  });
  test("preserves quotes", () => {
    expect(rewriteColumnInSql('SELECT "order_total" FROM t', "order_total", "order_amount")).toBe(
      'SELECT "order_amount" FROM t',
    );
  });
});
