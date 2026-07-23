/**
 * Evidence detection. Given a changed column and a downstream asset, decide
 * whether there is *real, citable* proof that the asset consumes the column —
 * a stored SQL reference, a column-level lineage edge, or a schema field.
 *
 * The rule from CLAUDE.md: never classify "breaking" without evidence. This
 * module only ever produces evidence it can point at; the classifier downgrades
 * to "needs-review" when none is found.
 */
import type { Evidence } from "@blast-radius/change-spec";
import type { LineageNode, ViewLogic } from "./datahub.ts";

/**
 * Does `sql` reference `column` as an identifier (not as a substring of a
 * longer name)? Word-boundary match, case-insensitive, tolerant of the
 * `table.column` and `"column"` forms.
 */
export function sqlReferencesColumn(sql: string, column: string): boolean {
  const c = column.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // (^|[^\w.]) avoids matching the tail of a.order_total; ([^\w]|$) avoids
  // matching order_total_amount. A leading `.` (t.order_total) is allowed.
  const re = new RegExp(`(^|[^\\w])"?${c}"?(?=[^\\w]|$)`, "i");
  return re.test(sql);
}

/** Every column name referenced in `sql` from a candidate set. */
export function columnsReferenced(sql: string, columns: string[]): string[] {
  return columns.filter((col) => sqlReferencesColumn(sql, col));
}

/**
 * Build stored-query evidence when a downstream asset's view SQL names the
 * changed column. Returns null when the SQL doesn't reference it.
 */
export function storedQueryEvidence(
  node: LineageNode,
  view: ViewLogic | null,
  column: string,
): Evidence | null {
  if (!view || !sqlReferencesColumn(view.logic, column)) return null;
  return {
    kind: "stored-query",
    detail: `Stored SQL on ${node.name ?? node.urn} references \`${column}\``,
    sourceUrn: node.urn,
    sql: view.logic.trim(),
  };
}

/**
 * Column-level lineage evidence: the changed column reaches this asset through
 * a real lineage edge (the asset URN appears in the schemaField downstream
 * set). `downstreamColumnCarriers` is the set of dataset URNs reached from the
 * changed column's schemaField lineage.
 */
export function lineagePathEvidence(
  node: LineageNode,
  column: string,
  downstreamColumnCarriers: Set<string>,
): Evidence | null {
  if (!downstreamColumnCarriers.has(node.urn)) return null;
  return {
    kind: "lineage-path",
    detail: `Column \`${column}\` flows into ${node.name ?? node.urn} via column-level lineage (${node.degree} hop${node.degree === 1 ? "" : "s"})`,
    sourceUrn: node.urn,
  };
}

/**
 * Schema-reference evidence: the changed column name appears verbatim as a
 * field in the downstream dataset's schema (a propagated column). Weaker than
 * a stored query but still citable.
 */
export function schemaReferenceEvidence(
  node: LineageNode,
  column: string,
  downstreamFieldPaths: string[],
): Evidence | null {
  const hit = downstreamFieldPaths.some((f) => f.toLowerCase() === column.toLowerCase());
  if (!hit) return null;
  return {
    kind: "schema-reference",
    detail: `Downstream dataset ${node.name ?? node.urn} exposes a field named \`${column}\``,
    sourceUrn: node.urn,
  };
}
