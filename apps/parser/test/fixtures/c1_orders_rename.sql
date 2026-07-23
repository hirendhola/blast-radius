-- Candidate 1 (flagship): rename orders.order_total -> order_amount
-- Target: snowflake order_entry_db.order_entry.orders
ALTER TABLE order_entry_db.order_entry.orders
  RENAME COLUMN order_total TO order_amount;
