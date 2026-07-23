/**
 * Plain-English parser: a natural-language description of a schema change ->
 * ChangeSpec, using an LLM to extract structure. The LLM call is injectable
 * so tests run offline and deterministically. Two real providers are wired:
 * Anthropic (Claude, default) and Google Gemini — selectable explicitly via
 * `provider`, or automatically: if GEMINI_API_KEY is set and no provider/llm
 * is given, Gemini is used; otherwise Anthropic.
 */
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import type { ChangeSpec, ChangeOp, DatasetRef } from "@blast-radius/change-spec";

/** The raw structured object an LLM returns (validated before use). */
export interface ParsedEnglish {
  dataset: { platform?: string; name: string; env?: string };
  operations: RawOp[];
  warnings?: string[];
}

/** A loosely-typed operation as it comes back from the model. */
export interface RawOp {
  op: string;
  column?: string;
  newName?: string;
  newType?: string;
  oldType?: string;
  dataType?: string;
}

/** Injectable extractor: English text -> structured change. */
export type EnglishLlm = (text: string) => Promise<ParsedEnglish>;

/** Which LLM backs the default (non-injected) extractor. */
export type EnglishProvider = "anthropic" | "gemini";

export interface EnglishParseOptions {
  /** Override the extractor (tests inject a fake; default calls a real LLM). */
  llm?: EnglishLlm;
  /** Fallback platform if the text/model doesn't name one. Default "snowflake". */
  platform?: string;
  /** DataHub env/fabric. Default "PROD". */
  env?: string;
  /**
   * Model id for the default extractor. Default "claude-opus-4-8" for
   * Anthropic, "gemini-2.5-flash" for Gemini.
   */
  model?: string;
  /**
   * Which provider to use. Default: "gemini" if GEMINI_API_KEY is set,
   * otherwise "anthropic". Explicit value always wins over auto-detection.
   */
  provider?: EnglishProvider;
}

const VALID_OPS = new Set([
  "rename_column",
  "drop_column",
  "add_column",
  "alter_column_type",
  "rename_table",
  "drop_table",
]);

/** Validate + narrow one raw op into a typed ChangeOp (throws if malformed). */
export function normalizeOp(raw: RawOp): ChangeOp {
  if (!VALID_OPS.has(raw.op)) {
    throw new Error(`Unknown operation "${raw.op}" from English parse.`);
  }
  switch (raw.op) {
    case "rename_column":
      if (!raw.column || !raw.newName) throw new Error("rename_column needs column and newName.");
      return { op: "rename_column", column: raw.column, newName: raw.newName };
    case "drop_column":
      if (!raw.column) throw new Error("drop_column needs column.");
      return { op: "drop_column", column: raw.column };
    case "add_column":
      if (!raw.column) throw new Error("add_column needs column.");
      return { op: "add_column", column: raw.column, dataType: raw.dataType };
    case "alter_column_type":
      if (!raw.column || !raw.newType) throw new Error("alter_column_type needs column and newType.");
      return { op: "alter_column_type", column: raw.column, newType: raw.newType, oldType: raw.oldType };
    case "rename_table":
      if (!raw.newName) throw new Error("rename_table needs newName.");
      return { op: "rename_table", newName: raw.newName };
    case "drop_table":
      return { op: "drop_table" };
    default:
      throw new Error(`Unhandled op "${raw.op}".`);
  }
}

const SYSTEM_PROMPT = `You convert a plain-English description of a proposed database schema change into a strict JSON structure.

Rules:
- Identify the single dataset being changed. "name" is its fully-qualified path exactly as written (e.g. "order_entry_db.order_entry.orders"); do not invent a database or schema that isn't stated. "platform" is the data platform if named (snowflake, postgres, dbt, bigquery, ...), otherwise omit it.
- Emit one entry in "operations" per atomic change, using ONLY these op values: rename_column, drop_column, add_column, alter_column_type, rename_table, drop_table.
- rename_column requires column + newName. drop_column requires column. add_column requires column (dataType optional). alter_column_type requires column + newType (oldType optional). rename_table requires newName. drop_table needs no extra fields.
- Do not guess columns or types that are not stated. If the description is ambiguous, add a note to "warnings" rather than inventing detail.
Return ONLY the JSON object.`;

