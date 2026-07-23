/**
 * The analyzer: ChangeSpec + DataHub -> BlastRadiusReport.
 *
 * For each affected column, it:
 *   1. resolves the changed dataset's real URN,
 *   2. walks column-level downstream lineage from the changed field,
 *   3. walks dataset-level downstream to enumerate every affected asset,
 *   4. gathers evidence per asset (stored SQL, column lineage, schema ref),
 *   5. classifies severity — "breaking" ONLY with evidence,
 *   6. generates (never applies) a fix per breaking / needs-review asset.
 */
import {
  type BlastRadiusReport,
  type ChangeSpec,
  type ChangeOp,
  type AffectedAsset,
  type Evidence,
  type Severity,
  summarize,
  assertEvidenceInvariant,
} from "@blast-radius/change-spec";
import type { DataHubClient, LineageNode, ViewLogic } from "./datahub.ts";
import { schemaFieldUrn } from "./datahub.ts";
import {
  storedQueryEvidence,
  lineagePathEvidence,
  schemaReferenceEvidence,
} from "./evidence.ts";
import { generateFix } from "./fix.ts";

export interface AnalyzeOptions {
  /** Max lineage hops to consider. 3 ≈ unlimited for this datapack. Default 3. */
  maxHops?: number;
  /** Clock injection for deterministic report ids/timestamps in tests. */
  now?: () => Date;
}

/** The column a change operation targets, or null if it's table-level. */
function opColumn(op: ChangeOp): string | null {
  switch (op.op) {
    case "rename_column":
    case "drop_column":
    case "alter_column_type":
    case "add_column":
      return op.column;
    case "rename_table":
    case "drop_table":
      return null;
  }
}

/** Merge two evidence lists, de-duplicating by (kind, sourceUrn). */
function mergeEvidence(a: Evidence[], b: Evidence[]): Evidence[] {
  const seen = new Set(a.map((e) => `${e.kind}|${e.sourceUrn ?? ""}`));
  const out = [...a];
  for (const e of b) {
    const k = `${e.kind}|${e.sourceUrn ?? ""}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(e);
    }
  }
  return out;
}

/**
 * Severity from evidence:
 * - stored-query OR column-level lineage-path  -> breaking (hard proof)
 * - schema-reference only                      -> needs-review
 * - no evidence                                -> needs-review (never guess)
 * `add_column` is additive and downgrades to safe.
 */
function classify(evidence: Evidence[], op: ChangeOp): Severity {
  if (op.op === "add_column") return "safe";
  const hard = evidence.some((e) => e.kind === "stored-query" || e.kind === "lineage-path");
  if (hard) return "breaking";
  return "needs-review";
}

export async function analyze(
  spec: ChangeSpec,
  client: DataHubClient,
  opts: AnalyzeOptions = {},
): Promise<BlastRadiusReport> {
  const maxHops = opts.maxHops ?? 3;
  const now = opts.now ?? (() => new Date());

  const { platform, name, env } = spec.dataset;
  const datasetUrn = await client.resolveDatasetUrn(platform, name, env);
  if (!datasetUrn) {
    throw new Error(
      `Could not resolve dataset "${name}" (platform ${platform}, env ${env}) in DataHub.`,
    );
  }

  // Dataset-level downstream: every asset reachable from the changed table.
  const downstream = await client.getDownstream(datasetUrn, maxHops);

  // Fetch stored SQL for the downstream assets that have it, in parallel.
  const viewByUrn = new Map<string, ViewLogic | null>();
  await Promise.all(
    downstream.map(async (n) => {
      viewByUrn.set(n.urn, await client.getViewLogic(n.urn));
    }),
  );

  // Column-level carriers: for each changed column, the set of downstream URNs
  // reached from that column's schemaField lineage. This is the strong signal.
  const columns = spec.operations.map(opColumn).filter((c): c is string => c !== null);
  const carriersByColumn = new Map<string, Set<string>>();
  await Promise.all(
    columns.map(async (col) => {
      const nodes = await client.getDownstream(schemaFieldUrn(datasetUrn, col), maxHops);
      carriersByColumn.set(col, new Set(nodes.map((n) => n.urn)));
    }),
  );

  // Schema fields per downstream dataset (for schema-reference evidence).
  const fieldsByUrn = new Map<string, string[]>();
  await Promise.all(
    downstream
      .filter((n) => n.type === "DATASET")
      .map(async (n) => {
        const fields = await client.getSchemaFields(n.urn);
        fieldsByUrn.set(n.urn, fields.map((f) => f.fieldPath));
      }),
  );

  const affected: AffectedAsset[] = [];

  for (const node of downstream) {
    const view = viewByUrn.get(node.urn) ?? null;
    const fieldPaths = fieldsByUrn.get(node.urn) ?? [];

    // Accumulate evidence across every operation, and remember which op drove
    // the strongest signal so the generated fix matches it.
    let evidence: Evidence[] = [];
    let drivingOp: ChangeOp | null = null;

    for (const op of spec.operations) {
      const col = opColumn(op);
      const perOp: Evidence[] = [];
      if (col) {
        const sq = storedQueryEvidence(node, view, col);
        if (sq) perOp.push(sq);
        const carriers = carriersByColumn.get(col) ?? new Set<string>();
        const lp = lineagePathEvidence(node, col, carriers);
        if (lp) perOp.push(lp);
        const sr = schemaReferenceEvidence(node, col, fieldPaths);
        if (sr) perOp.push(sr);
      } else {
        // Table-level op: reachability alone is the (weaker) signal.
        drivingOp = drivingOp ?? op;
      }
      if (perOp.length > 0) {
        evidence = mergeEvidence(evidence, perOp);
        // Prefer an op that yielded hard evidence as the driver.
        const hard = perOp.some((e) => e.kind === "stored-query" || e.kind === "lineage-path");
        if (hard || drivingOp === null) drivingOp = op;
      }
    }

    const op = drivingOp ?? spec.operations[0]!;
    const severity = classify(evidence, op);
    if (severity === "safe" && evidence.length === 0 && spec.operations.every((o) => o.op === "add_column")) {
      // Purely additive change with no consumption — skip noise.
      continue;
    }

    const asset: AffectedAsset = {
      urn: node.urn,
      name: node.name ?? node.urn,
      platform: node.platform ?? "",
      type: node.type,
      hops: node.degree,
      severity,
      evidence,
    };

    if (severity !== "safe") {
      const fix = generateFix(op, node, view, name);
      if (fix) asset.generatedFix = fix;
    }

    affected.push(asset);
  }

  // Order by severity then proximity so the report leads with the worst.
  const rank: Record<Severity, number> = { breaking: 0, "needs-review": 1, safe: 2 };
  affected.sort((a, b) => rank[a.severity] - rank[b.severity] || a.hops - b.hops);

  // Enforce the invariant before anyone can persist the report.
  assertEvidenceInvariant(affected);

  const ts = now();
  const report: BlastRadiusReport = {
    id: `blast-${datasetUrn.replace(/[^a-zA-Z0-9]+/g, "-").slice(0, 60)}-${ts.getTime()}`,
    createdAt: ts.toISOString(),
    changeSpec: { ...spec, dataset: { ...spec.dataset, urn: datasetUrn } },
    summary: summarize(affected),
    affected,
    status: "pending",
  };
  return report;
}
