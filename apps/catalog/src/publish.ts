/**
 * Publish a BlastRadiusReport into DataHub per the entity model (CLAUDE.md):
 *   - the report + analysis  -> a Document (save_document)
 *   - each affected asset     -> tagged review:pending + blast-radius (add_tags)
 *   - severity per asset      -> a structured property (upsert_structured_properties)
 *
 * Metadata only. Nothing here executes a migration or applies a fix. The next
 * reviewer inherits the full analysis directly on the affected assets.
 */
import type { BlastRadiusReport } from "@blast-radius/change-spec";
import {
  type CatalogWriter,
  type StructuredPropertyDef,
  REVIEW_PENDING_TAG,
  BLAST_RADIUS_TAG,
  SEVERITY_PROP_QN,
} from "./writer.ts";
import { renderReportMarkdown } from "./render.ts";
import { embedReportPayload } from "./payload.ts";
import { tagUrn } from "./graphql-writer.ts";

/** The severity structured-property definition we ensure exists. */
export const SEVERITY_PROP_DEF: StructuredPropertyDef = {
  qualifiedName: SEVERITY_PROP_QN,
  displayName: "Blast Radius Severity",
  description: "Severity of a proposed upstream schema change's impact on this asset.",
  valueType: "urn:li:dataType:datahub.string",
  cardinality: "SINGLE",
  entityTypes: [
    "urn:li:entityType:datahub.dataset",
    "urn:li:entityType:datahub.dashboard",
    "urn:li:entityType:datahub.chart",
  ],
  allowedValues: [
    { value: "breaking", description: "Real evidence shows this asset will break." },
    { value: "needs-review", description: "Downstream but no hard proof of a break." },
    { value: "safe", description: "Reachable but demonstrably unaffected." },
  ],
};

export interface PublishResult {
  documentUrn: string;
  taggedAssets: number;
  severitiesSet: number;
  /** Non-fatal per-asset failures (e.g. property not attachable to an entity type). */
  warnings: string[];
}

export interface PublishOptions {
  /** Only tag/annotate assets at or above this severity. Default: skip "safe". */
  includeSafe?: boolean;
}

export async function publishReport(
  report: BlastRadiusReport,
  writer: CatalogWriter,
  opts: PublishOptions = {},
): Promise<PublishResult> {
  const warnings: string[] = [];

  // 1. Ensure the metadata definitions exist (idempotent).
  const [pendingUrn, brUrn] = await Promise.all([
    writer.ensureTag(REVIEW_PENDING_TAG, "Blast Radius review pending"),
    writer.ensureTag(BLAST_RADIUS_TAG, "Touched by a Blast Radius impact analysis"),
  ]);
  const severityPropUrn = await writer.ensureStructuredProperty(SEVERITY_PROP_DEF);

  // 2. Write the report Document, linked to the affected assets.
  const targets = report.affected.filter((a) => opts.includeSafe || a.severity !== "safe");
  const documentUrn = await writer.saveDocument({
    id: report.id,
    title: `Blast Radius — ${report.changeSpec.dataset.name}`,
    text: embedReportPayload(renderReportMarkdown(report), report),
    relatedAssets: targets.map((a) => a.urn),
  });

  // 3. Tag each affected asset review:pending + blast-radius, and stamp its
  //    severity as a structured property. Per-asset failures are collected, not
  //    fatal — some BI entity types may reject the property.
  let taggedAssets = 0;
  let severitiesSet = 0;
  for (const asset of targets) {
    try {
      await writer.addTags([pendingUrn, brUrn], asset.urn);
      taggedAssets++;
    } catch (e) {
      warnings.push(`tag ${asset.urn}: ${String(e)}`);
    }
    try {
      await writer.setStructuredProperty(asset.urn, severityPropUrn, asset.severity);
      severitiesSet++;
    } catch (e) {
      warnings.push(`severity ${asset.urn}: ${String(e)}`);
    }
  }

  return { documentUrn, taggedAssets, severitiesSet, warnings };
}

/** Re-export so callers can reference the pending tag URN without re-deriving. */
export const reviewPendingTagUrn = tagUrn(REVIEW_PENDING_TAG);
