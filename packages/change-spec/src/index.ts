/**
 * @blast-radius/change-spec — the single source of truth for shared shapes.
 *
 * Every app (parser, analyze, catalog, dashboard, pr-bot, cli) imports from
 * here and NEVER redefines these locally. See CLAUDE.md "Conventions".
 *
 * The pipeline is:
 *   raw change (SQL / dbt / English)  --parser-->  ChangeSpec
 *   ChangeSpec + DataHub lineage      --analyze-->  BlastRadiusReport
 */

// ---------------------------------------------------------------------------
// The proposed change (output of apps/parser)
// ---------------------------------------------------------------------------

/** How the change was expressed. All three are first-class input paths. */
export type InputKind = "sql" | "dbt" | "english";

/** A dataset the change targets, before/after DataHub URN resolution. */
export interface DatasetRef {
  /** DataHub platform, e.g. "snowflake", "postgres", "dbt". */
  platform: string;
  /**
   * Fully-qualified dataset name as it appears in the change, e.g.
   * "order_entry_db.order_entry.orders". The DataHub datapack namespace
   * prefix (e.g. "b2fd91.") is NOT included here — analyze resolves it.
   */
  name: string;
  /** DataHub environment/fabric. Defaults to "PROD". */
  env: string;
  /**
   * Resolved DataHub dataset URN, once analyze has matched `name` against the
   * catalog. Absent straight out of the parser.
   */
  urn?: string;
}

/**
 * A single atomic change operation. Discriminated on `op`. A ChangeSpec may
 * carry several (a DDL diff can touch multiple columns at once).
 */
export type ChangeOp =
  | { op: "rename_column"; column: string; newName: string; type?: string }
  | { op: "drop_column"; column: string }
  | { op: "add_column"; column: string; dataType?: string }
  | { op: "alter_column_type"; column: string; newType: string; oldType?: string }
  | { op: "rename_table"; newName: string }
  | { op: "drop_table" };

/** The structured proposed change — identical shape from all three parsers. */
export interface ChangeSpec {
  dataset: DatasetRef;
  operations: ChangeOp[];
  /** The original input, kept for provenance and PR-comment context. */
  input: { kind: InputKind; raw: string };
  /**
   * Non-fatal parser notes: assumed platform, ambiguous column, etc. Surfaced
   * to the reviewer so an inferred default is never silently trusted.
   */
  warnings: string[];
}

// ---------------------------------------------------------------------------
// The analysis (output of apps/analyze)
// ---------------------------------------------------------------------------

/**
 * Severity of a change's impact on one downstream asset.
 * - `breaking`      — real evidence shows this asset references the changed
 *                     field and will fail. MUST carry non-empty evidence.
 * - `needs-review`  — downstream but no citable proof of a hard break; a human
 *                     must look. The default when evidence is missing.
 * - `safe`          — reachable but demonstrably unaffected (e.g. the changed
 *                     column is not referenced anywhere in its path).
 */
export type Severity = "breaking" | "needs-review" | "safe";

/** What kind of proof backs a severity classification. */
export type EvidenceKind =
  | "stored-query" // real SQL (e.g. Tableau viewProperties.logic) naming the field
  | "lineage-path" // a column-level lineage edge through a transformation QUERY
  | "schema-reference" // the field appears in a downstream asset's schema
  | "glossary-term"; // a governed glossary term / metric references the field

/** A single, citable piece of evidence. Never fabricated. */
export interface Evidence {
  kind: EvidenceKind;
  /** Human-readable one-liner describing the proof. */
  detail: string;
  /** The DataHub URN this evidence came from (query, dataset, or term). */
  sourceUrn?: string;
  /** The actual SQL snippet, when kind === "stored-query". */
  sql?: string;
}

/** How a generated fix would be applied (never auto-applied — human gate). */
export type FixStrategy =
  | "rewrite-sql" // rewrite the downstream query to the new field
  | "compatibility-view" // expose old name/type via a view during migration
  | "update-dbt-ref" // update a dbt model's column reference
  | "manual"; // needs human judgement; we describe but can't generate

/** A generated (not applied) fix for one affected asset. */
export interface GeneratedFix {
  strategy: FixStrategy;
  description: string;
  /** The concrete fix body — updated SQL, view DDL, dbt snippet. */
  patch?: string;
}

/** One downstream asset judged against the proposed change. */
export interface AffectedAsset {
  urn: string;
  name: string;
  platform: string;
  /** DataHub entity type: DATASET | DASHBOARD | CHART | ... */
  type: string;
  /** Distance (hops) from the changed entity in the lineage graph. */
  hops: number;
  severity: Severity;
  /**
   * Supporting proof. INVARIANT: non-empty whenever severity === "breaking".
   * Enforce with `assertEvidenceInvariant`.
   */
  evidence: Evidence[];
  generatedFix?: GeneratedFix;
}

export type ReviewStatus = "pending" | "cleared";

/** The full analysis, written back into DataHub and shown to reviewers. */
export interface BlastRadiusReport {
  /** Stable id, e.g. derived from the changed dataset + timestamp. */
  id: string;
  createdAt: string; // ISO 8601
  changeSpec: ChangeSpec;
  summary: {
    breaking: number;
    needsReview: number;
    safe: number;
    totalDownstream: number;
  };
  affected: AffectedAsset[];
  status: ReviewStatus;
}

// ---------------------------------------------------------------------------
// Helpers (shared so no app re-implements URN/summary/invariant logic)
// ---------------------------------------------------------------------------

/**
 * Build a DataHub dataset URN. `name` may already include the datapack
 * namespace prefix (e.g. "b2fd91.order_entry_db...."). Env defaults to PROD.
 */
export function datasetUrn(platform: string, name: string, env = "PROD"): string {
  return `urn:li:dataset:(urn:li:dataPlatform:${platform},${name},${env})`;
}

/** Recompute the summary counts from a list of affected assets. */
export function summarize(affected: AffectedAsset[]): BlastRadiusReport["summary"] {
  return {
    breaking: affected.filter((a) => a.severity === "breaking").length,
    needsReview: affected.filter((a) => a.severity === "needs-review").length,
    safe: affected.filter((a) => a.severity === "safe").length,
    totalDownstream: affected.length,
  };
}

/**
 * Enforce the core invariant from CLAUDE.md: a `breaking` classification must
 * cite at least one piece of evidence. Throws if violated — callers should run
 * this before persisting a report so a guess can never be labelled breaking.
 */
export function assertEvidenceInvariant(affected: AffectedAsset[]): void {
  for (const a of affected) {
    if (a.severity === "breaking" && a.evidence.length === 0) {
      throw new Error(
        `Evidence invariant violated: asset ${a.urn} is 'breaking' with no evidence. ` +
          `Downgrade to 'needs-review' or attach evidence.`,
      );
    }
  }
}

/** Human-readable label for an operation, used in reports and PR comments. */
export function describeOp(op: ChangeOp): string {
  switch (op.op) {
    case "rename_column":
      return `rename column \`${op.column}\` → \`${op.newName}\``;
    case "drop_column":
      return `drop column \`${op.column}\``;
    case "add_column":
      return `add column \`${op.column}\`${op.dataType ? ` ${op.dataType}` : ""}`;
    case "alter_column_type":
      return `change type of \`${op.column}\`${op.oldType ? ` from ${op.oldType}` : ""} to ${op.newType}`;
    case "rename_table":
      return `rename table → \`${op.newName}\``;
    case "drop_table":
      return `drop table`;
  }
}
