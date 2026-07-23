# Phase 2 — Discovery: Real Fixtures from `showcase-ecommerce`

DataHub GMS: `http://localhost:8080` · server `v1.5.0.6` (quickstart) · impact
analysis enabled. Datapack loaded: **67 datasets** across snowflake / dbt / s3 /
postgres / tableau / looker / powerbi, all under the `order_entry` domain.

Instance URN prefix is `b2fd91.` (a datapack namespace) — it is part of every URN
and must be included verbatim.

All findings below are pulled from the live DataHub lineage graph and real stored
SQL (`viewProperties.logic` on Tableau Custom SQL datasets). Nothing here is
invented.

---

## The pipeline (shared by all three candidates)

```
postgres order_entry.orders        ┐
snowflake order_entry.orders        │  (source, transactional)
snowflake order_entry.order_items   │
        │  dbt / transform QUERY
        ▼
snowflake analytics.order_details   ← denormalized fact, 55+ cols (dbt sibling)
        │
        ├─► tableau  Custom SQL datasets (4)  ─► charts ─► Order Entry Dashboard
        ├─► looker   order_details view/explore ─► Order Entry Dashboard
        └─► powerbi  ORDER_DETAILS + 5 measure tables ─► datahub_order_entries
```

`snowflake analytics.order_details` is the hub: **37 downstream entities** hang off
the source `orders` table (dbt models, Snowflake analytics tables, and Looker /
PowerBI / Tableau charts + dashboards up to 5 hops out).

### Key URNs

| Role | URN |
|------|-----|
| Source: orders (snowflake) | `urn:li:dataset:(urn:li:dataPlatform:snowflake,b2fd91.order_entry_db.order_entry.orders,PROD)` |
| Source: order_items (snowflake) | `urn:li:dataset:(urn:li:dataPlatform:snowflake,b2fd91.order_entry_db.order_entry.order_items,PROD)` |
| Fact: order_details (snowflake) | `urn:li:dataset:(urn:li:dataPlatform:snowflake,b2fd91.order_entry_db.analytics.order_details,PROD)` |
| Fact: order_details (dbt sibling) | `urn:li:dataset:(urn:li:dataPlatform:dbt,b2fd91.order_entry_db.analytics.order_details,PROD)` |
| BI: Tableau "Order Mode" Custom SQL | `urn:li:dataset:(urn:li:dataPlatform:tableau,b2fd91.37fcfb15-34ae-973a-5ae3-cf63691d48e3,PROD)` |
| BI: Tableau "Top Product Category" Custom SQL | `urn:li:dataset:(urn:li:dataPlatform:tableau,b2fd91.4a3af1dd-fd0c-7077-d5fd-aa2fdf87cb23,PROD)` |
| BI: Tableau "Orders by day/category" Custom SQL | `urn:li:dataset:(urn:li:dataPlatform:tableau,b2fd91.f32082e5-06b8-f46e-9047-4611fffe66b0,PROD)` |
| BI: Tableau "Promotions" Custom SQL | `urn:li:dataset:(urn:li:dataPlatform:tableau,b2fd91.8bfe7483-1c9a-a0e1-ec84-57207dd37a15,PROD)` |
| BI: PowerBI ORDER_DETAILS | `urn:li:dataset:(urn:li:dataPlatform:powerbi,b2fd91.datahub_order_entries.ORDER_DETAILS,PROD)` |
| BI: Looker order_details explore | `urn:li:dataset:(urn:li:dataPlatform:looker,b2fd91.order-entry.explore.order_details,PROD)` |

### Real stored SQL in the BI layer (the breakage evidence)

Captured from `viewProperties.logic` on the four Tableau Custom SQL datasets:

