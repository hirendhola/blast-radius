/**
 * Human-readable terminal output for `blast-radius check`, and the exit-code
 * policy that makes this usable as a CI gate / pre-merge hook.
 */
import { type BlastRadiusReport, type Severity, describeOp } from "@blast-radius/change-spec";
import type { FailOn } from "./args.ts";

const ANSI: Record<string, string> = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  green: "\x1b[32m",
  gray: "\x1b[90m",
};

/** Wrap text in an ANSI color, or return it plain when `color` is false. */
function paint(text: string, code: keyof typeof ANSI, color: boolean): string {
  return color ? `${ANSI[code]}${text}${ANSI.reset}` : text;
}

function severityColor(sev: Severity): keyof typeof ANSI {
  return sev === "breaking" ? "red" : sev === "needs-review" ? "yellow" : "green";
}

export interface FormatOptions {
  /** Whether to emit ANSI color codes. Pass `process.stdout.isTTY` in real use. */
  color: boolean;
}

/** Render the full check result as plain text for a terminal / CI log. */
export function formatSummary(report: BlastRadiusReport, opts: FormatOptions): string {
  const { color } = opts;
  const spec = report.changeSpec;
  const lines: string[] = [];

  lines.push(paint(`Blast Radius: ${spec.dataset.platform} · ${spec.dataset.name}`, "bold", color));
  for (const op of spec.operations) lines.push(`  - ${describeOp(op)}`);
  lines.push("");

  const s = report.summary;
  lines.push(
    `  ${paint(`${s.breaking} breaking`, "red", color)}` +
      `  ${paint(`${s.needsReview} needs-review`, "yellow", color)}` +
      `  ${paint(`${s.safe} safe`, "green", color)}` +
      `  ${paint(`${s.totalDownstream} downstream total`, "gray", color)}`,
  );
  lines.push("");

  const actionable = report.affected.filter((a) => a.severity !== "safe");
  if (actionable.length === 0) {
    lines.push(paint("  No breaking or needs-review consumers found.", "green", color));
  } else {
    for (const a of actionable) {
      const tag = paint(`[${a.severity}]`, severityColor(a.severity), color);
      lines.push(`  ${tag} ${a.name} (${a.platform}, ${a.hops} hop${a.hops === 1 ? "" : "s"})`);
      for (const e of a.evidence) lines.push(paint(`      ${e.kind}: ${e.detail}`, "gray", color));
      if (a.generatedFix) {
        lines.push(paint(`      fix (${a.generatedFix.strategy}, not applied): ${a.generatedFix.description}`, "gray", color));
      }
    }
  }
  return lines.join("\n");
}

const RANK: Record<Severity, number> = { breaking: 0, "needs-review": 1, safe: 2 };
const THRESHOLD_RANK: Record<Exclude<FailOn, "never">, number> = {
  breaking: RANK.breaking,
  "needs-review": RANK["needs-review"],
  safe: RANK.safe,
};

/**
 * Decide the process exit code from the report and the --fail-on policy.
 * 0 = clean (or below threshold), 1 = at/above threshold found.
 */
export function decideExitCode(summary: BlastRadiusReport["summary"], failOn: FailOn): 0 | 1 {
  if (failOn === "never") return 0;
  const threshold = THRESHOLD_RANK[failOn];
  const counts: Record<Severity, number> = { breaking: summary.breaking, "needs-review": summary.needsReview, safe: summary.safe };
  const worstPresentRank = (Object.keys(counts) as Severity[])
    .filter((sev) => counts[sev] > 0)
    .map((sev) => RANK[sev]);
  if (worstPresentRank.length === 0) return 0;
  return Math.min(...worstPresentRank) <= threshold ? 1 : 0;
}
