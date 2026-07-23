/**
 * ReportSearchClient implementation backed by the real DataHub MCP Server,
 * via @blast-radius/datahub-mcp. Default, live implementation used by the
 * dashboard server.
 *
 * Two real constraints discovered live shaped this design:
 *  - `search_documents` deliberately excludes body content ("to avoid context
 *    bloat" per the server's own query comments), so it can only ever give us
 *    metadata. There is no "get document content" tool.
 *  - `grep_documents` (grep *within* known URNs) is therefore the only way to
 *    recover a Document's full text via MCP: grep for our own embed marker
 *    with a large `context_chars` window and the whole payload comes back in
 *    the match excerpt. Verified live recovering a 63KB payload byte-exact.
 *
 * Consequence: listing reports costs one search_documents call plus one
 * grep_documents call per report (to get summary data for the list view) —
 * an N+1 the MCP tool surface leaves no way around. Acceptable at the scale
 * of "how many blast-radius reports exist," not a hot path.
 */
import type { ReportDocument, ReportSearchClient } from "./datahub-search.ts";
import { PAYLOAD_MARKER } from "@blast-radius/catalog";
import {
  DataHubMcpConnection,
  type DataHubMcpOptions,
  searchDocuments,
  grepDocuments,
} from "@blast-radius/datahub-mcp";

const GREP_CONTEXT_CHARS = 300_000; // comfortably covers real reports (36-56KB observed)

export class McpReportSearchClient implements ReportSearchClient {
  private readonly conn: DataHubMcpConnection;

  constructor(opts: DataHubMcpOptions | DataHubMcpConnection = {}) {
    this.conn = opts instanceof DataHubMcpConnection ? opts : new DataHubMcpConnection(opts);
  }

  async close(): Promise<void> {
    await this.conn.close();
  }

  private async fetchByUrn(urn: string, fallbackTitle?: string): Promise<ReportDocument | null> {
    const res = await grepDocuments(this.conn, {
      urns: [urn],
      pattern: PAYLOAD_MARKER,
      context_chars: GREP_CONTEXT_CHARS,
      max_matches_per_doc: 1,
    });
    const hit = res.results.find((r) => r.urn === urn);
    const excerpt = hit?.matches[0]?.excerpt;
    if (!excerpt) return null;
    return { urn, title: hit?.title ?? fallbackTitle ?? urn, createdAtMs: 0, text: excerpt };
  }

  async listReportDocuments(): Promise<ReportDocument[]> {
    const found = await searchDocuments(this.conn, {
      query: "*",
      filter: "tag = urn:li:tag:blast-radius-report",
      num_results: 200,
    });

    const docs = await Promise.all(
      found.searchResults.map(async (r) => {
        const createdAtMs = r.entity.info?.created?.time ?? 0;
        const doc = await this.fetchByUrn(r.entity.urn, r.entity.info?.title);
        return doc ? { ...doc, createdAtMs } : null;
      }),
    );
    return docs.filter((d): d is ReportDocument => d !== null);
  }

  async getReportDocument(urn: string): Promise<ReportDocument | null> {
    return this.fetchByUrn(urn);
  }
}
