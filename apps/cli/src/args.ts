/**
 * CLI argument parsing for `blast-radius check <file> [flags]`. Uses Node's
 * built-in parseArgs (available in Bun) rather than a new dependency.
 */
import { parseArgs } from "node:util";
import type { InputKind, Severity } from "@blast-radius/change-spec";

export type FailOn = Severity | "never";

export interface CliOptions {
  file: string;
  kind?: InputKind;
  platform?: string;
  env?: string;
  json: boolean;
  publish: boolean;
  pr?: { owner: string; repo: string; prNumber: number };
  failOn: FailOn;
  /** LLM provider for the english input path. Default: auto (Gemini if GEMINI_API_KEY is set, else Anthropic). */
  provider?: "anthropic" | "gemini";
  help: boolean;
}

const VALID_KINDS = new Set(["sql", "dbt", "english"]);
const VALID_FAIL_ON = new Set(["breaking", "needs-review", "safe", "never"]);
const VALID_PROVIDERS = new Set(["anthropic", "gemini"]);

/** Parse "owner/repo#123" into its parts, or throw with a clear message. */
export function parsePrRef(ref: string): { owner: string; repo: string; prNumber: number } {
  const m = ref.match(/^([^/\s]+)\/([^#\s]+)#(\d+)$/);
  if (!m) throw new Error(`--pr must look like "owner/repo#123", got "${ref}"`);
  return { owner: m[1]!, repo: m[2]!, prNumber: Number(m[3]) };
}

export const HELP_TEXT = `blast-radius check <diff-file> [options]

Analyze a proposed schema change's blast radius against DataHub's real
lineage graph, and optionally publish the report and/or post it as a PR
comment.

Options:
  --kind <sql|dbt|english>   Input kind. Auto-detected from the file if omitted.
  --platform <name>          DataHub platform for the changed dataset (sql/english
                              inputs only). Default "snowflake".
  --env <name>                DataHub env/fabric. Default "PROD".
  --provider <anthropic|gemini>
                              LLM provider for english input. Default: gemini if
                              GEMINI_API_KEY is set, else anthropic.
  --json                      Print the full report as JSON instead of a summary.
  --publish                   Write the report into DataHub (Document + tags + severity).
  --pr <owner/repo#123>        Post the report as a comment on this GitHub PR.
  --fail-on <breaking|needs-review|safe|never>
                              Exit non-zero when this severity (or worse) is
                              present. Default "breaking".
  --help                      Show this help.
`;

export function parseCliArgs(argv: string[]): CliOptions {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      kind: { type: "string" },
      platform: { type: "string" },
      env: { type: "string" },
      json: { type: "boolean", default: false },
      publish: { type: "boolean", default: false },
      pr: { type: "string" },
      "fail-on": { type: "string", default: "breaking" },
      provider: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help) {
    return { file: "", json: false, publish: false, failOn: "breaking", help: true };
  }

  // "check" is the only subcommand today — accept it optionally so both
  // `blast-radius check <file>` (the documented form) and a bare
  // `blast-radius <file>` work.
  const positionalArgs = positionals[0] === "check" ? positionals.slice(1) : positionals;
  const file = positionalArgs[0];
  if (!file) throw new Error("Missing required <diff-file> argument. Run with --help for usage.");

  if (values.kind && !VALID_KINDS.has(values.kind)) {
    throw new Error(`--kind must be one of sql, dbt, english (got "${values.kind}")`);
  }
  const failOn = values["fail-on"]!;
  if (!VALID_FAIL_ON.has(failOn)) {
    throw new Error(`--fail-on must be one of breaking, needs-review, safe, never (got "${failOn}")`);
  }
  if (values.provider && !VALID_PROVIDERS.has(values.provider)) {
    throw new Error(`--provider must be one of anthropic, gemini (got "${values.provider}")`);
  }

  return {
    file,
    kind: values.kind as InputKind | undefined,
    platform: values.platform,
    env: values.env,
    json: values.json!,
    publish: values.publish!,
    pr: values.pr ? parsePrRef(values.pr) : undefined,
    failOn: failOn as FailOn,
    provider: values.provider as "anthropic" | "gemini" | undefined,
    help: false,
  };
}
