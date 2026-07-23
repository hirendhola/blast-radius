/**
 * @blast-radius/parser — turn a proposed change (SQL DDL diff, dbt model diff,
 * or plain English) into a ChangeSpec. All three input paths are first-class
 * and produce the identical shape from @blast-radius/change-spec.
 */
import type { ChangeSpec, InputKind } from "@blast-radius/change-spec";
import { parseSql, type SqlParseOptions } from "./sql.ts";
import { parseDbtDiff, type DbtParseOptions } from "./dbt.ts";
import { parseEnglish, type EnglishParseOptions } from "./english.ts";

export { parseSql, type SqlParseOptions } from "./sql.ts";
export { parseDbtDiff, type DbtParseOptions } from "./dbt.ts";
export {
  parseEnglish,
  anthropicLlm,
  geminiLlm,
  selectProvider,
  normalizeOp,
  type EnglishParseOptions,
  type EnglishLlm,
  type EnglishProvider,
  type ParsedEnglish,
  type RawOp,
} from "./english.ts";

/** A tagged parse request routed to the matching input path. */
export type ParseInput =
  | { kind: "sql"; raw: string; options?: SqlParseOptions }
  | { kind: "dbt"; raw: string; options?: DbtParseOptions }
  | { kind: "english"; raw: string; options?: EnglishParseOptions };

/** Route a tagged input to the right parser. Always async (English is). */
export async function parseChange(input: ParseInput): Promise<ChangeSpec> {
  switch (input.kind) {
    case "sql":
      return parseSql(input.raw, input.options);
    case "dbt":
      return parseDbtDiff(input.raw, input.options);
    case "english":
      return parseEnglish(input.raw, input.options);
  }
}

/**
 * Best-effort guess of the input kind, for CLI / pre-merge hook use where the
 * caller hasn't tagged it. SQL and dbt are detected structurally; anything else
 * is treated as English.
 */
export function detectKind(raw: string): InputKind {
  const text = raw.trim();
  const looksLikeDiff = /^(diff --git|---\s+[ab]\/|\+\+\+\s+[ab]\/)/m.test(text);
  if (looksLikeDiff && /\.(sql|ya?ml)\b/i.test(text)) return "dbt";
  if (/\bALTER\s+TABLE\b|\bDROP\s+TABLE\b/i.test(text)) return "sql";
  if (looksLikeDiff) return "dbt";
  return "english";
}
