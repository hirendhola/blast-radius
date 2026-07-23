/**
 * CatalogWriter implementation backed by the real DataHub MCP Server
 * (mcp-server-datahub), via @blast-radius/datahub-mcp. This is the default,
 * live implementation used by the CLI and every live script.
 *
 * Important limitation, verified live: mcp-server-datahub exposes tools to
 * *apply* tags/structured-properties to an asset (add_tags,
 * add_structured_properties) but no tool to *define* a new tag or structured
 * property — and Tag/StructuredProperty aren't even covered by the server's
 * generic entity-search fragments. Defining the `review:pending` /
 * `blast-radius` tags and the `blastRadius.severity` property is therefore a
 * one-time schema-setup step, done via the real `datahub` CLI
 * (apps/catalog/scripts/bootstrap-metadata.ts) — analogous to `CREATE TABLE`
 * before `INSERT`. Every per-report write below (the recurring agent
 * behavior) goes through the MCP Server.
 *
 * See graphql-writer.ts for the earlier direct-GraphQL implementation, kept
 * for reference but not used by the shipped product anymore.
 */
import type { CatalogWriter, DocumentInput, StructuredPropertyDef } from "./writer.ts";
import {
  DataHubMcpConnection,
  type DataHubMcpOptions,
  addTags as mcpAddTags,
  addStructuredProperties as mcpAddStructuredProperties,
  saveDocument as mcpSaveDocument,
} from "@blast-radius/datahub-mcp";

export class McpCatalogWriter implements CatalogWriter {
  private readonly conn: DataHubMcpConnection;

  constructor(opts: DataHubMcpOptions | DataHubMcpConnection = {}) {
    this.conn =
      opts instanceof DataHubMcpConnection ? opts : new DataHubMcpConnection({ ...opts, mutationEnabled: true });
  }

  /** Close the underlying MCP subprocess connection. Call once at the end of a run. */
  async close(): Promise<void> {
    await this.conn.close();
  }

  async ensureTag(id: string): Promise<string> {
    // No MCP tool defines a tag (verified live). Definitions are bootstrapped
    // once via the real `datahub` CLI (bootstrap-metadata.ts); addTags()
    // below surfaces a clear error from the server itself if that step was
    // skipped, rather than us guessing at an existence check we can't
    // reliably perform through MCP for Tag entities.
    return `urn:li:tag:${id}`;
  }

  async addTags(tagUrns: string[], resourceUrn: string, column?: string): Promise<void> {
    await mcpAddTags(this.conn, {
      entity_urns: [resourceUrn],
      tag_urns: tagUrns,
      column_paths: column ? [column] : undefined,
    });
  }

  async ensureStructuredProperty(def: StructuredPropertyDef): Promise<string> {
    // Same reasoning as ensureTag — bootstrapped via the datahub CLI, not MCP.
    return `urn:li:structuredProperty:${def.qualifiedName}`;
  }

  async setStructuredProperty(assetUrn: string, propertyUrn: string, value: string): Promise<void> {
    await mcpAddStructuredProperties(this.conn, {
      entity_urns: [assetUrn],
      property_values: { [propertyUrn]: [value] },
    });
  }

  async saveDocument(input: DocumentInput): Promise<string> {
    const res = await mcpSaveDocument(this.conn, {
      document_type: "Analysis",
      title: input.title,
      content: input.text,
      topics: ["blast-radius-report"],
      related_assets: input.relatedAssets,
    });
    return res.urn;
  }
}
