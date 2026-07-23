/**
 * @blast-radius/datahub-mcp — the real runtime connection to DataHub's MCP
 * Server (mcp-server-datahub, spawned via uvx, spoken to over stdio using the
 * official @modelcontextprotocol/sdk client). This is what apps/analyze,
 * apps/catalog, and apps/dashboard use to talk to DataHub.
 */
export { DataHubMcpConnection, type DataHubMcpOptions } from "./connection.ts";
export {
  search,
  getLineageDownstream,
  getEntities,
  listSchemaFields,
  addTags,
  addStructuredProperties,
  saveDocument,
  searchDocuments,
  grepDocuments,
  type McpSearchEntity,
  type McpSearchResult,
  type McpLineageEntity,
  type McpLineageResult,
  type McpEntity,
  type McpSchemaFieldsResult,
  type McpDocumentType,
  type SaveDocumentResult,
  type McpDocumentSearchEntity,
  type McpDocumentSearchResult,
  type McpGrepMatch,
  type McpGrepDocResult,
  type McpGrepResult,
} from "./tools.ts";
