#!/usr/bin/env bun
/**
 * `blast-radius check <diff-file>` — the whole pipeline behind one command,
 * so a team can run this as a CI step or pre-merge hook, not just open a
 * dashboard by hand. Read-only against DataHub unless --publish is passed
 * (writes metadata only); --pr additionally posts a real GitHub PR comment.
 */
import { readFileSync } from "node:fs";
import type { ChangeSpec } from "@blast-radius/change-spec";
import { parseChange, detectKind } from "@blast-radius/parser";
import { analyze, McpDataHubClient } from "@blast-radius/analyze";
import { McpCatalogWriter, publishReport } from "@blast-radius/catalog";
import { GitHubRestClient, postReportComment } from "@blast-radius/pr-bot";
import { parseCliArgs, HELP_TEXT, type CliOptions } from "./args.ts";
import { formatSummary, decideExitCode } from "./format.ts";

async function parseByKind(kind: ChangeSpec["input"]["kind"], raw: string, opts: CliOptions): Promise<ChangeSpec> {
  switch (kind) {
    case "sql":
      return parseChange({ kind: "sql", raw, options: { platform: opts.platform, env: opts.env } });
    case "dbt":
      return parseChange({ kind: "dbt", raw, options: { env: opts.env } });
    case "english":
      return parseChange({
        kind: "english",
        raw,
        options: { platform: opts.platform, env: opts.env, provider: opts.provider },
      });
  }
}

async function main(): Promise<void> {
  let opts: CliOptions;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    console.error("");
    console.error(HELP_TEXT);
    process.exit(2);
  }

  if (opts.help) {
    console.log(HELP_TEXT);
    return;
  }

  let raw: string;
  try {
    raw = readFileSync(opts.file, "utf8");
  } catch {
    console.error(`Could not read file: ${opts.file}`);
    process.exit(2);
  }

  const kind = opts.kind ?? detectKind(raw);
  let spec: ChangeSpec;
  try {
    spec = await parseByKind(kind, raw, opts);
  } catch (e) {
    console.error(`Failed to parse ${kind} input: ${e instanceof Error ? e.message : e}`);
    process.exit(2);
    return;
  }

  const analyzeClient = new McpDataHubClient();
  let report;
  try {
    report = await analyze(spec, analyzeClient);
  } catch (e) {
    await analyzeClient.close();
    console.error(`Analysis failed: ${e instanceof Error ? e.message : e}`);
    process.exit(2);
    return;
  }
  await analyzeClient.close();

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatSummary(report, { color: Boolean(process.stdout.isTTY) }));
    if (spec.warnings.length) {
      console.log("");
      console.log("Parser notes:");
      for (const w of spec.warnings) console.log(`  - ${w}`);
    }
  }

  if (opts.publish) {
    const writer = new McpCatalogWriter();
    try {
      const res = await publishReport(report, writer);
      if (!opts.json) {
        console.log(`\nPublished to DataHub: ${res.documentUrn} (${res.taggedAssets} assets tagged)`);
      }
    } finally {
      await writer.close();
    }
  }

  if (opts.pr) {
    const res = await postReportComment(report, new GitHubRestClient(), opts.pr);
    if (!opts.json) console.log(`\nPosted PR comment (${res.action}): ${res.url}`);
  }

  process.exit(decideExitCode(report.summary, opts.failOn));
}

if (import.meta.main) {
  main();
}