```sql
-- [Order Mode]  tableau 37fcfb15…
SELECT order_mode, COUNT(DISTINCT order_id) AS order_count,
       SUM(order_total) AS total_revenue, AVG(order_total) AS average_order_value
FROM order_entry_db.analytics.order_details
GROUP BY order_mode ORDER BY total_revenue DESC;

-- [Top Product Category]  tableau 4a3af1dd…
SELECT category_name, COUNT(DISTINCT order_id) AS orders_count,
       SUM(line_total) AS total_revenue, AVG(line_total) AS average_order_value
FROM order_entry_db.analytics.order_details
WHERE category_name IS NOT NULL GROUP BY category_name ORDER BY total_revenue DESC;

-- [Orders by day / category]  tableau f32082e5…
SELECT order_date, category_name, COUNT(DISTINCT order_id) AS order_count,
       SUM(line_total) AS total_sales
FROM order_entry_db.analytics.order_details
WHERE category_name IS NOT NULL GROUP BY order_date, category_name
ORDER BY order_date DESC, total_sales DESC;

-- [Promotions]  tableau 8bfe7483…
SELECT promotion_name, COUNT(DISTINCT order_id) AS orders_with_promotion,
       SUM(order_total) AS total_revenue, AVG(order_total) AS average_order_value,
       AVG(discount_percent) AS average_discount_percent
FROM order_entry_db.analytics.order_details
WHERE promotion_name IS NOT NULL GROUP BY promotion_name ORDER BY total_revenue DESC;
```

**Column → dashboard usage map** (real references in the SQL above):

| order_details column | Referenced by dashboards |
|----------------------|--------------------------|
| `order_total`   | Order Mode (SUM,AVG), Promotions (SUM,AVG) |
| `line_total`    | Top Product Category (SUM,AVG), Orders-by-day/category (SUM) |
| `order_date`    | Orders-by-day/category (GROUP BY + ORDER BY) |
| `discount_percent` | Promotions (AVG) |
| `category_name` | Top Product Category, Orders-by-day/category (filter + group) |
| `promotion_name` | Promotions (filter + group) |

---

## Source schemas (relevant columns)

**`snowflake …order_entry.orders`** (15 cols): `order_id NUMBER`, `order_total
FLOAT`, `order_date VARCHAR(16M)`, `order_mode VARCHAR`, `order_status NUMBER`,
`customer_id NUMBER`, `warehouse_id NUMBER`, `promotion_id FLOAT`, `sales_rep_id
NUMBER`, `delivery_type VARCHAR`, `cost_of_delivery FLOAT`, `payment_method_code
VARCHAR`, `billing_address_id NUMBER`, `delivery_address_id NUMBER`,
`wait_till_complete_yn VARCHAR`.

**`snowflake …order_entry.order_items`** (11 cols): `line_item_id NUMBER`,
`order_id NUMBER`, `product_id NUMBER`, `quantity NUMBER`, `unit_price FLOAT`,
`supplier_id NUMBER`, `condition VARCHAR`, `dispatch_date VARCHAR`,
`estimated_delivery VARCHAR`, `gift_wrap VARCHAR`, `return_date VARCHAR`.

**`snowflake …analytics.order_details`** (55+ cols) — the denormalized fact.
`order_total FLOAT` carries the **"Order Total"** glossary term. Contains
`order_total`, `line_total`, `unit_price`, `discount_amount`, `discount_percent`,
`order_date VARCHAR`, `customer_class`, `category_name`, `promotion_name`,
`return_status`, PII cols (`cust_email`, `phone_number`, …), etc.

### Glossary grounding
- **"Order Total"** glossary term is attached to `order_details.order_total` and its
  definition literally embeds the SQL
  `SELECT SUM(order_total) FROM order_entry_db.analytics.order_details`.
- **"Revenue by Customer Class"** term embeds
  `SUM(order_total) … GROUP BY customer_class` and `WHERE order_date >= [date]`.
  → renaming `order_total` or retyping `order_date` also invalidates documented,
  governed business metrics, not just BI queries.

---

## Candidate 1 — RENAME (the flagship / canonical mission example)

