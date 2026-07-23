/**
 * Render a BlastRadiusReport as a GitHub PR comment. Deliberately more
 * compact than the DataHub Document (apps/catalog/render.ts): reviewers scan
 * a PR comment, they don't read a full report inline. Breaking/needs-review
 * assets get collapsible <details> sections; "safe" assets are summarized,
 * not listed, to keep the comment scannable.
 *
 * A hidden HTML comment marker lets the bot find its own prior comment on a
 * PR and update it in place instead of piling up duplicates on every push.
 */
import { type BlastRadiusReport, type AffectedAsset, describeOp } from "@blast-radius/change-spec";
import { renderHeadline } from "@blast-radius/catalog";

export const COMMENT_MARKER = "<!-- blast-radius:pr-comment -->";

const SEV_EMOJI: Record<AffectedAsset["severity"], string> = {
  breaking: "🔴",
  "needs-review": "🟡",
  safe: "🟢",
};

export interface RenderCommentOptions {
  /** Max breaking + needs-review assets to detail before collapsing the rest. Default 15. */
  maxDetailed?: number;
}

function assetDetails(a: AffectedAsset): string {
  const lines: string[] = [
    `<details>`,
    `<summary>${SEV_EMOJI[a.severity]} <strong>${a.name}</strong> — ${a.platform} · ${a.hops} hop${a.hops === 1 ? "" : "s"}</summary>`,
    "",
  ];
  if (a.evidence.length) {
    lines.push("**Evidence**");
    for (const e of a.evidence) {
      lines.push(`- _${e.kind}_: ${e.detail}`);
    }
    const sql = a.evidence.find((e) => e.sql)?.sql;
    if (sql) lines.push("", "```sql", sql, "```");
  } else {
    lines.push("_No evidence — reachable but not proven to consume the changed field._");
  }
  if (a.generatedFix) {
    lines.push("", `**Generated fix** (\`${a.generatedFix.strategy}\`, not applied)`, a.generatedFix.description);
    if (a.generatedFix.patch) lines.push("", "```sql", a.generatedFix.patch, "```");
  }
  lines.push("", "</details>");
  return lines.join("\n");
}

/** Render a BlastRadiusReport as a Markdown/HTML body for a GitHub PR comment. */
export function renderPrComment(report: BlastRadiusReport, opts: RenderCommentOptions = {}): string {
  const maxDetailed = opts.maxDetailed ?? 15;
  const { changeSpec: spec, summary } = report;
  const out: string[] = [COMMENT_MARKER, "", `## 💥 ${renderHeadline(report)}`, ""];

  out.push(
    `**Change:** \`${spec.dataset.platform}\` · \`${spec.dataset.name}\``,
    spec.operations.map((o) => `- ${describeOp(o)}`).join("\n"),
    "",
    `| 🔴 Breaking | 🟡 Needs review | 🟢 Safe | Downstream |`,
    `|---|---|---|---|`,
    `| ${summary.breaking} | ${summary.needsReview} | ${summary.safe} | ${summary.totalDownstream} |`,
    "",
  );

  const actionable = report.affected.filter((a) => a.severity !== "safe");
  if (actionable.length === 0) {
    out.push("No breaking or needs-review consumers found. ✅");
  } else {
    const shown = actionable.slice(0, maxDetailed);
    out.push(...shown.map(assetDetails));
    const remaining = actionable.length - shown.length;
    if (remaining > 0) {
      out.push("", `_...and ${remaining} more affected asset${remaining === 1 ? "" : "s"} — see the full report in DataHub._`);
    }
  }

  out.push(
    "",
    "---",
    `_Fixes above are **generated, not applied** — a human approves before anything is marked resolved. ` +
      `Read-only analysis over DataHub's real lineage graph, via [Blast Radius](https://github.com/)._`,
  );
  return out.join("\n");
}
