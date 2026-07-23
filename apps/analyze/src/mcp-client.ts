/**
 * DataHubClient implementation backed by the real DataHub MCP Server
 * (mcp-server-datahub), via @blast-radius/datahub-mcp. This is the default,
 * live implementation used by the CLI and every live script — it satisfies
 * the hackathon's requirement to integrate through the MCP Server, not just
 * "the open-source platform" in the abstract.
 *
 * See graphql-client.ts for the earlier direct-GraphQL implementation, kept
 * for reference but not used by the shipped product anymore.
 */
import type { DataHubClient, LineageNode, SchemaField, ViewLogic } from "./datahub.ts";
import { isSchemaFieldUrn, parseSchemaFieldUrn } from "./datahub.ts";
import {
  DataHubMcpConnection,
  type DataHubMcpOptions,
  search,
  getLineageDownstream,
  getEntities,
  listSchemaFields,
} from "@blast-radius/datahub-mcp";

export class McpDataHubClient implements DataHubClient {
  private readonly conn: DataHubMcpConnection;

  constructor(opts: DataHubMcpOptions | DataHubMcpConnection = {}) {
    this.conn = opts instanceof DataHubMcpConnection ? opts : new DataHubMcpConnection(opts);
  }

  /** Close the underlying MCP subprocess connection. Call once at the end of a run. */
  async close(): Promise<void> {
    await this.conn.close();
  }

  async resolveDatasetUrn(platform: string, name: string, env: string): Promise<string | null> {
    const filter = `entity_type = dataset AND platform = ${platform} AND env = ${env}`;
    const res = await search(this.conn, { query: name, filter, num_results: 50 });

    const wantPlatform = `urn:li:dataPlatform:${platform},`;
    const wantEnvSuffix = `,${env})`;
    const candidates = res.searchResults
      .map((r) => r.entity.urn)
      .filter((urn) => urn.includes(wantPlatform) && urn.endsWith(wantEnvSuffix));

    // Prefer an exact tail match on the dotted name (ignoring the namespace
    // prefix and case — datapacks mix ORDER_ENTRY_DB / order_entry_db).
    const lname = name.toLowerCase();
    const exact = candidates.find((urn) => {
      const inner = urn.match(/,([^,]+),[^,]+\)$/)?.[1]?.toLowerCase() ?? "";
      return inner === lname || inner.endsWith(`.${lname}`) || inner.split(".").pop() === lname.split(".").pop();
    });
    return exact ?? candidates[0] ?? null;
  }

  async getSchemaFields(urn: string): Promise<SchemaField[]> {
    const res = await listSchemaFields(this.conn, { urn, limit: 500 });
    return res.fields;
  }

  async getDownstream(urn: string, maxHops: number): Promise<LineageNode[]> {
    // The interface addresses a single column via a schemaField URN; the MCP
    // tool instead takes the dataset URN plus a separate `column` argument.
    const parsed = isSchemaFieldUrn(urn) ? parseSchemaFieldUrn(urn) : null;
    const targetUrn = parsed ? parsed.datasetUrn : urn;
    const column = parsed?.column;

    const res = await getLineageDownstream(this.conn, {
      urn: targetUrn,
      column,
      max_hops: maxHops,
      max_results: 200,
    });

    return res.searchResults
      .filter((r) => r.degree <= maxHops)
      .map((r) => ({
        urn: r.entity.urn,
        type: r.entity.type,
        degree: r.degree,
        platform: r.entity.platform?.name,
        name: r.entity.name ?? r.entity.properties?.name,
        subTypes: r.entity.subTypes?.typeNames,
      }));
  }

  async getViewLogic(urn: string): Promise<ViewLogic | null> {
    if (isSchemaFieldUrn(urn)) return null;
    const [entity] = await getEntities(this.conn, [urn]);
    const vp = entity?.viewProperties;
    return vp?.logic ? { logic: vp.logic, language: vp.language } : null;
  }
}
