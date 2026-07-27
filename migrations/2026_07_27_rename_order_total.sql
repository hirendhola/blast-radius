-- Rename orders.order_total -> orders.order_amount
--
-- Context: "total" is ambiguous across the finance models — it reads as either
-- gross or net depending on the mart. `order_amount` matches the naming already
-- used by order_items.line_amount and the revenue glossary term.
--
-- Rollout: this migration only renames the physical column. Downstream
-- consumers are handled per the Blast Radius report on this PR.

ALTER TABLE order_entry_db.order_entry.orders
  RENAME COLUMN order_total TO order_amount;
