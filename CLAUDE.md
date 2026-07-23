# Blast Radius — Schema-Change Impact & Fix Agent

## Mission
Given a proposed schema change — a column rename, a dropped table, a type
change, expressed as a raw SQL DDL diff, a dbt model diff, OR plain English —
find every real downstream consumer that would break, using DataHub's actual
lineage graph and real stored query history, generate the fix for each one,
write the full analysis back into DataHub so the next reviewer inherits it,
and surface it wherever a reviewer actually works (a dashboard, and a comment
on the real GitHub PR).

Submission for "Build with DataHub: The Agent Hackathon."
Primary track: Agents That Do Real Work. Strong secondary fit: Metadata-Aware
Code Generation & Development (every generated fix is grounded in real schemas
read from DataHub, not invented). Deadline: Aug 11, 2026, 5:00pm ET.

Build this to win, not to finish. Every phase below is core, not a stretch
goal — if something looks hard, that's the point; the hard parts are what
separate this from a toy.

## The problem, stated plainly
Someone renames `orders.total` to `orders.total_amount`. Nobody finds out
three dashboards and a nightly dbt job silently broke until someone in a
standup asks why the revenue number is null. Lineage graphs exist to prevent
exactly this, but checking them is a manual, easy-to-skip step today. This
agent makes "check the blast radius" automatic, evidence-backed, and part of
the actual review workflow instead of a nice-to-have someone forgets to run.

## Why DataHub is the backbone, not a bolt-on
The entire mechanism IS DataHub's lineage graph. Without `get_lineage`,
`get_lineage_paths_between`, and `get_dataset_queries`, there is no product —
you cannot know what's downstream of a column without a real metadata graph.
Pull DataHub out and nothing is left. Every module below should deepen that
dependency, not work around it.

## One deliberate design boundary — this is reliability, not scope-cutting
We never execute the proposed migration against a real warehouse and never
auto-apply a generated fix. Everything is read-only against the DataHub
catalog, plus generated (not applied) output, with a human approval gate
before anything is marked resolved. This isn't a corner cut — it's the
correct design for a tool that touches production schemas, and a live-warehouse
auto-apply demo would need real credentials nobody should hand a hackathon
judge anyway. Say this plainly and confidently in the README as an intentional
choice, not an apology.

## Architecture — build all of this
```
apps/parser     — proposed change (SQL DDL diff, dbt model diff, OR plain
                  English) -> a structured ChangeSpec. All three input paths
                  are real, not just SQL with English as an afterthought.
apps/analyze    — ChangeSpec -> query DataHub lineage + real queries ->
                  classify each downstream asset's severity with evidence ->
                  generate a fix per breaking/needs-review asset
apps/catalog    — write the BlastRadiusReport into DataHub (Document, tags,
                  structured properties on affected assets) AND contribute
                  upstream where it makes sense (see Bonus below)
apps/dashboard  — Hono + frontend; browse reports and lineage visually via
                  DataHub `search`, filter by severity/track/status
apps/pr-bot     — takes a finished BlastRadiusReport and posts a formatted
                  comment on the real GitHub PR that introduced the change —
                  this is where a reviewer actually encounters the tool
apps/cli        — a `bunx blast-radius check <diff-file>` entry point, because
                  a real team would run this as a CI step or pre-merge hook,
                  not open a dashboard by hand
packages/change-spec — shared types (ChangeSpec, Severity, BlastRadiusReport),
                  single source of truth, everything else imports from here
```

## DataHub connection (local, self-hosted)
- GMS URL: `http://localhost:8080` (NOT the UI port 9002)
- Auth: Personal Access Token, DataHub UI -> Settings -> Access Tokens
- Mutation tools required: `TOOLS_IS_MUTATION_ENABLED=true` on the MCP server
- Demo dataset: `datahub datapack load showcase-ecommerce` — 1,049 entities,
  real cross-platform lineage across Snowflake/Looker/PowerBI/Tableau/dbt/
  Spark/Postgres/S3. Chosen deliberately because it has genuine multi-hop
  lineage, so a proposed change on a core Snowflake table has real,
  demonstrable, non-synthetic downstream breakage to find.

## Entity model
| Concept                         | DataHub primitive                                    |
|-----------------------------------|---------------------------------------------------------|
| A proposed change + its analysis  | Document, via `save_document`                          |
| An affected downstream asset      | existing entity, tagged via `add_tags`                 |
| Severity per affected asset       | Structured Property, via `add_structured_properties`   |
| Review status (pending/cleared)   | Tag (`review:pending` / `review:cleared`)               |
| Judging-criteria bonus            | see "Bonus: contribute upstream" below                  |

## Build phases — all of them, in order
1. Scaffold — this file, `packages/change-spec` types, `.env.example`,
   `package.json`, README, LICENSE (already scaffolded — proceed from here)
2. Explore `showcase-ecommerce` in the DataHub UI by hand. Pick 2-3 real
   tables with genuine multi-hop downstream lineage. Note their exact URNs.
   These become your test fixtures AND your demo script — do this before
   writing `apps/parser`
3. `apps/parser` — build all three input paths for real: a small SQL DDL
   parser for `ALTER TABLE ... RENAME/DROP/ALTER COLUMN`, a dbt model diff
   parser, and an LLM-based plain-English parser that outputs the same
   `ChangeSpec` shape. Test all three against the same real change from step 2
4. `apps/analyze` — call `get_lineage` (downstream, multi-hop) from the
   changed entity, then for each downstream asset call `get_dataset_queries`
   to check for a real stored query referencing the changed field. Only
   classify "breaking" when real evidence exists — never guess. Generate the
   fix (updated SQL / dbt ref / compatibility view) for every breaking or
   needs-review asset, grounded in that asset's real schema from DataHub
5. `apps/catalog` — write the `BlastRadiusReport` into DataHub per the entity
   model above
6. `apps/dashboard` — full browsing UI: list reports, filter by severity,
   drill into a report and see the lineage path + evidence + generated fix
   side by side
7. `apps/pr-bot` — format a report as a GitHub PR comment and actually post
   it via the GitHub API against a real test repo/PR
8. `apps/cli` — wire the whole pipeline behind one command so a viewer can
   see this running as a real pre-merge check, not just a web dashboard
9. Bonus: contribute upstream — while building, look for a real gap in
   DataHub's own docs or the `mcp-server-datahub`/`datahub-skills` repos (a
   missing example, an unclear parameter, a small fix) and submit it. This
   is an explicit judging bonus criterion — don't skip it, it's cheap and it
   directly helps your score
10. Package for submission — README, `examples/` with 2-3 full real reports
    from the datapack (input diff -> report -> generated fix -> PR comment),
    demo video (<3 min) walking through one real change start to finish

## Conventions
- Bun + TypeScript throughout, Hono for any HTTP surface
- `packages/change-spec` is the ONLY place `ChangeSpec`/`Severity`/
  `BlastRadiusReport` are defined — every app imports from it, never
  redefines shapes locally
- Every severity classification must carry non-empty `evidence` — a real
  query or schema reference. If you can't cite evidence, the severity is
  `needs-review`, never `breaking`
- No warehouse execution, no auto-applying fixes, ever — human approves first

## Definition of done for the submission
- All three parser input paths work against a real example from the datapack
- At least one full end-to-end run: real diff in, DataHub Document +
  tags + structured properties out, dashboard shows it, PR bot comments on
  a real test PR
- One real upstream contribution (docs fix, example, or small PR) submitted
  to a DataHub repo
- README states the no-auto-apply boundary as a deliberate design decision
- `examples/` has 2-3 complete, real (not fabricated) report outputs
