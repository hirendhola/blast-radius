import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { parseEnglish, normalizeOp, selectProvider, type EnglishLlm } from "../src/english.ts";

// A fake extractor stands in for the Anthropic call so these run offline.
const fakeC1: EnglishLlm = async () => ({
  dataset: { platform: "snowflake", name: "order_entry_db.order_entry.orders" },
  operations: [{ op: "rename_column", column: "order_total", newName: "order_amount" }],
});

describe("parseEnglish", () => {
  test("C1: 'rename orders.order_total to order_amount' -> ChangeSpec", async () => {
    const spec = await parseEnglish(
      "We're renaming the order_total column on order_entry_db.order_entry.orders to order_amount.",
      { llm: fakeC1 },
    );
    expect(spec.dataset).toEqual({
      platform: "snowflake",
      name: "order_entry_db.order_entry.orders",
      env: "PROD",
    });
    expect(spec.operations).toEqual([
      { op: "rename_column", column: "order_total", newName: "order_amount" },
    ]);
    expect(spec.input.kind).toBe("english");
  });

  test("defaults + warns when the model omits a platform", async () => {
    const llm: EnglishLlm = async () => ({
      dataset: { name: "db.s.orders" },
      operations: [{ op: "drop_column", column: "promotion_id" }],
    });
    const spec = await parseEnglish("drop promotion_id from orders", { llm });
    expect(spec.dataset.platform).toBe("snowflake");
    expect(spec.warnings.join(" ")).toContain("Platform not stated");
  });

  test("passes through model warnings", async () => {
    const llm: EnglishLlm = async () => ({
      dataset: { platform: "postgres", name: "db.s.orders" },
      operations: [{ op: "drop_table" }],
      warnings: ["ambiguous: 'orders' could be a view"],
    });
    const spec = await parseEnglish("drop the orders table", { llm });
    expect(spec.warnings).toContain("ambiguous: 'orders' could be a view");
  });

  test("throws when the model returns no operations", async () => {
    const llm: EnglishLlm = async () => ({ dataset: { name: "db.s.orders" }, operations: [] });
    await expect(parseEnglish("do nothing", { llm })).rejects.toThrow(/no operations/);
  });

  test("throws when the model returns no dataset name", async () => {
    const llm: EnglishLlm = async () =>
      ({ dataset: {}, operations: [{ op: "drop_table" }] }) as never;
    await expect(parseEnglish("x", { llm })).rejects.toThrow(/dataset name/);
  });
});

describe("selectProvider", () => {
  const savedKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    delete process.env.GEMINI_API_KEY;
  });
  afterEach(() => {
    if (savedKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = savedKey;
  });

  test("defaults to anthropic when no GEMINI_API_KEY and no explicit provider", () => {
    expect(selectProvider()).toBe("anthropic");
  });

  test("auto-selects gemini when GEMINI_API_KEY is set", () => {
    process.env.GEMINI_API_KEY = "test-key";
    expect(selectProvider()).toBe("gemini");
  });

  test("an explicit provider always wins over auto-detection", () => {
    process.env.GEMINI_API_KEY = "test-key";
    expect(selectProvider({ provider: "anthropic" })).toBe("anthropic");
  });

  test("explicit gemini works even without a key set (surfaces as an auth error later, not here)", () => {
    expect(selectProvider({ provider: "gemini" })).toBe("gemini");
  });
});

describe("normalizeOp", () => {
  test("accepts a well-formed rename", () => {
    expect(normalizeOp({ op: "rename_column", column: "a", newName: "b" })).toEqual({
      op: "rename_column",
      column: "a",
      newName: "b",
    });
  });

  test("rejects an unknown op", () => {
    expect(() => normalizeOp({ op: "frobnicate", column: "a" })).toThrow(/Unknown operation/);
  });

  test("rejects a rename missing newName", () => {
    expect(() => normalizeOp({ op: "rename_column", column: "a" })).toThrow(/newName/);
  });

  test("rejects alter_column_type missing newType", () => {
    expect(() => normalizeOp({ op: "alter_column_type", column: "a" })).toThrow(/newType/);
  });
});
