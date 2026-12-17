CREATE TABLE app_settings (
  key text PRIMARY KEY NOT NULL,
  value text NOT NULL,
  updated_at integer NOT NULL,
  updated_by text REFERENCES users(id)
);
INSERT INTO app_settings (key, value, updated_at, updated_by)
VALUES ('large_expense_limit_paise', '500000', 0, NULL)
ON CONFLICT(key) DO NOTHING;

ALTER TABLE transactions ADD COLUMN limit_at_save_paise integer NOT NULL DEFAULT 500000;
ALTER TABLE transactions ADD COLUMN is_large_flagged integer NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN flag_reason text;
