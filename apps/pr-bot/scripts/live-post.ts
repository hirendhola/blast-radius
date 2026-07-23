/**
 * Live end-to-end: parse -> analyze (live DataHub) -> post a real comment on
 * a real GitHub PR. NOT run automatically — posting to a PR is visible to
 * others and requires the repo owner's explicit go-ahead first.
 *
 * Usage:
 *   DATAHUB_GMS_TOKEN=... GITHUB_TOKEN=... \
 *   GITHUB_OWNER=<owner> GITHUB_REPO=<repo> GITHUB_PR_NUMBER=<n> \
 *   bun run apps/pr-bot/scripts/live-post.ts
 */
import { parseChange } from "@blast-radius/parser";
import { analyze, McpDataHubClient } from "@blast-radius/analyze";
import { GitHubRestClient, postReportComment } from "../src/index.ts";

const owner = process.env.GITHUB_OWNER;
const repo = process.env.GITHUB_REPO;
const prNumber = Number(process.env.GITHUB_PR_NUMBER);
if (!owner || !repo || !Number.isFinite(prNumber)) {
  console.error("Set GITHUB_OWNER, GITHUB_REPO, and GITHUB_PR_NUMBER before running this script.");
  process.exit(1);
}

const raw = "ALTER TABLE order_entry_db.order_entry.orders RENAME COLUMN order_total TO order_amount;";
const spec = await parseChange({ kind: "sql", raw, options: { platform: "snowflake" } });
const client = new McpDataHubClient();
const report = await analyze(spec, client);
console.log("Analyzed:", JSON.stringify(report.summary));
await client.close();

const res = await postReportComment(report, new GitHubRestClient(), { owner, repo, prNumber });
console.log(`Comment ${res.action}: ${res.url}#issuecomment-${res.commentId}`);
