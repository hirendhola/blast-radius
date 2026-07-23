# Candidate 1 — RENAME orders.order_total → order_amount

The flagship example: a column rename on the core Snowflake `orders` table. Column-level lineage and real stored SQL on two Tableau dashboards make this a hard, evidence-backed breaking change — and the governed "Order Total" / "Revenue by Customer Class" glossary metrics also reference `order_total` directly.

## Input

```sql
-- Candidate 1 (flagship): rename orders.order_total -> order_amount
-- Target: snowflake order_entry_db.order_entry.orders
ALTER TABLE order_entry_db.order_entry.orders
  RENAME COLUMN order_total TO order_amount;
```

## Result

| 🔴 Breaking | 🟡 Needs review | 🟢 Safe | Downstream |
|---|---|---|---|
| 18 | 9 | 0 | 27 |

**Sample breaking assets (real, evidence-backed):**

- **orders** (`dbt`, 1 hop) — lineage-path, schema-reference
- **ORDER_DETAILS** (`snowflake`, 1 hop) — lineage-path, schema-reference
- **order_details** (`dbt`, 2 hops) — stored-query, lineage-path, schema-reference
- **order_history** (`dbt`, 2 hops) — stored-query, lineage-path, schema-reference
- **order_details** (`looker`, 2 hops) — stored-query, lineage-path, schema-reference
- _...and 13 more breaking assets._

## Files in this directory

- `input.sql` — the proposed change, as parsed
- `report.json` — the full `BlastRadiusReport` (what's written into DataHub)
- `report.md` — the DataHub Document rendering a reviewer sees
- `pr-comment.md` — the GitHub PR comment rendering
