/**
 * @blast-radius/analyze — ChangeSpec + DataHub lineage -> BlastRadiusReport.
 * Read-only against the catalog; generates (never applies) fixes.
 */
export { analyze, type AnalyzeOptions } from "./analyze.ts";
export {
  type DataHubClient,
  type LineageNode,
  type SchemaField,
  type ViewLogic,
  schemaFieldUrn,
  isSchemaFieldUrn,
  platformOfUrn,
} from "./datahub.ts";
export { GmsGraphQLClient, type GmsClientOptions } from "./graphql-client.ts";
export {
  sqlReferencesColumn,
  columnsReferenced,
  storedQueryEvidence,
  lineagePathEvidence,
  schemaReferenceEvidence,
} from "./evidence.ts";
export { generateFix, rewriteColumnInSql } from "./fix.ts";
