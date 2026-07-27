# Demo script (<3 min)

I can't record video myself — this is the shot list + talking points for
whoever records the submission video. Follow the C1 flagship candidate
(`orders.order_total` → `order_amount`); everything below is real, already
verified live against the `showcase-ecommerce` datapack.

Pre-flight: `DATAHUB_GMS_TOKEN` exported, dashboard running
(`bun run apps/dashboard/src/server.ts`), `examples/` already generated.

---

### 0:00–0:20 — The problem (talk over the README or a blank terminal)

> "Someone renames `orders.total_amount`. Three dashboards and a nightly dbt
> job silently break. Nobody finds out until a standup asks why revenue is
> null. Blast Radius makes 'check the blast radius' automatic and
> evidence-backed — using DataHub's real lineage graph, not a guess."

### 0:20–0:50 — The input, and one command

Show `examples/c1-rename-order-total/input.sql` (real SQL DDL) — mention the
same result happens from a dbt diff or plain English (`apps/parser` has all
three).

Run live in terminal:
```bash
bun run apps/cli/src/cli.ts check examples/c1-rename-order-total/input.sql --platform snowflake
```
Let it print. Call out: **18 breaking, 9 needs-review, 27 downstream** — and
that exit code 1 is what a CI pipeline gates on.

### 0:50–1:30 — The evidence gate (the core claim)

Scroll to one `[breaking]` line with `stored-query` evidence (e.g. the
Tableau "Custom SQL Query" / Order Mode). Read the actual `SUM(order_total)`
SQL out loud:

> "This isn't a guess — that's the real SQL running in this Tableau
> dashboard right now, pulled straight from DataHub. Compare it to a
> `needs-review` item below with no stored-query evidence — we never call
> something breaking without proof."

### 1:30–2:10 — The dashboard

Switch to `http://localhost:4300`. Show the report list (severity badge, real
counts), click in, expand the same asset card — evidence on the left,
**generated fix** on the right (`rewrite-sql`, the same SQL rewritten to
`order_amount`). Say:

> "The fix is generated, never applied. A human approves before anything is
> marked resolved — that's a deliberate design boundary, not a shortcut."

### 2:10–2:40 — Written back into DataHub + the PR comment

Quick cut to DataHub UI (or `examples/c1-rename-order-total/report.md`):
show the `review:pending` tag and `blastRadius.severity` structured property
on the asset. Then show `examples/c1-rename-order-total/pr-comment.md`
rendered on GitHub (or the raw file if no live PR yet):

> "The same analysis gets written back into DataHub so the next reviewer
> inherits it, and posted as a comment on the actual PR that proposed the
> change — where a reviewer already is, not one more dashboard to remember."

### 2:40–3:00 — Close

> "Every call here goes through the DataHub MCP Server — `get_lineage` for the
> graph, `get_entities` for the real stored SQL, `list_schema_fields` for the
> schemas the fixes are grounded in, and `save_document` / `add_tags` to write
> the analysis back. Pull DataHub out and there's no product left. Everything
> here is real: real datapack, real lineage, real generated fixes. Thanks."

---

## B-roll / cutaway shots if time allows

- `apps/parser/test/fixtures/c1_order_details.schema.yml.diff` — the dbt-diff
  input path producing the identical `ChangeSpec`.
- The three-candidate summary table in `examples/README.md`.
