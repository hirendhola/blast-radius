/**
 * DataHub client — the seam the analyzer depends on. The real implementation
 * calls the GMS GraphQL endpoint; tests inject a fake so the analyzer runs
 * offline and deterministically (mirrors the parser's injectable LLM).
 *
 * Everything here is READ-ONLY. Nothing in the analyzer mutates the catalog
 * (writes are apps/catalog's job) and nothing executes SQL against a warehouse.
 */

/** A schema field as DataHub returns it. */
export interface SchemaField {
  fieldPath: string;
  nativeDataType?: string;
}

/** One downstream node from a lineage search. */
export interface LineageNode {
  urn: string;
  /** DataHub entity type: DATASET | DASHBOARD | CHART | ... */
  type: string;
  /** Hops from the source entity. */
  degree: number;
  platform?: string;
  name?: string;
  /** Sub-type list, e.g. ["View","Custom SQL"], when present. */
  subTypes?: string[];
}

/** A dataset's stored SQL (Tableau/Looker/PowerBI view logic). */
export interface ViewLogic {
  logic: string;
  language?: string;
}

/**
 * The read-only DataHub surface the analyzer needs. Kept deliberately small —
 * one method per real GraphQL query used in Phase 4.
 */
export interface DataHubClient {
  /**
   * Resolve a change's dataset name (WITHOUT the datapack namespace prefix)
   * to a concrete dataset URN on the given platform. Returns null if no match.
   */
  resolveDatasetUrn(platform: string, name: string, env: string): Promise<string | null>;

  /** Schema fields for a dataset URN. */
  getSchemaFields(urn: string): Promise<SchemaField[]>;

  /**
   * Downstream lineage for a dataset OR a schemaField URN. Passing a
   * schemaField URN yields column-level downstream (the columns that consume
   * the changed field). `maxHops` of 3 is effectively unlimited here.
   */
  getDownstream(urn: string, maxHops: number): Promise<LineageNode[]>;

  /** Stored view SQL for a dataset, if it has any (else null). */
  getViewLogic(urn: string): Promise<ViewLogic | null>;
}

// ---------------------------------------------------------------------------
// URN helpers (schemaField URNs are how DataHub addresses a single column)
// ---------------------------------------------------------------------------

/** Build a schemaField URN for `column` on `datasetUrn`. */
export function schemaFieldUrn(datasetUrn: string, column: string): string {
  return `urn:li:schemaField:(${datasetUrn},${column})`;
}

/** True if a URN addresses a single column rather than a whole entity. */
export function isSchemaFieldUrn(urn: string): boolean {
  return urn.startsWith("urn:li:schemaField:");
}

/**
 * Decompose a schemaField URN back into its dataset URN and column name.
 * Inverse of schemaFieldUrn(). The dataset URN itself contains commas (inside
 * its own parens), so we match on the *last* comma before the closing paren
 * rather than the first.
 */
export function parseSchemaFieldUrn(urn: string): { datasetUrn: string; column: string } | null {
  const m = urn.match(/^urn:li:schemaField:\((.+),([^,()]+)\)$/);
  if (!m) return null;
  return { datasetUrn: m[1]!, column: m[2]! };
}

/** The platform slug embedded in a dataset URN, e.g. "snowflake". */
export function platformOfUrn(urn: string): string | undefined {
  return urn.match(/urn:li:dataPlatform:([^,]+),/)?.[1];
}
