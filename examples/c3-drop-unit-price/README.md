# Candidate 3 — DROP order_items.unit_price

One dropped column on a second source table silently nulls four derived columns in the denormalized `order_details` fact table and breaks three downstream dashboards — the exact "revenue number is null and nobody knows why" story.

## Input

```sql
-- Candidate 3 (drop): remove order_items.unit_price
-- (feeds 4 order_details columns incl. line_total)
ALTER TABLE order_entry_db.order_entry.order_items DROP COLUMN unit_price;
```

## Result

| 🔴 Breaking | 🟡 Needs review | 🟢 Safe | Downstream |
|---|---|---|---|
| 18 | 9 | 0 | 27 |

**Sample breaking assets (real, evidence-backed):**

- **order_items** (`dbt`, 1 hop) — lineage-path, schema-reference
- **ORDER_DETAILS** (`snowflake`, 1 hop) — lineage-path, schema-reference
- **order_details** (`dbt`, 2 hops) — stored-query, lineage-path, schema-reference
- **order_details** (`looker`, 2 hops) — stored-query, lineage-path, schema-reference
- **ORDER_DETAILS** (`powerbi`, 2 hops) — lineage-path, schema-reference
- _...and 13 more breaking assets._

## Files in this directory

- `input.sql` — the proposed change, as parsed
- `report.json` — the full `BlastRadiusReport` (what's written into DataHub)
- `report.md` — the DataHub Document rendering a reviewer sees
- `pr-comment.md` — the GitHub PR comment rendering
