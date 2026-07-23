/**
 * Typed wrappers over mcp-server-datahub's tools. Every shape here was
 * captured from a real running server (see the session's probe scripts) —
 * nothing guessed from documentation alone.
 */
import type { DataHubMcpConnection } from "./connection.ts";

// ---------------------------------------------------------------------------
// search
// ---------------------------------------------------------------------------

export interface McpSearchEntity {
  urn: string;
  type?: string;
  name?: string;
  properties?: { name?: string };
  platform?: { name?: string };
  subTypes?: { typeNames?: string[] };
}

export interface McpSearchResult {
  start: number;
  count: number;
  total: number;
  searchResults: { entity: McpSearchEntity }[];
}

export async function search(
  conn: DataHubMcpConnection,
  args: { query: string; filter?: string; num_results?: number; offset?: number },
): Promise<McpSearchResult> {
  return conn.callTool<McpSearchResult>("search", args);
}

// ---------------------------------------------------------------------------
// get_lineage
// ---------------------------------------------------------------------------

export interface McpLineageEntity {
  urn: string;
  type: string;
  name?: string;
  platform?: { name?: string };
  properties?: { name?: string };
  subTypes?: { typeNames?: string[] };
}

export interface McpLineageResult {
  total: number;
  searchResults: { degree: number; entity: McpLineageEntity; lineageColumns?: string[] }[];
}

/** Always requests downstream lineage (the only direction Blast Radius needs). */
export async function getLineageDownstream(
  conn: DataHubMcpConnection,
  args: { urn: string; column?: string; max_hops?: number; max_results?: number },
): Promise<McpLineageResult> {
  const res = await conn.callTool<{ downstreams: McpLineageResult }>("get_lineage", {
    urn: args.urn,
    upstream: false,
    column: args.column,
    max_hops: args.max_hops,
    max_results: args.max_results,
  });
  return res.downstreams;
}

// ---------------------------------------------------------------------------
// get_entities
// ---------------------------------------------------------------------------

export interface McpEntity {
  urn: string;
  name?: string;
  platform?: { name?: string };
  properties?: { name?: string };
  viewProperties?: { materialized?: boolean; logic?: string; language?: string } | null;
  schemaMetadata?: { fields: { fieldPath: string; nativeDataType?: string }[] } | null;
}

/** get_entities returns a bare array, not wrapped in a result envelope. */
export async function getEntities(conn: DataHubMcpConnection, urns: string[]): Promise<McpEntity[]> {
  return conn.callTool<McpEntity[]>("get_entities", { urns });
}

// ---------------------------------------------------------------------------
// list_schema_fields
// ---------------------------------------------------------------------------

export interface McpSchemaFieldsResult {
  urn: string;
  fields: { fieldPath: string; nativeDataType?: string }[];
  totalFields: number;
  returned: number;
  remainingCount: number;
}

export async function listSchemaFields(
  conn: DataHubMcpConnection,
  args: { urn: string; limit?: number; keywords?: string[] },
): Promise<McpSchemaFieldsResult> {
  return conn.callTool<McpSchemaFieldsResult>("list_schema_fields", args);
}

// ---------------------------------------------------------------------------
// add_tags (mutation — requires TOOLS_IS_MUTATION_ENABLED and pre-existing tags)
// ---------------------------------------------------------------------------

export async function addTags(
  conn: DataHubMcpConnection,
  args: { entity_urns: string[]; tag_urns: string[]; column_paths?: (string | null)[] },
): Promise<void> {
  await conn.callTool<unknown>("add_tags", args);
}

// ---------------------------------------------------------------------------
// add_structured_properties (mutation — requires the property definition to
// already exist; see the bootstrap script)
// ---------------------------------------------------------------------------

export async function addStructuredProperties(
  conn: DataHubMcpConnection,
  args: { entity_urns: string[]; property_values: Record<string, (string | number)[]> },
): Promise<void> {
  await conn.callTool<unknown>("add_structured_properties", args);
}

// ---------------------------------------------------------------------------
// save_document (mutation)
// ---------------------------------------------------------------------------

/** The document_type enum mcp-server-datahub actually accepts — fixed, not free-form. */
export type McpDocumentType =
  | "Insight"
  | "Decision"
  | "FAQ"
  | "Analysis"
  | "Summary"
  | "Recommendation"
  | "Note"
  | "Context";

export interface SaveDocumentResult {
  success: boolean;
  urn: string;
  message: string;
  author: string;
}

export async function saveDocument(
  conn: DataHubMcpConnection,
  args: {
    document_type: McpDocumentType;
    title: string;
    content: string;
    urn?: string;
    topics?: string[];
    related_documents?: string[];
    related_assets?: string[];
  },
): Promise<SaveDocumentResult> {
  return conn.callTool<SaveDocumentResult>("save_document", args);
}

// ---------------------------------------------------------------------------
// search_documents (deliberately excludes body content — metadata only)
// ---------------------------------------------------------------------------

export interface McpDocumentSearchEntity {
  urn: string;
  subType?: string;
  info?: {
    title: string;
    created?: { time: number };
    lastModified?: { time: number };
  };
  tags?: { tags: { tag: { urn: string } }[] };
}

export interface McpDocumentSearchResult {
  start: number;
  count: number;
  total: number;
  searchResults: { entity: McpDocumentSearchEntity }[];
}

export async function searchDocuments(
  conn: DataHubMcpConnection,
  args: { query?: string; filter?: string; num_results?: number; offset?: number },
): Promise<McpDocumentSearchResult> {
  return conn.callTool<McpDocumentSearchResult>("search_documents", args);
}

// ---------------------------------------------------------------------------
// grep_documents (the only way to recover full body content by URN — there is
// no "get document content" tool, so we grep for our own embedded-payload
// marker with a large context window and recover the full text from the match)
// ---------------------------------------------------------------------------

export interface McpGrepMatch {
  excerpt: string;
  position: number;
}

export interface McpGrepDocResult {
  urn: string;
  title: string;
  matches: McpGrepMatch[];
  total_matches: number;
}

export interface McpGrepResult {
  results: McpGrepDocResult[];
  total_matches: number;
  documents_with_matches: number;
}

export async function grepDocuments(
  conn: DataHubMcpConnection,
  args: { urns: string[]; pattern: string; context_chars?: number; max_matches_per_doc?: number },
): Promise<McpGrepResult> {
  return conn.callTool<McpGrepResult>("grep_documents", args);
}
