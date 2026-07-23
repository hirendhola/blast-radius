/**
 * CatalogWriter — the mutation surface the publisher depends on. Real impl
 * calls GMS GraphQL mutations; tests inject a fake that records calls.
 *
 * This is the ONLY module in the project that mutates DataHub, and it mutates
 * METADATA only (documents, tags, structured properties). It never touches a
 * warehouse and never applies a generated fix.
 */

/** Constants for the blast-radius metadata we create. */
export const REVIEW_PENDING_TAG = "review:pending";
export const REVIEW_CLEARED_TAG = "review:cleared";
export const BLAST_RADIUS_TAG = "blast-radius";
/** Structured property qualifiedName for per-asset severity. */
export const SEVERITY_PROP_QN = "blastRadius.severity";
export const SEVERITY_PROP_URN = `urn:li:structuredProperty:${SEVERITY_PROP_QN}`;

/** Definition needed to create the severity structured property (idempotent). */
export interface StructuredPropertyDef {
  qualifiedName: string;
  displayName: string;
  description: string;
  /** dataType URN, e.g. urn:li:dataType:datahub.string. */
  valueType: string;
  cardinality: "SINGLE" | "MULTIPLE";
  /** entityType URNs the property may attach to. */
  entityTypes: string[];
  allowedValues?: { value: string; description?: string }[];
}

/** Contents of a report Document written into DataHub. */
export interface DocumentInput {
  /** Stable id (without the urn:li:document: prefix). */
  id: string;
  title: string;
  /** Markdown body. */
  text: string;
  /** Asset URNs this document is about (the affected assets). */
  relatedAssets: string[];
}

/**
 * Read-only-plus-metadata-write surface. Every method is idempotent where the
 * catalog allows it (create-if-absent for tags/properties).
 */
export interface CatalogWriter {
  /** Create a tag if it doesn't exist; returns its URN. Idempotent. */
  ensureTag(id: string, description?: string): Promise<string>;
  /** Attach tags to an asset (or a sub-resource column). Idempotent. */
  addTags(tagUrns: string[], resourceUrn: string, column?: string): Promise<void>;
  /** Create the structured-property definition if absent. Idempotent. */
  ensureStructuredProperty(def: StructuredPropertyDef): Promise<string>;
  /** Set a structured-property value on an asset. */
  setStructuredProperty(assetUrn: string, propertyUrn: string, value: string): Promise<void>;
  /** Create (or replace) a Document. Returns its URN. */
  saveDocument(input: DocumentInput): Promise<string>;
}
