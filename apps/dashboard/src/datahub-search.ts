/**
 * The DataHub read surface the dashboard needs: finding published
 * blast-radius-report Documents and fetching one by id. Verified live against
 * GMS: filtering searchAcrossEntities by `typeNames: ["blast-radius-report"]`
 * reliably finds our Documents (full-text query on the title did not, so we
 * don't rely on it), and `contents.text` can be fetched in the same call — no
 * N+1 needed for the list view.
 *
 * Read-only. Same injectable-client shape as the other apps.
 *
 * NOT used by the shipped dashboard server — kept as an alternate,
 * direct-GraphQL implementation for reference. The live product path uses
 * McpReportSearchClient (see mcp-search.ts), which reads through the real MCP
 * Server to satisfy the hackathon's DataHub integration requirement.
 */

/** One Document as the dashboard needs it, before payload extraction. */
export interface ReportDocument {
  urn: string;
  title: string;
  createdAtMs: number;
  /** Full Markdown + embedded JSON payload (see @blast-radius/catalog/payload). */
  text: string;
}

export interface ReportSearchClient {
  /** All Documents tagged with the blast-radius-report subtype. */
  listReportDocuments(): Promise<ReportDocument[]>;
  /** A single Document by its DataHub URN. */
  getReportDocument(urn: string): Promise<ReportDocument | null>;
}

export interface GmsSearchOptions {
  url?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}

const LIST_QUERY = /* GraphQL */ `
  query ListReportDocs($filters: [FacetFilterInput!]!) {
    searchAcrossEntities(
      input: { types: [DOCUMENT], query: "*", start: 0, count: 200, filters: $filters }
    ) {
      total
      searchResults {
        entity {
          urn
          ... on Document {
            info { title created { time } contents { text } }
          }
        }
      }
    }
  }
`;

const GET_QUERY = /* GraphQL */ `
  query GetReportDoc($urn: String!) {
    document(urn: $urn) {
      urn
      info { title created { time } contents { text } }
    }
  }
`;

export class GmsReportSearchClient implements ReportSearchClient {
  private readonly url: string;
  private readonly token: string | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: GmsSearchOptions = {}) {
    this.url = (opts.url ?? process.env.DATAHUB_GMS_URL ?? "http://localhost:8080").replace(/\/$/, "");
    this.token = opts.token ?? process.env.DATAHUB_GMS_TOKEN;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const res = await this.fetchImpl(`${this.url}/api/graphql`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`DataHub GraphQL ${res.status}: ${await res.text()}`);
    const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
    if (body.errors?.length) {
      throw new Error(`DataHub GraphQL errors: ${body.errors.map((e) => e.message).join("; ")}`);
    }
    if (!body.data) throw new Error("DataHub GraphQL returned no data.");
    return body.data;
  }

  async listReportDocuments(): Promise<ReportDocument[]> {
    type Entity = { urn: string; info?: { title: string; created: { time: number }; contents: { text: string } } };
    type Resp = { searchAcrossEntities: { searchResults: { entity: Entity }[] } };
    const data = await this.gql<Resp>(LIST_QUERY, {
      filters: [{ field: "typeNames", values: ["blast-radius-report"] }],
    });
    return data.searchAcrossEntities.searchResults
      .filter((r) => r.entity.info)
      .map((r) => ({
        urn: r.entity.urn,
        title: r.entity.info!.title,
        createdAtMs: r.entity.info!.created.time,
        text: r.entity.info!.contents.text,
      }));
  }

  async getReportDocument(urn: string): Promise<ReportDocument | null> {
    type Resp = { document: { urn: string; info: { title: string; created: { time: number }; contents: { text: string } } } | null };
    const data = await this.gql<Resp>(GET_QUERY, { urn });
    if (!data.document) return null;
    return {
      urn: data.document.urn,
      title: data.document.info.title,
      createdAtMs: data.document.info.created.time,
      text: data.document.info.contents.text,
    };
  }
}
