#!/usr/bin/env bun
/**
 * One-time schema setup: create the `review:pending` / `blast-radius` tag
 * definitions and the `blastRadius.severity` structured property definition,
 * using the REAL `datahub` CLI — not a hand-rolled GraphQL mutation.
 *
 * Why this exists at all: mcp-server-datahub's `add_tags` and
 * `add_structured_properties` tools apply values to assets, but neither the
 * tag nor the structured property can be *defined* through any MCP tool
 * (verified live — there is no create_tag / create_structured_property tool).
 * Defining a tag/property is a schema-level action, analogous to `CREATE
 * TABLE` — a one-time admin step, not part of the recurring per-report agent
 * flow. Real DataHub operators manage this via the `datahub` CLI + YAML, so
 * that's what this script does too, rather than embedding GraphQL mutation
 * code in the product. Every actual per-report operation (apps/catalog's
 * McpCatalogWriter) goes through the MCP Server.
 *
 * Idempotent — safe to re-run. Requires `datahub init` to have configured
 * ~/.datahubenv (or DATAHUB_GMS_URL / DATAHUB_GMS_TOKEN env vars — the CLI
 * reads DATAHUB_GMS_URL/DATAHUB_GMS_TOKEN itself if set).
 *
 * Usage: bun run apps/catalog/scripts/bootstrap-metadata.ts
 */
import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

function runDatahub(args: string[]): void {
  const res = spawnSync("datahub", args, { encoding: "utf8" });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`datahub ${args.join(" ")} failed (exit ${res.status}):\n${res.stderr || res.stdout}`);
  }
  console.log(res.stdout.trim());
}

// --- Tags -------------------------------------------------------------
const TAGS = [
  { id: "review:pending", name: "review:pending", description: "Blast Radius review pending" },
  { id: "blast-radius", name: "blast-radius", description: "Touched by a Blast Radius impact analysis" },
];

for (const tag of TAGS) {
  console.log(`Creating tag urn:li:tag:${tag.id} ...`);
  // --aspect-data takes a file path (.json/.yml/.toml), not inline JSON text.
  const aspectPath = join(tmpdir(), `blast-radius-tag-${tag.id.replace(/[^a-z0-9]+/gi, "-")}-${Date.now()}.json`);
  writeFileSync(aspectPath, JSON.stringify({ name: tag.name, description: tag.description }));
  try {
    runDatahub(["put", "aspect", "--urn", `urn:li:tag:${tag.id}`, "--aspect", "tagProperties", "--aspect-data", aspectPath]);
  } finally {
    unlinkSync(aspectPath);
  }
}

// --- Structured property ------------------------------------------------
const propertyYaml = `- id: blastRadius.severity
  qualified_name: blastRadius.severity
  type: string
  display_name: Blast Radius Severity
  description: Severity of a proposed upstream schema change's impact on this asset.
  entity_types:
    - dataset
    - dashboard
    - chart
  cardinality: SINGLE
  allowed_values:
    - value: breaking
      description: Real evidence shows this asset will break.
    - value: needs-review
      description: Downstream but no hard proof of a break.
    - value: safe
      description: Reachable but demonstrably unaffected.
`;

const yamlPath = join(tmpdir(), `blast-radius-properties-${Date.now()}.yaml`);
writeFileSync(yamlPath, propertyYaml);
try {
  console.log("Creating structured property blastRadius.severity ...");
  runDatahub(["properties", "upsert", "-f", yamlPath]);
} finally {
  unlinkSync(yamlPath);
}

console.log("\nBootstrap complete.");
