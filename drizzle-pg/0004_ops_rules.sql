-- Task 5: fuel >2% amount mismatch flag and Owner lock for attendance / labour count
ALTER TABLE fuel_ledger_entries
  ADD COLUMN IF NOT EXISTS is_amount_flagged boolean NOT NULL DEFAULT false;

ALTER TABLE fuel_ledger_entries
  ADD COLUMN IF NOT EXISTS expected_amount_paise bigint;

ALTER TABLE attendance_logs
  ADD COLUMN IF NOT EXISTS owner_locked boolean NOT NULL DEFAULT false;

ALTER TABLE daily_labour_counts
  ADD COLUMN IF NOT EXISTS owner_locked boolean NOT NULL DEFAULT false;
