/**
 * Live end-to-end: parse -> analyze (live) -> publish (live) the C1 rename,
 * then read back the tags + severity to confirm the write landed.
 * Usage: DATAHUB_GMS_TOKEN=... bun run apps/catalog/scripts/live-publish.ts
 *
 * Writes METADATA only (Document, review:pending tag, severity property).
 * Reversible via DataHub's delete mutations / UI.
 */
import { parseChange } from "@blast-radius/parser";
import { analyze, GmsGraphQLClient } from "@blast-radius/analyze";
import { GmsGraphQLWriter, publishReport } from "../src/index.ts";

const raw = "ALTER TABLE order_entry_db.order_entry.orders RENAME COLUMN order_total TO order_amount;";

const spec = await parseChange({ kind: "sql", raw, options: { platform: "snowflake" } });
const report = await analyze(spec, new GmsGraphQLClient());
console.log("Analyzed:", JSON.stringify(report.summary));

const writer = new GmsGraphQLWriter();
const res = await publishReport(report, writer);
console.log("Published Document:", res.documentUrn);
console.log(`Tagged ${res.taggedAssets} assets, set ${res.severitiesSet} severities.`);
if (res.warnings.length) console.log("Warnings:", res.warnings.length, "→", res.warnings.slice(0, 3));

// Read back one breaking asset to confirm the tag + severity persisted.
const sample = report.affected.find((a) => a.severity === "breaking")!;
const token = process.env.DATAHUB_GMS_TOKEN;
const url = process.env.DATAHUB_GMS_URL ?? "http://localhost:8080";
const q = `query { dataset(urn: "${sample.urn.replace(/"/g, '\\"')}") {
  tags { tags { tag { urn } } }
  structuredProperties { properties { structuredProperty { urn } values { ... on StringValue { stringValue } } } }
} }`;
const back = (await fetch(`${url}/api/graphql`, {
  method: "POST",
  headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify({ query: q }),
}).then((r) => r.json())) as { data?: { dataset?: unknown } };

console.log(`\nRead-back for ${sample.name} (${sample.urn}):`);
console.log(JSON.stringify(back.data?.dataset, null, 2));
