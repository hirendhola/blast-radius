-- Candidate 3 (drop): remove order_items.unit_price
-- (feeds 4 order_details columns incl. line_total)
ALTER TABLE order_entry_db.order_entry.order_items DROP COLUMN unit_price;
