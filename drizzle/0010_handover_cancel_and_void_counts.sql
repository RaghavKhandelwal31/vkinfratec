ALTER TABLE cash_handovers ADD COLUMN cancelled_at integer;
ALTER TABLE cash_handovers ADD COLUMN cancelled_by text REFERENCES users(id);
ALTER TABLE cash_handovers ADD COLUMN cancel_reason text;

ALTER TABLE cash_counts ADD COLUMN voided_at integer;
ALTER TABLE cash_counts ADD COLUMN voided_by text REFERENCES users(id);
ALTER TABLE cash_counts ADD COLUMN void_reason text;
