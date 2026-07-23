import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseChange, detectKind } from "../src/index.ts";
import type { EnglishLlm } from "../src/english.ts";

const fx = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");

describe("detectKind", () => {
  test("SQL DDL -> sql", () => {
    expect(detectKind(fx("c1_orders_rename.sql"))).toBe("sql");
  });
  test("unified diff of a model file -> dbt", () => {
    expect(detectKind(fx("c1_order_details.model.sql.diff"))).toBe("dbt");
    expect(detectKind(fx("c1_order_details.schema.yml.diff"))).toBe("dbt");
  });
  test("prose -> english", () => {
    expect(detectKind("Please rename order_total to order_amount on the orders table.")).toBe(
      "english",
    );
  });
});

describe("parseChange dispatch", () => {
  test("routes sql", async () => {
    const spec = await parseChange({
      kind: "sql",
      raw: fx("c1_orders_rename.sql"),
      options: { platform: "snowflake" },
    });
    expect(spec.operations[0]).toEqual({
      op: "rename_column",
      column: "order_total",
      newName: "order_amount",
    });
  });

  test("routes dbt", async () => {
    const spec = await parseChange({ kind: "dbt", raw: fx("c1_order_details.model.sql.diff") });
    expect(spec.dataset.platform).toBe("dbt");
  });

  test("routes english (injected llm)", async () => {
    const llm: EnglishLlm = async () => ({
      dataset: { platform: "snowflake", name: "order_entry_db.order_entry.orders" },
      operations: [{ op: "rename_column", column: "order_total", newName: "order_amount" }],
    });
    const spec = await parseChange({ kind: "english", raw: "rename it", options: { llm } });
    expect(spec.input.kind).toBe("english");
    expect(spec.operations[0]!.op).toBe("rename_column");
  });

  test("all three paths agree on the C1 rename operation", async () => {
    const sql = await parseChange({
      kind: "sql",
      raw: fx("c1_orders_rename.sql"),
      options: { platform: "snowflake" },
    });
    const dbt = await parseChange({ kind: "dbt", raw: fx("c1_order_details.schema.yml.diff") });
    const llm: EnglishLlm = async () => ({
      dataset: { platform: "snowflake", name: "order_entry_db.order_entry.orders" },
      operations: [{ op: "rename_column", column: "order_total", newName: "order_amount" }],
    });
    const eng = await parseChange({ kind: "english", raw: "rename it", options: { llm } });

    const rename = { op: "rename_column", column: "order_total", newName: "order_amount" } as const;
    expect(sql.operations).toContainEqual(rename);
    expect(dbt.operations).toContainEqual(rename);
    expect(eng.operations).toContainEqual(rename);
  });
});
