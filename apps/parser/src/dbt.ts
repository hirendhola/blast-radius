/**
 * dbt model diff parser: a unified diff of a dbt model (`.sql`) or its
 * `schema.yml` -> ChangeSpec. dbt models are DataHub datasets on the "dbt"
 * platform, so the target name is the model name (the analyzer resolves the
 * full namespaced URN against the catalog).
 *
 * Two diff shapes are supported, both real:
 *   1. A model `.sql` diff — output columns are the final SELECT's aliases.
 *   2. A `schema.yml` diff — columns are `- name: <col>` entries.
 */
import type { ChangeSpec, ChangeOp, DatasetRef } from "@blast-radius/change-spec";

export interface DbtParseOptions {
  /** Override the dbt model name (else derived from the diff file path). */
  model?: string;
  /** DataHub platform. Default "dbt". */
  platform?: string;
  /** DataHub env/fabric. Default "PROD". */
  env?: string;
}

/** An output column extracted from one diff line. */
interface Col {
  /** The exposed column name (alias, or bare column). */
  output: string;
  /** The source expression before any alias (for detecting real renames). */
  expr: string | null;
  /** Declared/cast type, if the line carries one. */
  type: string | null;
}

const YML_NAME = /^\s*-\s*name:\s*([A-Za-z0-9_"'`]+)/;
const YML_DATA_TYPE = /data_type:\s*([A-Za-z0-9_()," ]+)/i;
// `<expr> as <alias>` (case-insensitive AS), capturing expr and alias.
const SQL_ALIAS = /^(.*?)\s+as\s+([A-Za-z0-9_"'`]+)\s*,?\s*$/i;
// A bare `column,` output with no alias.
const SQL_BARE = /^([A-Za-z_][A-Za-z0-9_."'`]*)\s*,?\s*$/;
// A cast like `expr::number(38,2)` or `expr::varchar` — the type is an
// identifier optionally followed by a balanced `(...)` (which may hold commas).
const SQL_CAST = /::\s*([A-Za-z0-9_]+(?:\s*\([^)]*\))?)/i;

function unquote(id: string): string {
  return id.replace(/^["'`]|["'`]$/g, "");
}

/**
 * Map column -> declared type for schema.yml, associating each `data_type:`
 * line with the nearest preceding `- name:` (they live on separate lines).
 */
function ymlTypeMap(lines: string[]): Map<string, string> {
  const map = new Map<string, string>();
  let current: string | null = null;
  for (const line of lines) {
    const name = line.match(YML_NAME);
    if (name) {
      current = unquote(name[1]!);
      continue;
    }
    const dt = line.match(YML_DATA_TYPE);
    if (dt && current) map.set(current, dt[1]!.trim());
  }
  return map;
}

/** Non-column diff lines we should never treat as column changes. */
function isStructural(body: string): boolean {
  return /^(select|from|where|group\s+by|order\s+by|having|with|\{\{|\}\}|--|#|left|right|inner|join|on)\b/i.test(
    body.trim(),
  );
}

/** Extract an output column from one (already sign-stripped) diff line. */
function extractCol(body: string): Col | null {
  const yml = body.match(YML_NAME);
  if (yml) {
    const type = body.match(YML_DATA_TYPE)?.[1]?.trim() ?? null;
    return { output: unquote(yml[1]!), expr: null, type };
  }

  const line = body.trim();
  if (!line || isStructural(line)) return null;

  const castType = line.match(SQL_CAST)?.[1]?.trim() ?? null;

  const alias = line.match(SQL_ALIAS);
  if (alias) {
    return { output: unquote(alias[2]!), expr: alias[1]!.trim(), type: castType };
  }
  const bare = line.match(SQL_BARE);
  if (bare) {
    const col = unquote(bare[1]!.split(".").pop()!);
    return { output: col, expr: col, type: castType };
  }
  return null;
}

/** Derive the model name from a unified-diff `+++`/`---` header path. */
function modelNameFromDiff(raw: string): string | null {
  const m = raw.match(/^\+\+\+\s+[ab]\/(.+?)\s*$/m) ?? raw.match(/^---\s+[ab]\/(.+?)\s*$/m);
  if (!m) return null;
  const path = m[1]!.trim();
  const base = path.split("/").pop()!;
  // strip .sql / .yml / .yaml (schema.yml files derive the model elsewhere)
  return base.replace(/\.(sql|ya?ml)$/i, "");
}

/**
 * Group diff body lines into removed[] and added[] preserving order, and pair
 * them within replace-blocks (a run of `-` immediately followed by `+`).
 */
function diffChanges(raw: string): { removed: string[]; added: string[]; pairs: [string, string][] } {
  const lines = raw.split("\n");
  const removed: string[] = [];
  const added: string[] = [];
  const pairs: [string, string][] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (/^---|^\+\+\+/.test(line)) {
      i++;
      continue;
    }
    if (line.startsWith("-")) {
      const block: string[] = [];
      while (i < lines.length && lines[i]!.startsWith("-") && !lines[i]!.startsWith("---")) {
        block.push(lines[i]!.slice(1));
        i++;
      }
      const addBlock: string[] = [];
      while (i < lines.length && lines[i]!.startsWith("+") && !lines[i]!.startsWith("+++")) {
        addBlock.push(lines[i]!.slice(1));
        i++;
      }
      removed.push(...block);
      added.push(...addBlock);
      const n = Math.min(block.length, addBlock.length);
      for (let k = 0; k < n; k++) pairs.push([block[k]!, addBlock[k]!]);
      // Any surplus removed lines with no added counterpart stay as removals.
      continue;
    }
    if (line.startsWith("+")) {
      // Added block not preceded by a removed block → pure additions.
      while (i < lines.length && lines[i]!.startsWith("+") && !lines[i]!.startsWith("+++")) {
        added.push(lines[i]!.slice(1));
        i++;
      }
      continue;
    }
    i++;
  }
  return { removed, added, pairs };
}

/** Parse a dbt model / schema.yml unified diff into a ChangeSpec. */
export function parseDbtDiff(raw: string, opts: DbtParseOptions = {}): ChangeSpec {
  const env = opts.env ?? "PROD";
  const platform = opts.platform ?? "dbt";
  const warnings: string[] = [];

  const model = opts.model ?? modelNameFromDiff(raw);
  if (!model) {
    throw new Error(
      "Could not determine dbt model name. Include a diff header (+++ b/models/<name>.sql) or pass { model }.",
    );
  }

  const { removed, added, pairs } = diffChanges(raw);
  const removedCols = removed.map(extractCol).filter((c): c is Col => c !== null);
  const addedCols = added.map(extractCol).filter((c): c is Col => c !== null);
  const addedOutputs = new Set(addedCols.map((c) => c.output));
  const removedOutputs = new Set(removedCols.map((c) => c.output));

  const operations: ChangeOp[] = [];
  const consumedRemoved = new Set<string>();
  const consumedAdded = new Set<string>();

  // 1. Paired replace-blocks: rename (output changed) or type change (output
  //    same, declared/cast type changed).
  for (const [rem, add] of pairs) {
    const rc = extractCol(rem);
    const ac = extractCol(add);
    if (!rc || !ac) continue;
    if (rc.output !== ac.output) {
      operations.push({ op: "rename_column", column: rc.output, newName: ac.output });
      consumedRemoved.add(rc.output);
      consumedAdded.add(ac.output);
    } else if (rc.type && ac.type && rc.type !== ac.type) {
      operations.push({
        op: "alter_column_type",
        column: rc.output,
        newType: ac.type,
        oldType: rc.type,
      });
      consumedRemoved.add(rc.output);
      consumedAdded.add(ac.output);
    }
  }

  // 2. Removed-only columns → drops.
  for (const rc of removedCols) {
    if (consumedRemoved.has(rc.output)) continue;
    if (!addedOutputs.has(rc.output)) {
      operations.push({ op: "drop_column", column: rc.output });
      consumedRemoved.add(rc.output);
    }
  }

  // 3. Added-only columns → adds.
  for (const ac of addedCols) {
    if (consumedAdded.has(ac.output)) continue;
    if (!removedOutputs.has(ac.output)) {
      operations.push({ op: "add_column", column: ac.output, dataType: ac.type ?? undefined });
      consumedAdded.add(ac.output);
    }
  }

  // 4. schema.yml type changes: same column name, changed `data_type:` line
  //    (which sits on its own line, so the pair-step above can't see it).
  const remTypes = ymlTypeMap(removed);
  const addTypes = ymlTypeMap(added);
  for (const [name, newType] of addTypes) {
    const oldType = remTypes.get(name);
    if (oldType && oldType !== newType && !consumedRemoved.has(name) && !consumedAdded.has(name)) {
      operations.push({ op: "alter_column_type", column: name, newType, oldType });
      consumedRemoved.add(name);
      consumedAdded.add(name);
    }
  }

  if (operations.length === 0) {
    throw new Error("No column-level changes detected in dbt diff.");
  }

  if (!opts.platform) {
    warnings.push(`Assumed dbt platform; model "${model}" URN resolved against the catalog by analyze.`);
  }

  const dataset: DatasetRef = { platform, name: model, env };
  return { dataset, operations, input: { kind: "dbt", raw }, warnings };
}
