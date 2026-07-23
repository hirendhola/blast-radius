/**
 * GMS GraphQL implementation of CatalogWriter. Mutation shapes verified
 * against the live showcase-ecommerce instance (DataHub v1.5.0.6). Requires a
 * PAT with write scope; the MCP server's TOOLS_IS_MUTATION_ENABLED is the
 * equivalent gate for the skill path.
 *
 * NOT used by the shipped CLI/scripts — kept as an alternate, direct-GraphQL
 * implementation for reference. The live product path uses McpCatalogWriter
 * (see mcp-writer.ts), which writes through the real MCP Server to satisfy
 * the hackathon's DataHub integration requirement.
 */
import type { CatalogWriter, DocumentInput, StructuredPropertyDef } from "./writer.ts";

export interface GmsWriterOptions {
  url?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}

const CREATE_TAG = /* GraphQL */ `
  mutation CreateTag($input: CreateTagInput!) { createTag(input: $input) }
`;
const ADD_TAGS = /* GraphQL */ `
  mutation AddTags($input: AddTagsInput!) { addTags(input: $input) }
`;
const CREATE_SP = /* GraphQL */ `
  mutation CreateSP($input: CreateStructuredPropertyInput!) {
    createStructuredProperty(input: $input) { urn }
  }
`;
const UPSERT_SP = /* GraphQL */ `
  mutation UpsertSP($input: UpsertStructuredPropertiesInput!) {
    upsertStructuredProperties(input: $input) { properties { structuredProperty { urn } } }
  }
`;
const CREATE_DOC = /* GraphQL */ `
  mutation CreateDoc($input: CreateDocumentInput!) { createDocument(input: $input) }
`;

/** A tag URN from a tag id (DataHub slugifies the id into the URN). */
export function tagUrn(id: string): string {
  return `urn:li:tag:${id}`;
}

export class GmsGraphQLWriter implements CatalogWriter {
  private readonly url: string;
  private readonly token: string | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: GmsWriterOptions = {}) {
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
    if (!res.ok) throw new Error(`DataHub mutation ${res.status}: ${await res.text()}`);
    const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
    if (body.errors?.length) {
      throw new Error(`DataHub mutation errors: ${body.errors.map((e) => e.message).join("; ")}`);
    }
    if (body.data === undefined) throw new Error("DataHub mutation returned no data.");
    return body.data;
  }

  /**
   * Run a mutation, treating "already exists" as success so publishing is
   * idempotent (re-running a report doesn't error on the tag/property defs).
   */
  private async gqlIdempotent<T>(query: string, variables: Record<string, unknown>): Promise<T | null> {
    try {
      return await this.gql<T>(query, variables);
    } catch (e) {
      const msg = String(e);
      if (/already exists|conflict|duplicate/i.test(msg)) return null;
      throw e;
    }
  }

  async ensureTag(id: string, description?: string): Promise<string> {
    await this.gqlIdempotent(CREATE_TAG, {
      input: { id, name: id, description: description ?? `blast-radius ${id}` },
    });
    return tagUrn(id);
  }

  async addTags(tagUrns: string[], resourceUrn: string, column?: string): Promise<void> {
    const input: Record<string, unknown> = { tagUrns, resourceUrn };
    if (column) {
      input.subResourceType = "DATASET_FIELD";
      input.subResource = column;
    }
    await this.gql(ADD_TAGS, { input });
  }

  async ensureStructuredProperty(def: StructuredPropertyDef): Promise<string> {
    const urn = `urn:li:structuredProperty:${def.qualifiedName}`;
    await this.gqlIdempotent(CREATE_SP, {
      input: {
        id: def.qualifiedName,
        qualifiedName: def.qualifiedName,
        displayName: def.displayName,
        description: def.description,
        valueType: def.valueType,
        cardinality: def.cardinality,
        entityTypes: def.entityTypes,
        ...(def.allowedValues
          ? { allowedValues: def.allowedValues.map((a) => ({ stringValue: a.value, description: a.description })) }
          : {}),
      },
    });
    return urn;
  }

  async setStructuredProperty(assetUrn: string, propertyUrn: string, value: string): Promise<void> {
    await this.gql(UPSERT_SP, {
      input: {
        assetUrn,
        structuredPropertyInputParams: [
          { structuredPropertyUrn: propertyUrn, values: [{ stringValue: value }] },
        ],
      },
    });
  }

  async saveDocument(input: DocumentInput): Promise<string> {
    type Resp = { createDocument: string };
    const data = await this.gql<Resp>(CREATE_DOC, {
      input: {
        id: input.id,
        subType: "blast-radius-report",
        title: input.title,
        state: "PUBLISHED",
        contents: { text: input.text },
        relatedAssets: input.relatedAssets,
      },
    });
    return data.createDocument;
  }
}
