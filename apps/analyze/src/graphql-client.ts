/**
 * Real DataHub client backed by the GMS GraphQL endpoint. All queries are
 * read-only. Shapes here were verified against the live showcase-ecommerce
 * datapack (see fixtures/DISCOVERY.md).
 *
 * NOT used by the shipped CLI/scripts/dashboard — kept as an alternate,
 * direct-GraphQL implementation for reference. The live product path uses
 * McpDataHubClient (see mcp-client.ts), which talks to DataHub through the
 * real MCP Server (mcp-server-datahub) to satisfy the hackathon's DataHub
 * integration requirement.
 */
import type { DataHubClient, LineageNode, SchemaField, ViewLogic } from "./datahub.ts";
import { isSchemaFieldUrn } from "./datahub.ts";

export interface GmsClientOptions {
  /** GMS URL (NOT the 9002 UI port). Default http://localhost:8080. */
  url?: string;
  /** Personal Access Token. Falls back to DATAHUB_GMS_TOKEN env var. */
  token?: string;
  /** Injectable fetch for testing; defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

const RESOLVE_QUERY = /* GraphQL */ `
  query Resolve($input: SearchInput!) {
    search(input: $input) {
      searchResults { entity { urn type } }
    }
  }
`;

const SCHEMA_QUERY = /* GraphQL */ `
  query Schema($urn: String!) {
    dataset(urn: $urn) {
      schemaMetadata { fields { fieldPath nativeDataType } }
    }
  }
`;

const LINEAGE_QUERY = /* GraphQL */ `
  query Lineage($input: SearchAcrossLineageInput!) {
    searchAcrossLineage(input: $input) {
      total
      searchResults {
        degree
        entity {
          urn
          type
          ... on Dataset {
            platform { name }
            properties { name }
            subTypes { typeNames }
          }
          ... on Dashboard { platform { name } properties { name } }
          ... on Chart { platform { name } properties { name } }
        }
      }
    }
  }
`;

const VIEW_QUERY = /* GraphQL */ `
  query View($urn: String!) {
    dataset(urn: $urn) {
      viewProperties { logic language }
    }
  }
`;

export class GmsGraphQLClient implements DataHubClient {
  private readonly url: string;
  private readonly token: string | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: GmsClientOptions = {}) {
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
    if (!res.ok) {
      throw new Error(`DataHub GraphQL ${res.status}: ${await res.text()}`);
    }
    const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
    if (body.errors?.length) {
      throw new Error(`DataHub GraphQL errors: ${body.errors.map((e) => e.message).join("; ")}`);
    }
    if (!body.data) throw new Error("DataHub GraphQL returned no data.");
    return body.data;
  }

  async resolveDatasetUrn(platform: string, name: string, env: string): Promise<string | null> {
    // The datapack namespaces names (e.g. b2fd91.<name>). We match on the
    // trailing name so callers don't need to know the prefix, and confirm the
    // platform + env from the returned URN.
    type Resp = { search: { searchResults: { entity: { urn: string; type: string } }[] } };
    const data = await this.gql<Resp>(RESOLVE_QUERY, {
      input: { type: "DATASET", query: name, start: 0, count: 50 },
    });
    const wantPlatform = `urn:li:dataPlatform:${platform},`;
    const wantEnv = `,${env})`;
    const candidates = data.search.searchResults
      .map((r) => r.entity.urn)
      .filter((urn) => urn.includes(wantPlatform) && urn.endsWith(wantEnv));

    // Prefer an exact tail match on the dotted name (ignoring the namespace
    // prefix and case, since the datapack mixes ORDER_ENTRY_DB / order_entry_db).
    const lname = name.toLowerCase();
    const exact = candidates.find((urn) => {
      const inner = urn.match(/,([^,]+),[^,]+\)$/)?.[1]?.toLowerCase() ?? "";
      return inner === lname || inner.endsWith(`.${lname}`) || inner.split(".").pop() === lname.split(".").pop();
    });
    return exact ?? candidates[0] ?? null;
  }

  async getSchemaFields(urn: string): Promise<SchemaField[]> {
    type Resp = { dataset: { schemaMetadata: { fields: SchemaField[] } | null } | null };
    const data = await this.gql<Resp>(SCHEMA_QUERY, { urn });
    return data.dataset?.schemaMetadata?.fields ?? [];
  }

  async getDownstream(urn: string, maxHops: number): Promise<LineageNode[]> {
    type Entity = {
      urn: string;
      type: string;
      platform?: { name?: string };
      properties?: { name?: string };
      subTypes?: { typeNames?: string[] };
    };
    type Resp = {
      searchAcrossLineage: { searchResults: { degree: number; entity: Entity }[] };
    };
    // DataHub's searchAcrossLineage walks all reachable hops; we filter by
    // degree so `maxHops` is honoured for both dataset and schemaField URNs.
    const data = await this.gql<Resp>(LINEAGE_QUERY, {
      input: {
        urn,
        direction: "DOWNSTREAM",
        query: "*",
        start: 0,
        count: 200,
      },
    });
    return data.searchAcrossLineage.searchResults
      .filter((r) => r.degree <= maxHops)
      .map((r) => ({
        urn: r.entity.urn,
        type: r.entity.type,
        degree: r.degree,
        platform: r.entity.platform?.name,
        name: r.entity.properties?.name,
        subTypes: r.entity.subTypes?.typeNames,
      }));
  }

  async getViewLogic(urn: string): Promise<ViewLogic | null> {
    if (isSchemaFieldUrn(urn)) return null;
    type Resp = { dataset: { viewProperties: { logic: string; language?: string } | null } | null };
    const data = await this.gql<Resp>(VIEW_QUERY, { urn });
    const vp = data.dataset?.viewProperties;
    return vp?.logic ? { logic: vp.logic, language: vp.language } : null;
  }
}
