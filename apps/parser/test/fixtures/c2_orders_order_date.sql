-- Candidate 2 (type change): order_date VARCHAR -> DATE
ALTER TABLE order_entry_db.order_entry.orders
  ALTER COLUMN order_date SET DATA TYPE DATE;