**Proposed change:** rename `orders.order_total` → `orders.order_amount`
(mirrors the README's "orders.total → orders.total_amount").

- **Change target URN:** `snowflake …order_entry.orders`, column `order_total`
- **Column-level lineage (verified):**
  `orders.order_total` → *(transform QUERY `urn:li:query:b2fd91.d214c8a2…`)* →
  `order_details.order_total` → BI.
- **Real breakage (evidence-backed → severity `breaking`):**
  - Tableau **Order Mode** query: `SUM(order_total)`, `AVG(order_total)` → column
    not found.
  - Tableau **Promotions** query: `SUM(order_total)`, `AVG(order_total)` → column
    not found.
  - dbt `order_details` model: the `order_total` select/rename mapping breaks.
  - Glossary **"Order Total"** + **"Revenue by Customer Class"** definitions
    reference `order_total` → governed metrics silently wrong.
- **Downstream reach:** 37 entities incl. PowerBI `ORDER_DETAILS` + measure tables,
  Looker `order_details` explore, Tableau Order Entry Dashboard.
- **Generated-fix shape (Phase 4):** rewrite the 2 Tableau Custom SQL bodies to
  `order_amount`; update dbt model column ref; OR ship a compatibility view exposing
  `order_amount AS order_total` so nothing downstream breaks during migration.

## Candidate 2 — TYPE CHANGE

**Proposed change:** change `orders.order_date` from `VARCHAR(16777216)` → `DATE`
(realistic "stop storing dates as strings" cleanup — this dataset genuinely stores
every date as VARCHAR).

- **Change target URN:** `snowflake …order_entry.orders`, column `order_date`
- **Lineage:** `orders.order_date` → `order_details.order_date` (still VARCHAR) →
  Tableau **Orders-by-day/category** query (`GROUP BY order_date`,
  `ORDER BY order_date DESC`) and the **Orders By Day** / **Orders By Month** charts.
- **Real breakage (evidence-backed):**
  - The Orders-by-day/category dashboard sorts/groups on a string; switching the
    source to `DATE` changes serialization + sort semantics and breaks any
    downstream `TO_DATE(order_date, 'YYYY-MM-DD')` casts (double-cast / format error).
  - dbt `order_details` propagates the type; the "Orders By Day" embedded source
    already declares `ORDER_DATE` as `DATETIME`, so the contract shifts underneath it.
  - "Order Total" / "Revenue by Customer Class" glossary SQL uses
    `WHERE order_date >= [date]` — literal comparison changes.
- **Severity:** mix of `breaking` (explicit string casts downstream) and
  `needs-review` (implicit coercions) — good demo of the evidence gate.
- **Generated-fix shape:** cast at the boundary (`order_date::DATE`), or update
  downstream `TO_DATE(...)` calls to drop the now-redundant parse.

## Candidate 3 — DROP (second source table, widest fan-out)

**Proposed change:** drop `order_items.unit_price`.

- **Change target URN:** `snowflake …order_entry.order_items`, column `unit_price`
- **Column-level lineage (verified):** `order_items.unit_price` feeds **four**
  `order_details` columns — `unit_price`, `line_total`, `discount_amount`,
  `discount_percent` — and fans out to **19 downstream columns** across the same
  Tableau / Looker / PowerBI assets.
- **Real breakage (evidence-backed → severity `breaking`):**
  - `order_details.line_total` derives from `unit_price` → breaks Tableau **Top
    Product Category** (`SUM(line_total)`) and **Orders-by-day/category**
    (`SUM(line_total)`).
  - `order_details.discount_percent` derives from it → breaks Tableau **Promotions**
    (`AVG(discount_percent)`).
  - `order_details.discount_amount`, `order_details.unit_price` also go null.
- **Why it's a strong DROP demo:** one dropped source column silently nulls four
  fact columns and three dashboards — exactly the "revenue number is null and nobody
  knows why" story from the mission statement.
- **Generated-fix shape:** flag the dbt transform that computes
  `line_total`/`discount_amount` from `unit_price`; propose either retaining the
  column or back-filling the derivation from another source before the drop.

---

## Notes for later phases
- `get_dataset_queries` returned **0** rows for these datasets — the datapack did not
  ingest usage/query-history. **Evidence for Phase 4 must come from (a) column-level
  `get_lineage` QUERY entities and (b) `viewProperties.logic` on Tableau Custom SQL /
  Looker / PowerBI assets**, not from `get_dataset_queries`. Plan the analyzer around
  the lineage graph + embedded SQL, and treat `get_dataset_queries` as best-effort.
- **Upstream-contribution candidate (Phase 9):** `datahub datapack …` crashes with
  `FileNotFoundError: …/cli/datapack/resources/DATAPACK_AGENT_CONTEXT.md` in
  acryl-datahub `1.6.0.15` — a packaging bug (missing bundled resource) worth a small
  PR / issue to `acryldata/datahub`.
