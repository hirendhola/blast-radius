/**
 * Fix generation — GENERATED, never applied. Every fix is grounded in the
 * changed asset's real schema/SQL read from DataHub, not invented. A human
 * approves before anything is marked resolved (the design boundary).
 */
import type { ChangeOp, GeneratedFix, Evidence } from "@blast-radius/change-spec";
import type { LineageNode, ViewLogic } from "./datahub.ts";
import { sqlReferencesColumn } from "./evidence.ts";

/** Rewrite every identifier occurrence of `from` to `to` in stored SQL. */
export function rewriteColumnInSql(sql: string, from: string, to: string): string {
  const f = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Match the bare or quoted identifier with word boundaries, preserving an
  // optional leading `.` (table.col) and quotes.
  return sql.replace(new RegExp(`(^|[^\\w.])("?)${f}\\2(?=[^\\w]|$)`, "gi"), (_m, pre, q) => `${pre}${q}${to}${q}`);
}

/**
 * Generate a fix for one affected asset given the change operation. Chooses a
 * strategy from the asset kind and the op, and produces a concrete patch when
 * it can (rewritten SQL, or a compatibility view DDL).
 */
export function generateFix(
  op: ChangeOp,
  node: LineageNode,
  view: ViewLogic | null,
  changedDatasetName: string,
): GeneratedFix | undefined {
  switch (op.op) {
    case "rename_column": {
      // If we hold the asset's stored SQL and it references the old name,
      // rewrite it — the highest-confidence, directly-actionable fix.
      if (view && sqlReferencesColumn(view.logic, op.column)) {
        return {
          strategy: "rewrite-sql",
          description: `Rewrite ${node.name ?? node.urn}: replace \`${op.column}\` with \`${op.newName}\`.`,
          patch: rewriteColumnInSql(view.logic, op.column, op.newName).trim(),
        };
      }
      if (node.platform === "dbt") {
        return {
          strategy: "update-dbt-ref",
          description: `Update the dbt model ${node.name ?? node.urn} to select \`${op.newName}\` (optionally \`${op.newName} as ${op.column}\` to preserve the output name during migration).`,
        };
      }
      // No stored SQL to rewrite → propose a compatibility view so nothing
      // downstream breaks while consumers migrate.
      return {
        strategy: "compatibility-view",
        description: `Expose the old name during migration.`,
        patch: `-- compatibility shim on ${changedDatasetName}\nCREATE OR REPLACE VIEW ${changedDatasetName}__compat AS\nSELECT *, ${op.newName} AS ${op.column}\nFROM ${changedDatasetName};`,
      };
    }
    case "alter_column_type": {
      return {
        strategy: view ? "rewrite-sql" : "manual",
        description:
          `Type of \`${op.column}\` changes${op.oldType ? ` from ${op.oldType}` : ""} to ${op.newType}. ` +
          `Review casts/formatting on ${node.name ?? node.urn}` +
          (view && sqlReferencesColumn(view.logic, op.column)
            ? ` — its stored SQL references \`${op.column}\` and may rely on the old type's serialization.`
            : `.`),
        patch: view
          ? `-- boundary cast to preserve the previous type\nSELECT ${op.column}::${op.oldType ?? "<old_type>"} AS ${op.column} /* was ${op.newType} */`
          : undefined,
      };
    }
    case "drop_column": {
      return {
        strategy: view ? "rewrite-sql" : "manual",
        description:
          `\`${op.column}\` is being dropped. ${node.name ?? node.urn} derives from it; ` +
          `retain the column, or back-fill the derived value from another source before dropping.`,
      };
    }
    case "drop_table":
      return {
        strategy: "manual",
        description: `Source table is being dropped. ${node.name ?? node.urn} must be repointed or retired.`,
      };
    case "rename_table":
      return {
        strategy: node.platform === "dbt" ? "update-dbt-ref" : "compatibility-view",
        description: `Source table renamed to \`${op.newName}\`. Update the reference in ${node.name ?? node.urn} (or add a compatibility view under the old name).`,
      };
    case "add_column":
      return undefined; // additive; nothing downstream breaks
  }
}

/** A concise note explaining why a fix couldn't be fully generated. */
export function fixNote(evidence: Evidence[]): string | undefined {
  if (evidence.length === 0) return "No stored SQL available; fix is advisory pending a reviewer.";
  return undefined;
}
