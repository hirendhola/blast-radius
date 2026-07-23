/**
 * @blast-radius/catalog — write a BlastRadiusReport back into DataHub
 * (Document + tags + structured properties) and render it to Markdown.
 * Metadata-only mutations; never applies a fix.
 */
export {
  type CatalogWriter,
  type StructuredPropertyDef,
  type DocumentInput,
  REVIEW_PENDING_TAG,
  REVIEW_CLEARED_TAG,
  BLAST_RADIUS_TAG,
  SEVERITY_PROP_QN,
  SEVERITY_PROP_URN,
} from "./writer.ts";
export { McpCatalogWriter } from "./mcp-writer.ts";
export { GmsGraphQLWriter, type GmsWriterOptions, tagUrn } from "./graphql-writer.ts";
export { renderReportMarkdown, renderHeadline } from "./render.ts";
export { embedReportPayload, extractReportPayload, PAYLOAD_MARKER } from "./payload.ts";
export {
  publishReport,
  reviewPendingTagUrn,
  SEVERITY_PROP_DEF,
  type PublishResult,
  type PublishOptions,
} from "./publish.ts";
