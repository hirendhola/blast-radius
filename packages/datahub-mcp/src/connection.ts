/**
 * The real DataHub MCP Server connection. This is the mechanism Blast Radius
 * uses to talk to DataHub at runtime — spawning `mcp-server-datahub` (the
 * official Acryl Data MCP server, https://github.com/acryldata/mcp-server-datahub)
 * as a subprocess via `uvx` and speaking MCP over stdio, using the official
 * `@modelcontextprotocol/sdk` client.
 *
 * Every tool name/schema this package relies on was verified against a live
 * server before being coded against — see the per-tool wrappers in tools.ts.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export interface DataHubMcpOptions {
  /** DataHub GMS URL (NOT the 9002 UI port). Default from DATAHUB_GMS_URL or localhost:8080. */
  gmsUrl?: string;
  /** Personal Access Token. Default from DATAHUB_GMS_TOKEN. */
  gmsToken?: string;
  /**
   * Enable the server's mutation tools (add_tags, add_structured_properties,
   * save_document, ...). Required for apps/catalog; apps/analyze/apps/dashboard
   * are read-only and don't need it. Default false.
   */
  mutationEnabled?: boolean;
}

/** Drop undefined values so process.env can be spread into a Record<string,string>. */
function cleanEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * One live connection to `mcp-server-datahub`. Spawns lazily on first
 * `callTool`, reused for the connection's lifetime. Callers MUST `close()`
 * when done, or the subprocess lingers.
 */
export class DataHubMcpConnection {
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;

  constructor(private readonly opts: DataHubMcpOptions = {}) {}

  private connect(): Promise<Client> {
    if (this.client) return Promise.resolve(this.client);
    if (this.connecting) return this.connecting;

    this.connecting = (async () => {
      const transport = new StdioClientTransport({
        command: "uvx",
        args: ["--from", "mcp-server-datahub", "mcp-server-datahub"],
        env: {
          ...cleanEnv(process.env),
          DATAHUB_GMS_URL: this.opts.gmsUrl ?? process.env.DATAHUB_GMS_URL ?? "http://localhost:8080",
          DATAHUB_GMS_TOKEN: this.opts.gmsToken ?? process.env.DATAHUB_GMS_TOKEN ?? "",
          TOOLS_IS_MUTATION_ENABLED:
            this.opts.mutationEnabled === true
              ? "true"
              : (process.env.TOOLS_IS_MUTATION_ENABLED ?? "false"),
        },
        stderr: "ignore",
      });
      const client = new Client({ name: "blast-radius", version: "0.1.0" });
      await client.connect(transport);
      this.client = client;
      return client;
    })();
    return this.connecting;
  }

  /** Call an MCP tool and parse its JSON text response into T. */
  async callTool<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const client = await this.connect();
    const res = await client.callTool({ name, arguments: args });
    if (res.isError) {
      throw new Error(`DataHub MCP tool "${name}" failed: ${JSON.stringify(res.content)}`);
    }
    const block = Array.isArray(res.content) ? res.content[0] : undefined;
    const text = block && (block as { type: string; text?: string }).type === "text"
      ? (block as { text: string }).text
      : undefined;
    if (text === undefined) {
      throw new Error(`DataHub MCP tool "${name}" returned no text content.`);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`DataHub MCP tool "${name}" returned non-JSON text: ${text.slice(0, 200)}`);
    }
  }

  /** Close the subprocess connection. Safe to call even if never connected. */
  async close(): Promise<void> {
    if (this.client) {
      await this.client.close();
      this.client = null;
    }
    this.connecting = null;
  }
}