/** JSON schema constraining the model's structured output. */
const OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["dataset", "operations"],
  properties: {
    dataset: {
      type: "object",
      additionalProperties: false,
      required: ["name"],
      properties: {
        platform: { type: "string" },
        name: { type: "string" },
        env: { type: "string" },
      },
    },
    operations: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["op"],
        properties: {
          op: { type: "string", enum: [...VALID_OPS] },
          column: { type: "string" },
          newName: { type: "string" },
          newType: { type: "string" },
          oldType: { type: "string" },
          dataType: { type: "string" },
        },
      },
    },
    warnings: { type: "array", items: { type: "string" } },
  },
} as const;

/** Default extractor: calls the Anthropic API with structured JSON output. */
export function anthropicLlm(model = "claude-opus-4-8", client?: Anthropic): EnglishLlm {
  return async (text: string): Promise<ParsedEnglish> => {
    const c = client ?? new Anthropic();
    const res = await c.messages.create({
      model,
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      output_config: { format: { type: "json_schema", schema: OUTPUT_SCHEMA } },
      messages: [{ role: "user", content: text }],
    } as Anthropic.MessageCreateParamsNonStreaming);

    const block = res.content.find((b) => b.type === "text");
    if (!block || block.type !== "text") {
      throw new Error("Anthropic returned no text block for English parse.");
    }
    return JSON.parse(block.text) as ParsedEnglish;
  };
}

/**
 * Alternate extractor: calls the Google Gemini API with structured JSON
 * output (config.responseJsonSchema — verified against the installed
 * @google/genai SDK's own type definitions and JSDoc examples). Selected
 * automatically when GEMINI_API_KEY is set (see parseEnglish), or
 * explicitly via { provider: "gemini" }.
 */
export function geminiLlm(model = "gemini-2.5-flash", apiKey?: string): EnglishLlm {
  return async (text: string): Promise<ParsedEnglish> => {
    const ai = new GoogleGenAI({ apiKey: apiKey ?? process.env.GEMINI_API_KEY });
    const res = await ai.models.generateContent({
      model,
      contents: text,
      config: {
        systemInstruction: SYSTEM_PROMPT,
        responseMimeType: "application/json",
        responseJsonSchema: OUTPUT_SCHEMA,
      },
    });
    if (!res.text) {
      throw new Error("Gemini returned no text for English parse.");
    }
    return JSON.parse(res.text) as ParsedEnglish;
  };
}

/**
 * Pure decision of which provider the default (non-injected) extractor uses —
 * separated from `defaultLlm` so the selection logic (explicit option vs.
 * GEMINI_API_KEY auto-detection) is directly unit-testable without making a
 * real network call.
 */
export function selectProvider(opts: Pick<EnglishParseOptions, "provider"> = {}): EnglishProvider {
  return opts.provider ?? (process.env.GEMINI_API_KEY ? "gemini" : "anthropic");
}

/** Pick the default (non-injected) extractor for the given/auto-detected provider. */
function defaultLlm(opts: EnglishParseOptions): EnglishLlm {
  return selectProvider(opts) === "gemini" ? geminiLlm(opts.model) : anthropicLlm(opts.model);
}

/** Parse a plain-English change description into a ChangeSpec. */
export async function parseEnglish(raw: string, opts: EnglishParseOptions = {}): Promise<ChangeSpec> {
  const env = opts.env ?? "PROD";
  const llm = opts.llm ?? defaultLlm(opts);
  const parsed = await llm(raw);

  if (!parsed.dataset?.name) {
    throw new Error("English parse produced no dataset name.");
  }
  if (!parsed.operations?.length) {
    throw new Error("English parse produced no operations.");
  }

  const warnings = [...(parsed.warnings ?? [])];
  let platform = parsed.dataset.platform;
  if (!platform) {
    platform = opts.platform ?? "snowflake";
    warnings.push(`Platform not stated; assumed "${platform}".`);
  }

  const operations = parsed.operations.map(normalizeOp);
  const dataset: DatasetRef = {
    platform,
    name: parsed.dataset.name,
    env: parsed.dataset.env ?? env,
  };

  return { dataset, operations, input: { kind: "english", raw }, warnings };
}
