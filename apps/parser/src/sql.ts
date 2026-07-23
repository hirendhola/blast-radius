/**
 * SQL DDL parser: `ALTER TABLE ... RENAME/DROP/ALTER COLUMN`, `DROP TABLE`,
 * etc. -> ChangeSpec. Deliberately small and tolerant — it targets the DDL
 * dialects the demo warehouses emit (Snowflake / Postgres), not a full SQL
 * grammar.
 *
 * Platform is not expressible in raw DDL, so it comes from options
 * (default "snowflake"); we record a warning when we fall back to the default.
 */
import type { ChangeSpec, ChangeOp, DatasetRef } from "@blast-radius/change-spec";

export interface SqlParseOptions {
  /** DataHub platform for the target table. Default "snowflake". */
  platform?: string;
  /** DataHub env/fabric. Default "PROD". */
  env?: string;
}

/** Strip surrounding quotes/backticks/brackets from one identifier part. */
function unquoteIdent(id: string): string {
  const t = id.trim();
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("`") && t.endsWith("`")) ||
    (t.startsWith("[") && t.endsWith("]"))
  ) {
    return t.slice(1, -1);
  }
  return t;
}

/** Normalize a possibly-dotted, possibly-quoted table name to `a.b.c`. */
function normalizeTable(raw: string): string {
  return raw
    .trim()
    .replace(/;+$/, "")
    .split(".")
    .map(unquoteIdent)
    .join(".");
}

/** Split a DDL script into individual statements on `;`, dropping comments. */
function splitStatements(sql: string): string[] {
  const noBlock = sql.replace(/\/\*[\s\S]*?\*\//g, " ");
  const noLine = noBlock
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");
  return noLine
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Parse one statement into { table, op }. Returns null for statements we don't
 * recognise (the caller records a warning). Order of checks matters — more
 * specific patterns first.
 */
function parseStatement(stmt: string): { table: string; op: ChangeOp } | null {
  const s = stmt.replace(/\s+/g, " ").trim();

  // DROP TABLE [IF EXISTS] <table>
  let m = s.match(/^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(.+)$/i);
  if (m) return { table: normalizeTable(m[1]!), op: { op: "drop_table" } };

  // Everything else is ALTER TABLE [IF EXISTS] <table> <action>
  m = s.match(/^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(\S+)\s+(.+)$/i);
  if (!m) return null;
  const table = normalizeTable(m[1]!);
  const action = m[2]!;

  // RENAME COLUMN a TO b   |   RENAME a TO b
  let a = action.match(/^RENAME\s+(?:COLUMN\s+)?(\S+)\s+TO\s+(\S+)$/i);
  if (a) {
    return {
      table,
      op: { op: "rename_column", column: unquoteIdent(a[1]!), newName: unquoteIdent(a[2]!) },
    };
  }

  // RENAME TO <newtable>   (whole-table rename; must come after RENAME COLUMN)
  a = action.match(/^RENAME\s+TO\s+(\S+)$/i);
  if (a) return { table, op: { op: "rename_table", newName: normalizeTable(a[1]!) } };

  // DROP COLUMN [IF EXISTS] a   |   DROP a
  a = action.match(/^DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?(\S+)$/i);
  if (a) return { table, op: { op: "drop_column", column: unquoteIdent(a[1]!) } };

  // ADD COLUMN a TYPE   |   ADD a TYPE
  a = action.match(/^ADD\s+(?:COLUMN\s+)?(\S+)\s+(.+)$/i);
  if (a) {
    return {
      table,
      op: { op: "add_column", column: unquoteIdent(a[1]!), dataType: a[2]!.trim() },
    };
  }

  // ALTER COLUMN a [SET DATA] TYPE t   (Postgres / Snowflake)
  a = action.match(/^ALTER\s+(?:COLUMN\s+)?(\S+)\s+(?:SET\s+DATA\s+)?TYPE\s+(.+)$/i);
  if (a) {
    return {
      table,
      op: { op: "alter_column_type", column: unquoteIdent(a[1]!), newType: a[2]!.trim() },
    };
  }

  // MODIFY [COLUMN] a t   (MySQL / Snowflake alt syntax)
  a = action.match(/^MODIFY\s+(?:COLUMN\s+)?(\S+)\s+(.+)$/i);
  if (a) {
    return {
      table,
      op: { op: "alter_column_type", column: unquoteIdent(a[1]!), newType: a[2]!.trim() },
    };
  }

  return null;
}

/** Parse a raw SQL DDL diff/script into a ChangeSpec. */
export function parseSql(raw: string, opts: SqlParseOptions = {}): ChangeSpec {
  const env = opts.env ?? "PROD";
  const warnings: string[] = [];
  const platform = opts.platform ?? "snowflake";
  if (!opts.platform) {
    warnings.push(`No platform given; assumed "snowflake". Pass { platform } to override.`);
  }

  const statements = splitStatements(raw);
  const parsed = statements.map((s) => ({ s, r: parseStatement(s) }));

  const recognised = parsed.filter((p) => p.r !== null) as {
    s: string;
    r: { table: string; op: ChangeOp };
  }[];
  for (const p of parsed) {
    if (p.r === null) warnings.push(`Ignored unrecognised statement: "${p.s.slice(0, 80)}"`);
  }

  if (recognised.length === 0) {
    throw new Error("No recognisable DDL statements found in SQL input.");
  }

  // A ChangeSpec targets one dataset. Group by table; if several tables appear,
  // take the first and warn — the analyzer runs one spec per dataset.
  const tables = [...new Set(recognised.map((r) => r.r.table))];
  const target = tables[0]!;
  if (tables.length > 1) {
    warnings.push(
      `Multiple tables in one script (${tables.join(", ")}); using "${target}". ` +
        `Split the diff to analyze the others.`,
    );
  }

  const dataset: DatasetRef = { platform, name: target, env };
  const operations = recognised.filter((r) => r.r.table === target).map((r) => r.r.op);

  return { dataset, operations, input: { kind: "sql", raw }, warnings };
}
