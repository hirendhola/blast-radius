/**
 * Regenerate examples/ from live DataHub analysis. Each candidate produces:
 *   input.sql      — the real proposed change (as authored)
 *   report.json    — the full BlastRadiusReport
 *   report.md      — the DataHub Document rendering (human-readable)
 *   pr-comment.md  — the GitHub PR comment rendering
 *   README.md      — a short human summary for skimming
 *
 * Usage: DATAHUB_GMS_TOKEN=... bun run apps/cli/scripts/generate-examples.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseChange } from "@blast-radius/parser";
import { analyze, McpDataHubClient } from "@blast-radius/analyze";
import { renderReportMarkdown } from "@blast-radius/catalog";
import { renderPrComment } from "@blast-radius/pr-bot";
import type { BlastRadiusReport } from "@blast-radius/change-spec";

const repoRoot = join(import.meta.dir, "..", "..", "..");
const fixturesDir = join(repoRoot, "apps", "parser", "test", "fixtures");
const examplesDir = join(repoRoot, "examples");

interface Candidate {
  slug: string;
  title: string;
  blurb: string;
  fixtureFile: string;
  platform: string;
}

const CANDIDATES: Candidate[] = [
  {
    slug: "c1-rename-order-total",
    title: "Candidate 1 — RENAME orders.order_total → order_amount",
    blurb:
      "The flagship example: a column rename on the core Snowflake `orders` table. " +
      "Column-level lineage and real stored SQL on two Tableau dashboards make this a " +
      "hard, evidence-backed breaking change — and the governed \"Order Total\" / " +
      "\"Revenue by Customer Class\" glossary metrics also reference `order_total` directly.",
    fixtureFile: "c1_orders_rename.sql",
    platform: "snowflake",
  },
  {
    slug: "c2-type-change-order-date",
    title: "Candidate 2 — TYPE CHANGE orders.order_date VARCHAR → DATE",
    blurb:
      "This dataset genuinely stores every date as a VARCHAR. Changing it to a real DATE " +
      "type is a realistic cleanup that still breaks a downstream dashboard which sorts " +
      "and groups on the string representation.",
    fixtureFile: "c2_orders_order_date.sql",
    platform: "snowflake",
  },
  {
    slug: "c3-drop-unit-price",
    title: "Candidate 3 — DROP order_items.unit_price",
    blurb:
      "One dropped column on a second source table silently nulls four derived columns " +
      "in the denormalized `order_details` fact table and breaks three downstream " +
      "dashboards — the exact \"revenue number is null and nobody knows why\" story.",
    fixtureFile: "c3_order_items_drop_unit_price.sql",
    platform: "snowflake",
  },
];

function assetHighlights(report: BlastRadiusReport): string {
  const breaking = report.affected.filter((a) => a.severity === "breaking");
  const lines = breaking.slice(0, 5).map((a) => {
    const ev = a.evidence.map((e) => e.kind).join(", ");
    return `- **${a.name}** (\`${a.platform}\`, ${a.hops} hop${a.hops === 1 ? "" : "s"}) — ${ev}`;
  });
  const more = breaking.length - lines.length;
  if (more > 0) lines.push(`- _...and ${more} more breaking asset${more === 1 ? "" : "s"}._`);
  return lines.join("\n");
}

function exampleReadme(c: Candidate, report: BlastRadiusReport, inputSql: string): string {
  const s = report.summary;
  return `# ${c.title}

${c.blurb}

## Input

\`\`\`sql
${inputSql.trim()}
\`\`\`

## Result

| 🔴 Breaking | 🟡 Needs review | 🟢 Safe | Downstream |
|---|---|---|---|
| ${s.breaking} | ${s.needsReview} | ${s.safe} | ${s.totalDownstream} |

**Sample breaking assets (real, evidence-backed):**

${assetHighlights(report)}

## Files in this directory

- \`input.sql\` — the proposed change, as parsed
- \`report.json\` — the full \`BlastRadiusReport\` (what's written into DataHub)
- \`report.md\` — the DataHub Document rendering a reviewer sees
- \`pr-comment.md\` — the GitHub PR comment rendering
`;
}

async function main() {
  mkdirSync(examplesDir, { recursive: true });
  const indexEntries: string[] = [];
  // One MCP connection shared across all three candidates.
  const client = new McpDataHubClient();

  for (const c of CANDIDATES) {
    console.log(`Generating ${c.slug}...`);
    const raw = readFileSync(join(fixturesDir, c.fixtureFile), "utf8");
    const spec = await parseChange({ kind: "sql", raw, options: { platform: c.platform } });
    const report = await analyze(spec, client);

    const dir = join(examplesDir, c.slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "input.sql"), raw);
    writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2));
    writeFileSync(join(dir, "report.md"), renderReportMarkdown(report));
    writeFileSync(
      join(dir, "pr-comment.md"),
      renderPrComment(report, { maxDetailed: 10 }),
    );
    writeFileSync(join(dir, "README.md"), exampleReadme(c, report, raw));

    console.log(`  -> ${report.summary.breaking} breaking, ${report.summary.needsReview} needs-review, ${report.summary.totalDownstream} downstream`);
    indexEntries.push(
      `- [\`${c.slug}\`](./${c.slug}/) — ${c.title.replace(/^Candidate \d+ — /, "")} ` +
        `(${report.summary.breaking} breaking / ${report.summary.needsReview} needs-review / ${report.summary.totalDownstream} downstream)`,
    );
  }

  writeFileSync(
    join(examplesDir, "README.md"),
    `# Examples\n\nThree complete, real report runs against the \`showcase-ecommerce\` DataHub datapack — not fabricated. Each was generated by \`apps/cli/scripts/generate-examples.ts\`, which runs the actual pipeline (parse -> analyze against live DataHub lineage) for a real proposed change.\n\n${indexEntries.join("\n")}\n\nRegenerate with:\n\n\`\`\`bash\nDATAHUB_GMS_TOKEN=<PAT> bun run apps/cli/scripts/generate-examples.ts\n\`\`\`\n`,
  );

  await client.close();
  console.log("\nDone. See examples/README.md");
}

main();
