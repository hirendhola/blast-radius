# Blast Radius — Schema-Change Impact & Fix Agent

Given a proposed schema change — a column rename, a dropped table, a type
change, expressed as **raw SQL DDL**, a **dbt model diff**, or **plain
English** — Blast Radius finds every real downstream consumer that would break
using DataHub's actual lineage graph and stored SQL, generates a fix for each,
writes the analysis back into DataHub, and surfaces it where reviewers work (a
dashboard and a comment on the real GitHub PR).

Submission for "Build with DataHub: The Agent Hackathon." See `CLAUDE.md` for
the full spec and build plan.

## A deliberate design boundary

Blast Radius is **read-only** against the DataHub catalog and **never executes
the migration or auto-applies a generated fix**. Every fix is generated, not
applied, and a human approves before anything is marked resolved. This is the
correct design for a tool that touches production schemas — not a cut corner.

## How Blast Radius uses DataHub — the MCP Server

Every runtime call to DataHub goes through the **real DataHub MCP Server**
([`mcp-server-datahub`](https://github.com/acryldata/mcp-server-datahub)),
spawned via `uvx` and spoken to over stdio using the official
`@modelcontextprotocol/sdk` client (`packages/datahub-mcp`) — not a hand-rolled
GraphQL client. Concretely:

| App | MCP tools it calls |
|---|---|
| `apps/analyze` (`McpDataHubClient`) | `search`, `get_lineage`, `get_entities`, `list_schema_fields` |
| `apps/catalog` (`McpCatalogWriter`) | `add_tags`, `add_structured_properties`, `save_document` |
| `apps/dashboard` (`McpReportSearchClient`) | `search_documents`, `grep_documents` |

One real limitation, discovered by testing against a live server rather than
assumed from docs: `mcp-server-datahub` has tools to *apply* tags/structured
properties to an asset, but none to *define* a new tag or structured property
(and Tag/StructuredProperty aren't even covered by the server's generic
entity-search fragments). Defining `review:pending`, `blast-radius`, and
`blastRadius.severity` is therefore a one-time schema-setup step — analogous
to `CREATE TABLE` before `INSERT` — done via the real `datahub` CLI
(`datahub properties upsert`, `datahub put aspect`), not a GraphQL mutation
embedded in the product:

```bash
bun run apps/catalog/scripts/bootstrap-metadata.ts   # run once
```

Every *recurring* operation — the actual agent behavior judges evaluate —
goes through the MCP Server. An earlier direct-GraphQL implementation
(`GmsGraphQLClient`, `GmsGraphQLWriter`, `GmsReportSearchClient`) is kept in
the tree for reference but is not used by anything the CLI, scripts, or
dashboard server actually run.

## Monorepo layout

```
packages/change-spec  — shared types (ChangeSpec, Severity, BlastRadiusReport).
                        The single source of truth; every app imports from here.
apps/parser           — proposed change (SQL DDL / dbt diff / English) -> ChangeSpec.
                        All three input paths are real. [built]
apps/analyze          — ChangeSpec + DataHub lineage -> BlastRadiusReport.
                        Evidence-gated severity; generates (never applies) fixes. [built]
apps/catalog          — write the report back into DataHub: a Document, plus
                        review:pending tags + a severity structured property on
                        each affected asset. Also renders report Markdown. [built]
apps/dashboard        — Hono API + vanilla-JS frontend: list reports, filter by
                        severity, drill into evidence + generated fix. [built]
apps/pr-bot           — format the report as a GitHub PR comment and post it
                        idempotently (updates its own prior comment). [built]
apps/cli              — `blast-radius check <diff-file>` — the whole pipeline
                        (parse -> analyze -> optional publish/PR-comment) behind
                        one command, for CI / pre-merge hook use. [built]
fixtures/DISCOVERY.md — Phase-2 discovery: the real datapack fixtures the
                        parser and analyzer are built against.
```

## Develop

```bash
bun install
bun test          # run every workspace test
bun run typecheck # tsc --noEmit across the workspace
```

### Using the parser

```ts
import { parseChange, detectKind } from "@blast-radius/parser";

// SQL DDL
await parseChange({
  kind: "sql",
  raw: "ALTER TABLE order_entry_db.order_entry.orders RENAME COLUMN order_total TO order_amount;",
  options: { platform: "snowflake" },
});

// dbt model / schema.yml unified diff
await parseChange({ kind: "dbt", raw: dbtDiff });

// Plain English — two real LLM providers, auto-selected
await parseChange({ kind: "english", raw: "Rename order_total on the orders table to order_amount." });
```

All three return the identical `ChangeSpec` shape. `detectKind(raw)` guesses the
input type for the CLI / pre-merge-hook path. The English extractor is
injectable (`options.llm`) so it can be tested offline.

**Two real LLM providers** back the English path — Anthropic (Claude, default)
and Google Gemini. Provider is auto-detected (`GEMINI_API_KEY` set → Gemini,
otherwise Anthropic) or forced explicitly:

```ts
await parseChange({ kind: "english", raw, options: { provider: "gemini" } });   // GEMINI_API_KEY
await parseChange({ kind: "english", raw, options: { provider: "anthropic" } }); // ANTHROPIC_API_KEY
```

or via the CLI: `blast-radius check change.txt --provider gemini`.

### Running the analyzer

```ts
import { analyze, McpDataHubClient } from "@blast-radius/analyze";

const client = new McpDataHubClient(); // spawns mcp-server-datahub via uvx; reads DATAHUB_GMS_URL / DATAHUB_GMS_TOKEN
const report = await analyze(changeSpec, client);
await client.close(); // closes the MCP subprocess
// report.summary -> { breaking, needsReview, safe, totalDownstream }
// report.affected[i].evidence -> stored-query | lineage-path | schema-reference
// report.affected[i].generatedFix -> rewrite-sql | compatibility-view | ...
```

`analyze` is read-only against DataHub. Severity is **evidence-gated**: an asset
is `breaking` only when a stored query names the changed field or column-level
lineage carries it — otherwise `needs-review`, never a guess. `DataHubClient` is
injectable, so the analyzer is tested offline against real captured lineage.

A live smoke check against a running GMS:

```bash
DATAHUB_GMS_TOKEN=<PAT> bun run apps/analyze/scripts/live-check.ts
```

### Writing a report back into DataHub

```ts
import { McpCatalogWriter, publishReport } from "@blast-radius/catalog";

const writer = new McpCatalogWriter();
const res = await publishReport(report, writer);
// res.documentUrn, res.taggedAssets, res.severitiesSet
await writer.close();
```

Creates a `review:pending` + `blast-radius` tag, a `blastRadius.severity`
structured property per asset, and a Document holding the rendered report (the
full structured JSON is embedded in the Document body so the dashboard reads
it back exactly — see `@blast-radius/catalog`'s `embedReportPayload`).

```bash
DATAHUB_GMS_TOKEN=<PAT> bun run apps/catalog/scripts/live-publish.ts
```

### Running the dashboard

```bash
DATAHUB_GMS_TOKEN=<PAT> PORT=4300 bun run apps/dashboard/src/server.ts
```

Serves the API (`GET /api/reports`, `GET /api/reports/:urn`) and a static
frontend at `http://localhost:4300` — a list of published reports filterable
by severity, drilling into per-asset evidence and generated fixes side by
side. Read-only; reports are found via the MCP Server's `search_documents`
tool (filtered by the `blast-radius-report` tag) and full content is recovered
via `grep_documents` (the server deliberately excludes body text from search
results "to avoid context bloat" — grepping our own embed marker with a large
context window is the only way to get it back through MCP). No separate
datastore; everything lives in the Document itself.

### Posting a PR comment

```ts
import { GitHubRestClient, postReportComment } from "@blast-radius/pr-bot";

const res = await postReportComment(report, new GitHubRestClient(), {
  owner: "acme", repo: "warehouse", prNumber: 42,
});
// res.action -> "created" | "updated", res.url
```

Idempotent: finds its own prior comment on the PR via a hidden marker and
updates it in place instead of piling up duplicates on every push. Comments
only — never merges, approves, or closes. Comment-only scope, no auto-merge.

```bash
DATAHUB_GMS_TOKEN=<PAT> GITHUB_TOKEN=<PAT> \
GITHUB_OWNER=<owner> GITHUB_REPO=<repo> GITHUB_PR_NUMBER=<n> \
bun run apps/pr-bot/scripts/live-post.ts
```

### The CLI — one command, the whole pipeline

```bash
DATAHUB_GMS_TOKEN=<PAT> bun run apps/cli/src/cli.ts check <diff-file> [options]
```

```
Options:
  --kind <sql|dbt|english>   Input kind. Auto-detected from the file if omitted.
  --platform <name>           DataHub platform for the changed dataset. Default "snowflake".
  --env <name>                 DataHub env/fabric. Default "PROD".
  --provider <anthropic|gemini>
                               LLM provider for english input. Default: gemini if
                               GEMINI_API_KEY is set, else anthropic.
  --json                       Print the full report as JSON instead of a summary.
  --publish                    Write the report into DataHub (Document + tags + severity).
  --pr <owner/repo#123>        Post the report as a comment on this GitHub PR.
  --fail-on <breaking|needs-review|safe|never>
                               Exit non-zero when this severity (or worse) is present.
                               Default "breaking" — the CI-gate / pre-merge-hook behavior.
```

Exit codes: `0` clean (or below the `--fail-on` threshold), `1` at/above
threshold found, `2` a hard error (bad args, unreadable file, parse/analysis
failure) — distinct from `1` so CI can tell "this change breaks things" apart
from "the check itself failed to run."

## Examples

`examples/` has three complete, real report runs against the live
`showcase-ecommerce` DataHub datapack — not fabricated:

- **[`c1-rename-order-total`](examples/c1-rename-order-total/)** — the
  flagship rename, `orders.order_total` → `order_amount`. 18 breaking, 9
  needs-review, 27 downstream.
- **[`c2-type-change-order-date`](examples/c2-type-change-order-date/)** —
  `orders.order_date` VARCHAR → DATE. 14 breaking, 13 needs-review.
- **[`c3-drop-unit-price`](examples/c3-drop-unit-price/)** —
  `order_items.unit_price` dropped, silently nulling four fact-table columns.
  18 breaking, 9 needs-review.

Each example includes the input diff, the full `BlastRadiusReport` JSON, the
DataHub Document rendering, and the GitHub PR comment rendering. Regenerate
all three with `DATAHUB_GMS_TOKEN=<PAT> bun run apps/cli/scripts/generate-examples.ts`.

## Submission status

| Phase | Status |
|---|---|
| 1. Scaffold | ✅ |
| 2. Discovery (`fixtures/DISCOVERY.md`) | ✅ |
| 3. `apps/parser` — all 3 input paths, 2 LLM providers (Claude + Gemini) | ✅ |
| 4. `apps/analyze` — evidence-gated severity, via the real DataHub **MCP Server** | ✅ |
| 5. `apps/catalog` — Document + tags + structured properties, via the MCP Server | ✅ |
| 6. `apps/dashboard` — reads via the MCP Server (`search_documents`/`grep_documents`) | ✅ |
| 7. `apps/pr-bot` | ✅ code-complete; live GitHub post pending a target repo/PR/token |
| 8. `apps/cli` | ✅ |
| 9. Upstream DataHub contribution | ⏳ not yet submitted — candidate identified (a packaging bug in `acryl-datahub` 1.6.0.15's `datapack` CLI; see the codebase memory) |
| 10. Packaging (LICENSE, this README, `examples/`, demo video) | ✅ LICENSE + README + examples; demo video not recorded |

**Apache 2.0 licensed** — see `LICENSE`.

## License
# blast-radius
