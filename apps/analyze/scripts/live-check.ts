/**
 * Live end-to-end smoke check against the real DataHub MCP Server.
 * Usage: DATAHUB_GMS_TOKEN=... bun run apps/analyze/scripts/live-check.ts
 *
 * Parses the C1 flagship rename via the real parser, analyzes it against the
 * live catalog (through mcp-server-datahub, spawned via uvx), and prints the
 * report summary. Read-only.
 */
import { parseChange } from "@blast-radius/parser";
import { analyze, McpDataHubClient } from "../src/index.ts";

const raw =
  "ALTER TABLE order_entry_db.order_entry.orders RENAME COLUMN order_total TO order_amount;";

const spec = await parseChange({ kind: "sql", raw, options: { platform: "snowflake" } });
const client = new McpDataHubClient(); // reads DATAHUB_GMS_URL / DATAHUB_GMS_TOKEN

const report = await analyze(spec, client);
await client.close();

console.log("Resolved URN :", report.changeSpec.dataset.urn);
console.log("Summary      :", JSON.stringify(report.summary));
console.log("");
console.log("Top affected (severity | hops | platform | name):");
for (const a of report.affected.slice(0, 12)) {
  const ev = a.evidence.map((e) => e.kind).join(",") || "-";
  console.log(`  ${a.severity.padEnd(12)} ${String(a.hops).padStart(2)}  ${(a.platform || "?").padEnd(9)} ${a.name}   [${ev}]`);
}
const withFix = report.affected.filter((a) => a.generatedFix);
console.log(`\n${withFix.length} assets have a generated fix. Example:`);
const ex = withFix.find((a) => a.generatedFix?.patch) ?? withFix[0];
if (ex) {
  console.log(`  ${ex.name} → ${ex.generatedFix!.strategy}`);
  if (ex.generatedFix!.patch) console.log(ex.generatedFix!.patch.split("\n").map((l) => "    " + l).join("\n"));
}
