import { describe, expect, test } from "bun:test";
import { parseCliArgs, parsePrRef } from "../src/args.ts";

describe("parseCliArgs", () => {
  test("parses the bare file positional with defaults", () => {
    const opts = parseCliArgs(["diff.sql"]);
    expect(opts.file).toBe("diff.sql");
    expect(opts.json).toBe(false);
    expect(opts.publish).toBe(false);
    expect(opts.failOn).toBe("breaking");
    expect(opts.pr).toBeUndefined();
    expect(opts.help).toBe(false);
  });

  test("parses all flags", () => {
    const opts = parseCliArgs([
      "diff.sql",
      "--kind", "sql",
      "--platform", "postgres",
      "--env", "STAGING",
      "--json",
      "--publish",
      "--pr", "acme/warehouse#42",
      "--fail-on", "needs-review",
    ]);
    expect(opts.kind).toBe("sql");
    expect(opts.platform).toBe("postgres");
    expect(opts.env).toBe("STAGING");
    expect(opts.json).toBe(true);
    expect(opts.publish).toBe(true);
    expect(opts.pr).toEqual({ owner: "acme", repo: "warehouse", prNumber: 42 });
    expect(opts.failOn).toBe("needs-review");
  });

  test("--help short-circuits without requiring a file", () => {
    expect(parseCliArgs(["--help"]).help).toBe(true);
  });

  test("throws when the file argument is missing", () => {
    expect(() => parseCliArgs([])).toThrow(/diff-file/);
  });

  test("throws on an invalid --kind", () => {
    expect(() => parseCliArgs(["x.sql", "--kind", "yaml"])).toThrow(/--kind/);
  });

  test("throws on an invalid --fail-on", () => {
    expect(() => parseCliArgs(["x.sql", "--fail-on", "maybe"])).toThrow(/--fail-on/);
  });
});

describe("parsePrRef", () => {
  test("parses owner/repo#number", () => {
    expect(parsePrRef("acme/warehouse#7")).toEqual({ owner: "acme", repo: "warehouse", prNumber: 7 });
  });
  test("throws on a malformed ref", () => {
    expect(() => parsePrRef("not-a-ref")).toThrow(/owner\/repo#123/);
  });
});
