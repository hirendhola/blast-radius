/**
 * Live end-to-end: parse -> analyze (live) -> publish (live) the C1 rename,
 * then read back the tags + severity to confirm the write landed. Everything
 * here goes through the real DataHub MCP Server (mcp-server-datahub).
 * Usage: DATAHUB_GMS_TOKEN=... bun run apps/catalog/scripts/live-publish.ts
 *
 * Writes METADATA only (Document, review:pending tag, severity property).
 * Reversible via DataHub's delete mutations / UI. Requires the one-time
 * bootstrap (bun run apps/catalog/scripts/bootstrap-metadata.ts) to have run
 * first, so the tag/property definitions add_tags/add_structured_properties
 * apply values to actually exist.
 */
import { parseChange } from "@blast-radius/parser";
import { analyze, McpDataHubClient } from "@blast-radius/analyze";
import { DataHubMcpConnection, getEntities } from "@blast-radius/datahub-mcp";
import { McpCatalogWriter, publishReport } from "../src/index.ts";

// One shared connection for the whole run (analyze reads, catalog writes,
// and the final readback all reuse it — no need to spawn multiple subprocesses).
const conn = new DataHubMcpConnection({ mutationEnabled: true });

const raw = "ALTER TABLE order_entry_db.order_entry.orders RENAME COLUMN order_total TO order_amount;";

const spec = await parseChange({ kind: "sql", raw, options: { platform: "snowflake" } });
const report = await analyze(spec, new McpDataHubClient(conn));
console.log("Analyzed:", JSON.stringify(report.summary));

const res = await publishReport(report, new McpCatalogWriter(conn));
console.log("Published Document:", res.documentUrn);
console.log(`Tagged ${res.taggedAssets} assets, set ${res.severitiesSet} severities.`);
if (res.warnings.length) console.log("Warnings:", res.warnings.length, "→", res.warnings.slice(0, 3));

// Read back one breaking asset to confirm the tag + severity persisted.
const sample = report.affected.find((a) => a.severity === "breaking")!;
const [entity] = await getEntities(conn, [sample.urn]);

console.log(`\nRead-back for ${sample.name} (${sample.urn}):`);
console.log(JSON.stringify(entity, null, 2)?.slice(0, 2000));

await conn.close();
