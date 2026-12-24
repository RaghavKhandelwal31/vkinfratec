-- Team Chart: optional reporting hierarchy on users (view-only org tree; no permission changes)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS reports_to text REFERENCES users(id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_no_self_report'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT chk_users_no_self_report CHECK (reports_to IS NULL OR reports_to <> id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_users_reports_to ON users (reports_to);
