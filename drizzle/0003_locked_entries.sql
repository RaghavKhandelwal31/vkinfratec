ALTER TABLE transactions ADD COLUMN cancelled_at integer;
ALTER TABLE transactions ADD COLUMN cancelled_by text REFERENCES users(id);
ALTER TABLE transactions ADD COLUMN cancel_reason text;
