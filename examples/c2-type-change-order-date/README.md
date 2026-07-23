# Candidate 2 — TYPE CHANGE orders.order_date VARCHAR → DATE

This dataset genuinely stores every date as a VARCHAR. Changing it to a real DATE type is a realistic cleanup that still breaks a downstream dashboard which sorts and groups on the string representation.

## Input

```sql
-- Candidate 2 (type change): order_date VARCHAR -> DATE
ALTER TABLE order_entry_db.order_entry.orders
  ALTER COLUMN order_date SET DATA TYPE DATE;
```

## Result

| 🔴 Breaking | 🟡 Needs review | 🟢 Safe | Downstream |
|---|---|---|---|
| 14 | 13 | 0 | 27 |

**Sample breaking assets (real, evidence-backed):**

- **orders** (`dbt`, 1 hop) — lineage-path, schema-reference
- **ORDER_DETAILS** (`snowflake`, 1 hop) — lineage-path, schema-reference
- **order_details** (`dbt`, 2 hops) — stored-query, lineage-path, schema-reference
- **order_details** (`looker`, 2 hops) — stored-query, lineage-path, schema-reference
- **ORDER_DETAILS** (`powerbi`, 2 hops) — lineage-path, schema-reference
- _...and 9 more breaking assets._

## Files in this directory

- `input.sql` — the proposed change, as parsed
- `report.json` — the full `BlastRadiusReport` (what's written into DataHub)
- `report.md` — the DataHub Document rendering a reviewer sees
- `pr-comment.md` — the GitHub PR comment rendering
